/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
window.$ = $; window.$id = $; window.esc = esc; /* fix182 显式挂 window 供后台子模块 */
const fmtT = ts => { if (!ts) return '-'; const d = new Date(ts); if (isNaN(d.getTime())) return '-'; const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const fmtBytes = b => { b = Number(b) || 0; return b > 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.ceil(b / 1024) + ' KB'; };
/* 金额封顶格式化：超大值（哨兵/不限额度）不再把长数字撑破按钮与抽屉；
   每日限额封顶 ¥500 亿（5e12 分）< 1e14 不限哨兵，正常显示「¥500亿/天」，null/0 显示「不限」 */
const fmtMoneyCap = cents => { const c = Number(cents); if (!isFinite(c)) return '—'; const y = c / 100; const a = Math.abs(y);
  if (a >= 1e12) return '¥1万亿+（封顶显示）'; if (a >= 1e8) return '¥' + (y / 1e8).toFixed(2).replace(/\.00$/, '') + '亿';
  if (a >= 1e4) return '¥' + (y / 1e4).toFixed(2).replace(/\.00$/, '') + '万'; return '¥' + y.toFixed(2); };
const fmtLimitCents = cents => { const c = Number(cents); if (cents == null || !isFinite(c) || c <= 0 || c >= 1e14) return '不限'; return fmtMoneyCap(c) + '/天'; };
window.fmtMoneyCap = fmtMoneyCap; window.fmtLimitCents = fmtLimitCents;
const safeJsonArr = v => { try { const x = JSON.parse(v || '[]'); return Array.isArray(x) ? x : []; } catch { return []; } };
let atoken = localStorage.getItem('xc_admin_token') || '';
let adminMe = null;
let curTab = 'dashboard';
/* 5.0.177 管家直达：/admin/#butler、#aibutler、#adminai、?tab=butler 均可直达，
   登录/刷新恢复时直接进目标页，不先加载数据看板（看板重、直达不被拖住）。 */
function xcInitialTab177() {
  try {
    const q = new URLSearchParams(location.search).get('tab') || '';
    const h = decodeURIComponent((location.hash || '').replace(/^#\/?/, ''));
    const raw = (q || h || '').trim().toLowerCase();
    if (!raw) return 'dashboard';
    if (raw === 'butler' || raw === 'ai-butler' || raw === 'guanjia') return 'adminai';
    if (/^[a-z0-9_-]+$/.test(raw)) return raw;
  } catch {}
  return 'dashboard';
}
window.xcInitialTab177 = xcInitialTab177;
window.addEventListener('hashchange', () => {
  const tab = xcInitialTab177();
  if (tab && tab !== curTab && atoken && typeof switchTab === 'function') switchTab(tab);
});
/* (Bug5) 超级站长判定（前端唯一口径，与服务端 isOwner 对齐）：is_owner 标记或
   role 归一为 owner/super_admin。站长无条件全菜单可见、任何页面不报权限不足。 */
function isOwnerAdmin(u) {
  u = u || adminMe;
  if (!u) return false;
  if (u.is_owner === true || u.is_owner === 1 || u.is_owner === '1') return true;
  return ['owner', 'super_admin', 'superadmin'].includes(String(u.role || '').trim().toLowerCase());
}
window.isOwnerAdmin = isOwnerAdmin;
const pageState = {};

async function afetch(path, opts = {}) {
  /* (v1.17.4) 后台未登录不抢跑：无令牌时除登录接口外本地拒绝，不发 activities/my-menus 等请求撞 401 */
  if (!atoken && !/\/admin\/api\/(login|auth)/.test(path)) { const e = new Error('未登录'); e.status = 401; e.localUnauth = true; throw e; }
  /* 写请求 60 秒超时：服务端挂起时按钮不再永久无响应。长任务豁免（全站扫描/
     备份/恢复/清理/批量等本就耗时，opts.longTask 或 opts.timeoutMs 可显式覆盖）；
     GET 超时由 admin-perf 的 30 秒层负责，这里不重复。超时不等于未执行：
     文案提醒先核对结果再重试，防重复提交。 */
  const method = String(opts.method || 'GET').toUpperCase();
  const longTask = opts.longTask || /virus\/scan|scan-all|\/backup|restore|cleanup|orphans|dm-spam\/scan|batch-notify|batch-coins|import|export|upload/.test(path);
  let ctl = null, timer = null;
  if (method !== 'GET' && !longTask && typeof AbortController === 'function' && !opts.signal) {
    ctl = new AbortController();
    timer = setTimeout(() => { try { ctl.abort(); } catch {} }, opts.timeoutMs > 0 ? opts.timeoutMs : 60000);
  }
  let r;
  try {
    r = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(atoken ? { Authorization: 'Bearer ' + atoken } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      ...(ctl ? { signal: ctl.signal } : (opts.signal ? { signal: opts.signal } : {})),
    });
  } catch (e) {
    if (timer) clearTimeout(timer);
    if (ctl && e && (e.name === 'AbortError' || /abort/i.test(String(e.message || e)))) {
      const err = new Error('请求超时（60 秒无响应）：操作可能已在服务端执行，请先刷新核对结果，确认未生效再重试');
      err.timeout = true; err.unknownOutcome = true;
      throw err;
    }
    throw e;
  }
  if (timer) clearTimeout(timer);
  if (r.status === 401 && atoken && !opts.__ref1277 && !/auth\/(login|refresh)/.test(path)) { try { const rr = await fetch('/admin/api/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' }); const dd = await rr.json().catch(() => ({})); const nt = dd && dd.data && dd.data.token; if (nt) { atoken = nt; localStorage.setItem('xc_admin_token', nt); return afetch(path, Object.assign({}, opts, { __ref1277: 1 })); } } catch {} } /* v1.23.46 30分钟会话自动刷新续期 */
  if (r.status === 401) { localStorage.removeItem('xc_admin_token'); atoken = ''; if (window.Island && Island.disconnect) Island.disconnect(); showLogin(); throw new Error('登录已过期'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok || (d.code !== undefined && d.code !== 0)) { const e = new Error(d.msg || d.message || '请求失败'); e.status = r.status; e.data = d; throw e; }
  return d.data !== undefined ? d.data : d;
}
/* (Bug4) 登录页默认隐藏、启动加载层盖住校验过程；showLogin/showAdmin 即登录态确定点，
   顺带撤闪屏/加载层（启动后再次调用为 no-op） */
function showLogin() { $('adminView').classList.add('hidden'); $('loginView').classList.remove('hidden'); if (window.__xcBootDone) window.__xcBootDone('auth'); }
function showAdmin() { $('loginView').classList.add('hidden'); $('adminView').classList.remove('hidden'); if (window.__xcBootDone) window.__xcBootDone('app'); }

/* ---------- 统一弹窗组件（液态玻璃风）：全站禁用浏览器原生 prompt/alert/confirm，一律走这里 ---------- */
function _adlg({ title, msg, okText = '确定', cancelText = '取消', danger = false, showCancel = true, input = null, text = null }) {
  return new Promise(resolve => {
    const mask = document.createElement('div');
    mask.className = 'adlg-mask';
    mask.innerHTML = `<div class="adlg-card" role="dialog" aria-modal="true">
      ${title ? `<div class="adlg-title">${esc(title)}</div>` : ''}
      <div class="adlg-body"></div>
      <div class="adlg-btns">${showCancel ? `<button class="adlg-btn" data-x="0">${esc(cancelText)}</button>` : ''}<button class="adlg-btn primary${danger ? ' danger' : ''}" data-x="1">${esc(okText)}</button></div>
    </div>`;
    const body = mask.querySelector('.adlg-body');
    if (text != null) { const pre = document.createElement('div'); pre.className = 'adlg-text'; pre.textContent = text; body.appendChild(pre); }
    if (msg != null) { const m = document.createElement('div'); m.className = 'adlg-msg'; m.textContent = msg; body.appendChild(m); }
    let inputEl = null;
    if (input) {
      inputEl = document.createElement(input.multiline ? 'textarea' : 'input');
      inputEl.className = 'adlg-input'; inputEl.value = input.value || '';
      if (input.placeholder) inputEl.placeholder = input.placeholder;
      body.appendChild(inputEl);
    }
    document.body.appendChild(mask);
    requestAnimationFrame(() => mask.classList.add('on'));
    if (inputEl) setTimeout(() => { inputEl.focus(); if (inputEl.select) inputEl.select(); }, 60);
    const cancelResult = () => input ? null : (showCancel ? false : true);
    const okResult = () => input ? inputEl.value : true;
    const finish = v => { document.removeEventListener('keydown', onKey, true); mask.classList.remove('on'); setTimeout(() => mask.remove(), 150); resolve(v); };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); finish(cancelResult()); }
      else if (e.key === 'Enter' && !(inputEl && inputEl.tagName === 'TEXTAREA')) { e.preventDefault(); finish(okResult()); }
    };
    document.addEventListener('keydown', onKey, true);
    mask.addEventListener('mousedown', e => { if (e.target === mask) finish(cancelResult()); });
    mask.querySelectorAll('.adlg-btn').forEach(b => { b.onclick = () => finish(b.dataset.x === '1' ? okResult() : cancelResult()); });
  });
}
function aAlert(msg, title) { return _adlg({ title: title || '提示', msg: String(msg ?? ''), showCancel: false }); }
async function aConfirm(msg, opts = {}) { const v = await _adlg({ title: opts.title || '请确认', msg: String(msg ?? ''), okText: opts.okText || '确定', danger: !!opts.danger }); return !!v; }
function aPrompt(msg, def = '', opts = {}) { return _adlg({ title: opts.title || '请输入', msg: String(msg ?? ''), input: { value: def == null ? '' : String(def), multiline: !!opts.multiline, placeholder: opts.placeholder || '' } }); }
function aShowText(title, text) { return _adlg({ title, text: String(text ?? ''), showCancel: false, okText: '关闭' }); }
/* aPick({title, msg, options:[{value,label,sub,danger}], multiple, def, okText, danger})
   苹果式点选（后台版）：≤4 项单选走分段控件，其余选项卡片勾选；点选后点「确定」。
   单选 → Promise<value|null>；多选 → Promise<value[]|null>。后台禁止手打代码/类型做选择，一律走这里。 */
function aPick(opts = {}) {
  const options = (opts.options || []).map(o => (o && typeof o === 'object' && 'value' in o) ? o : { value: o, label: String(o) });
  const multiple = !!opts.multiple;
  const sel = new Set();
  const defs = opts.def === undefined ? [] : (Array.isArray(opts.def) ? opts.def : [opts.def]);
  options.forEach((o, i) => { if (defs.some(d => d === o.value)) sel.add(i); });
  return new Promise(resolve => {
    const mask = document.createElement('div');
    mask.className = 'adlg-mask';
    mask.innerHTML = `<div class="adlg-card" role="dialog" aria-modal="true">
      ${opts.title ? `<div class="adlg-title">${esc(opts.title)}</div>` : ''}
      <div class="adlg-body"></div>
      <div class="adlg-btns"><button class="adlg-btn" data-x="0">${esc(opts.cancelText || '取消')}</button><button class="adlg-btn primary${opts.danger ? ' danger' : ''}" data-x="1">${esc(opts.okText || '确定')}</button></div>
    </div>`;
    const body = mask.querySelector('.adlg-body');
    if (opts.msg) { const m = document.createElement('div'); m.className = 'adlg-msg'; m.textContent = opts.msg; body.appendChild(m); }
    const list = document.createElement('div');
    const seg = !multiple && options.length > 1 && options.length <= 4 && !options.some(o => o.sub);
    list.style.cssText = seg
      ? 'display:flex;gap:4px;background:var(--bg,#f2f2f7);border-radius:12px;padding:4px;margin-top:10px;'
      : 'display:flex;flex-direction:column;gap:8px;max-height:52vh;overflow-y:auto;margin-top:10px;padding:2px;';
    body.appendChild(list);
    document.body.appendChild(mask);
    requestAnimationFrame(() => mask.classList.add('on'));
    const okBtn = mask.querySelector('[data-x="1"]');
    const rows = [];
    function paint() {
      rows.forEach((r, i) => {
        const on = sel.has(i);
        if (seg) {
          r.style.background = on ? 'var(--card,#fff)' : 'transparent';
          r.style.boxShadow = on ? '0 1px 5px rgba(0,0,0,.18)' : 'none';
          r.style.fontWeight = on ? '700' : '500';
        } else {
          r.style.borderColor = on ? 'var(--blue,#007aff)' : 'var(--line,#e5e5ea)';
          r.style.background = on ? 'rgba(0,122,255,.08)' : 'transparent';
          const ck = r.querySelector('[data-ck]');
          if (ck) { ck.textContent = on ? '✓' : ''; ck.style.background = on ? 'var(--blue,#007aff)' : 'transparent'; ck.style.borderColor = on ? 'var(--blue,#007aff)' : 'var(--line,#c7c7cc)'; }
        }
        r.setAttribute('aria-checked', on ? 'true' : 'false');
      });
      okBtn.disabled = !sel.size;
      okBtn.style.opacity = sel.size ? '1' : '.45';
    }
    options.forEach((o, i) => {
      const r = document.createElement('button'); r.type = 'button'; r.setAttribute('role', multiple ? 'checkbox' : 'radio');
      if (seg) {
        r.textContent = o.label;
        r.style.cssText = 'flex:1;min-width:0;border:0;border-radius:9px;padding:9px 4px;font-size:14px;cursor:pointer;color:inherit;overflow-wrap:anywhere;' + (o.danger ? 'color:var(--red,#ff3b30);' : '');
      } else {
        r.style.cssText = 'display:flex;align-items:center;gap:10px;width:100%;box-sizing:border-box;text-align:left;border:1.5px solid var(--line,#e5e5ea);border-radius:14px;padding:11px 13px;cursor:pointer;color:inherit;background:transparent;';
        const main = document.createElement('span'); main.style.cssText = 'flex:1;min-width:0;';
        const lab = document.createElement('span'); lab.textContent = o.label;
        lab.style.cssText = 'display:block;font-size:15px;font-weight:600;overflow-wrap:anywhere;' + (o.danger ? 'color:var(--red,#ff3b30);' : '');
        main.appendChild(lab);
        if (o.sub) { const sb = document.createElement('span'); sb.textContent = o.sub; sb.style.cssText = 'display:block;font-size:12px;color:var(--sub,#8a8a8e);margin-top:2px;overflow-wrap:anywhere;'; main.appendChild(sb); }
        const ck = document.createElement('span'); ck.dataset.ck = '1';
        ck.style.cssText = 'flex:none;width:22px;height:22px;border-radius:' + (multiple ? '6px' : '50%') + ';border:1.5px solid var(--line,#c7c7cc);color:#fff;font-size:14px;font-weight:700;display:flex;align-items:center;justify-content:center;';
        r.appendChild(main); r.appendChild(ck);
      }
      r.onclick = () => { if (multiple) { sel.has(i) ? sel.delete(i) : sel.add(i); } else { sel.clear(); sel.add(i); } paint(); };
      rows.push(r); list.appendChild(r);
    });
    let done = false;
    const finish = v => { if (done) return; done = true; document.removeEventListener('keydown', onKey, true); mask.classList.remove('on'); setTimeout(() => mask.remove(), 150); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); finish(null); } };
    document.addEventListener('keydown', onKey, true);
    mask.addEventListener('mousedown', e => { if (e.target === mask) finish(null); });
    mask.querySelector('[data-x="0"]').onclick = () => finish(null);
    okBtn.onclick = () => { const vals = [...sel].sort((a, b) => a - b).map(i => options[i].value); finish(multiple ? vals : vals[0]); };
    paint();
  });
}
window.aPick = aPick;

/* (v1.16.2) 按钮异步失败兜底：未被各页 catch 的拒绝统一出提示，不再点了没反应 */
if (!window.__xcAdminUnhandled) {
  window.__xcAdminUnhandled = true;
  let lastUnhandledAt = 0;
  window.addEventListener('unhandledrejection', e => {
    const now = Date.now();
    if (now - lastUnhandledAt < 1500) return;
    lastUnhandledAt = now;
    const msg = (e && e.reason && (e.reason.message || e.reason.msg)) || '操作失败，请重试';
    try { toast(String(msg), 'err'); } catch {}
  });
}
function toast(msg, type) {
  const t = document.createElement('div');
  t.className = 'atoast'; t.style.zIndex='2147483000'; t.style.position='fixed';
  const dot = document.createElement('span');
  dot.className = 'tdot';
  dot.style.background = type === 'err' ? 'var(--red)' : type === 'warn' ? 'var(--orange)' : type === 'ok' ? 'var(--green)' : 'var(--blue)';
  t.appendChild(dot);
  t.appendChild(document.createTextNode(String(msg)));
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add('on'));
  setTimeout(() => { t.classList.remove('on'); setTimeout(() => t.remove(), 260); }, 2500);
}

/* 密码可见切换（与前台登录一致） */
(function () { const b = $('admPwEye'), i = $('admPassword'); if (!b || !i) return;
  b.addEventListener('click', e => { e.preventDefault(); const show = i.type === 'password'; i.type = show ? 'text' : 'password';
    const on = b.querySelector('.eye-open'), off = b.querySelector('.eye-off');
    if (on) on.style.display = show ? 'none' : ''; if (off) off.style.display = show ? '' : 'none'; i.focus(); });
})();

$('admLogin').onclick = async () => {
  try {
    const loginBody = { account: $('admAccount').value.trim(), password: $('admPassword').value, totp: ($('admTotp') ? $('admTotp').value.trim() : '') };
    let d;
    try { d = await afetch('/admin/api/auth/login', { method: 'POST', body: loginBody }); }
    catch (e) { /* v1.23.47 后台强制滑块：弹拼图验证后带一次性票据重试 */
      if (!(e.data && e.data.need_captcha) || !window.__openSlide1278) throw e;
      const v = await window.__openSlide1278('admin');
      if (!v) throw new Error('请先完成人机验证后再登录（不是网络问题）');
      if (v.ticket) loginBody.captcha_ticket = v.ticket; else if (v.proof) loginBody.captcha_proof = v.proof;
      d = await afetch('/admin/api/auth/login', { method: 'POST', body: loginBody });
    }
    atoken = d.token; adminMe = d;
    localStorage.setItem('xc_admin_token', atoken);
    setTopUser(d);
    $('whoami').textContent = d.username + '（' + (isOwnerAdmin(d) ? '超级管理员' : '管理员') + '）';
    showAdmin(); applyPermVisibility(); if (window.loadMyMenus37) loadMyMenus37(); switchTab(xcInitialTab177());
    if (window.Island) Island.boot().then(() => { syncIslandBtn(); if (Island.reconnect) Island.reconnect(); }); // (36·A) 新 token 建流（旧实现 token 只读一次，过期后胶囊假死）
  } catch (e) { $('admMsg').textContent = e.message + (e.data && e.data.unlock_hint ? '。' + e.data.unlock_hint : ''); }
};
/* 5.0.183 邮件一次性链接自助解锁：滑块/锁定过不去时，用绑定邮箱链接解除锁定（仍需输密码）。
   公开接口不用 afetch（未登录时 afetch 会本地拦截非 /admin/api/auth 路径），走原生 fetch。 */
async function emailUnlockFetch183(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || (d.code !== undefined && d.code !== 0)) throw new Error(d.msg || '请求失败，请稍后再试');
  return d;
}
const admEmailUnlockBtn183 = $('admEmailUnlock');
if (admEmailUnlockBtn183) admEmailUnlockBtn183.onclick = async () => {
  let account = $('admAccount').value.trim();
  if (!account) {
    account = await aPrompt('请输入管理员账号，解锁链接会发到该账号绑定的邮箱', '', { title: '用绑定邮箱解锁', placeholder: '管理员账号' });
    if (account == null) return;
    account = String(account).trim();
    if (account) $('admAccount').value = account;
  }
  if (!account) { $('admMsg').textContent = '请先填写管理员账号'; return; }
  admEmailUnlockBtn183.disabled = true;
  try {
    const d = await emailUnlockFetch183('/api/auth/email-unlock/request', { account });
    $('admMsg').textContent = d.msg || '如果该账号是管理员且已绑定验证邮箱，解锁链接已发送，请查收绑定邮箱';
    toast('请查收绑定邮箱的解锁链接');
  } catch (e) { $('admMsg').textContent = e.message; }
  finally { admEmailUnlockBtn183.disabled = false; }
};
/* 邮件链接打开 /admin/?unlock=<token>：立即把 token 从地址栏抹掉（不进历史/截图），自动 confirm 并提示 */
(function () {
  try {
    const q = new URLSearchParams(location.search);
    const t = q.get('unlock');
    if (!t) return;
    q.delete('unlock');
    history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q.toString() : '') + location.hash);
    emailUnlockFetch183('/api/auth/email-unlock/confirm', { token: t })
      .then(d => { const m = d.msg || '登录锁定已解除，请输密码登录后台'; if ($('admMsg')) $('admMsg').textContent = m; toast(m, 'ok'); })
      .catch(e => { if ($('admMsg')) $('admMsg').textContent = e.message; toast(e.message, 'err'); });
  } catch {}
})();
$('admLogout').onclick = e => { e.preventDefault(); try { fetch('/admin/api/auth/logout', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {}); } catch {} /* v1.23.19 服务端吊销 refresh 整族 */ localStorage.removeItem('xc_admin_token'); atoken = ''; adminMe = null; if (window.clearMyMenus37) clearMyMenus37(); if (window.Island && Island.disconnect) Island.disconnect(); showLogin(); };

/* 灵动通知条：顶栏快捷开关（与站点设置里的开关同一份设置） */
function syncIslandBtn() { const b = $('islandBtn'); if (b) b.style.opacity = (window.Island && !Island.isEnabled()) ? '.35' : '1'; }
const islandBtnEl = $('islandBtn');
if (islandBtnEl) islandBtnEl.onclick = async () => { if (window.Island) { await Island.setEnabled(!Island.isEnabled()); syncIslandBtn(); } };

document.querySelectorAll('.side button[data-tab]').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
/* 页签元信息：面包屑用（分组 / 名称），与侧栏一一对应 */
const TAB_META = {
  adminai: ['智能', '管理员AI'], rbac: ['系统', '角色 & 权限管理'], myperms: ['系统', '我的权限'],
  dashboard: ['概览', '数据看板'], retention: ['概览', '留存与活跃'], oneclick: ['系统', '一键管理网站'], exceptions: ['系统', '异常中心'], perms: ['安全', '权限策略管理'], users: ['用户', '用户管理'], ucenter: ['用户', '用户中心'],
  msgprivate: ['用户', '私聊检索'], msggroup: ['用户', '群消息检索'], groups: ['用户', '群组管理'],
  checkins: ['用户', '打卡记录'], favorites: ['用户', '收藏记录'],
  moments: ['内容', '动态审核'], comments: ['内容', '评论/留言'], verify: ['内容', '认证审核'],
  feedbacks: ['内容', '反馈处理'], reports: ['内容', '举报处理'], review: ['运营', '审核中心'],
  accounts: ['运营', '实时账户'], hot: ['运营', '热搜与资讯'], certify: ['运营', '认证管理'],
  invites: ['运营', '邀请码'], giftloan: ['运营', '贷款利率'], announce: ['运营', '发布公告'],
  words: ['运营', '敏感词'], stockadm: ['运营', '炒股后台'], lottery: ['运营', '彩票管理'],
  lifeadm: ['运营', '生活服务管理'], liveadm: ['运营', '直播管理'], kuaishuai: ['运营', '快刷管理'],
  security: ['安全', '安全与权限'], secadm: ['安全', '安全中心'], soc: ['安全', '安全运营中心 SOC'], secguard: ['安全', '安全管控中心'], secxss: ['安全', 'XSS 与 CSRF 防护'], secddos: ['安全', 'DDoS 流量防护'], secleak: ['安全', '敏感文件与目录防护'], locadm: ['安全', '定位管控'], seccheck: ['安全', '安全自查中心'], qrpay: ['运营', '二维码与扫码支付'], emailadm: ['系统', '邮箱管理'], cloud170adm: ['系统', '云盘管理'],
  power: ['安全', '高级权限'], pastelogs: ['安全', '粘贴查库箱'], filesarch: ['安全', '文件查档'],
  siteset: ['系统', '站点设置'], appversions: ['系统', '发版与协议'], system: ['系统', '系统与备份'], backupadm: ['系统', '备份与存储'], admins: ['系统', '管理员管理'],
  faceadm: ['安全', '人脸管控中心'], stock27: ['运营', '股票管控中心'],
  logs: ['系统', '操作日志'], account: ['系统', '我的账号'], aimodel: ['系统', 'AI 大模型管理'], aibutler: ['系统', 'AI 管家'],
  /* (v1.4.0) 运营增强二期 7 页（ops2.js） */
  ledger: ['运营', '交易对账中心'], churn: ['概览', '流失预警'], tickets: ['内容', '工单客服'],
  reviewtickets: ['内容', '审核工单'], modrules: ['内容', '自动审核规则'], pushcenter: ['运营', '推送中心'],
  adminrisk: ['安全', '管理员登录风控'],
  /* (v1.5.0) 运营增强三期 12 页（ops3.js） */
  perfadm: ['概览', '性能概览 · 加速引擎'], apimon: ['系统', '接口监控'], clienterrors: ['系统', '错误日志中心'], taskqueue: ['系统', '任务队列'],
  segments: ['用户', '用户分层分群'], channels: ['用户', '注册渠道分析'],
  blacklist: ['安全', '黑名单/灰名单池'], devices: ['安全', '设备风控台账'], assets: ['运营', '用户资产总览'],
  schedpub: ['内容', '内容定时发布'], heatctl: ['内容', '热度人工干预'],
  dmspam: ['内容', '私信骚扰拦截'], topics: ['内容', '话题管理'],
  /* (v1.6.0) 运营增强四期 14 页（ops4.js） */
  dressupadm: ['运营', '装扮管理'], mascotadm: ['运营', '吉祥物设置'], activityCenter: ['运营', '活动运营中心'], couponCenter: ['运营', '优惠券/奖励包'],
  loanRisk: ['运营', '贷款风控仪表盘'], stockControl: ['运营', '股票行情管控台'], lotteryAdmin: ['运营', '彩票开奖管理'],
  riskOps: ['安全', '操作回放'], ipRisk: ['安全', 'IP 风控面板'], keyManage: ['安全', '证书&密钥管理'],
  privacyMask: ['安全', '隐私数据脱敏'], logArchive: ['安全', '日志归档管理'],
  compute1284tab: ['系统', '算力调度台'], sec1281tab: ['安全', '安全风控大屏'], guard1280tab: ['安全', '风控面板'], orphan1272tab: ['钱包交易', '检查孤儿钱包'],
  channelManage: ['系统', '通知渠道'], configDiff: ['系统', '配置变更对比'],
  healthProbe: ['系统', '服务健康探针'], autoRules: ['系统', '自动化任务编排'],
};
function setCrumb(tab) {
  const m = TAB_META[tab]; const c = $('crumb'); if (!c || !m) return;
  c.innerHTML = `<span class="cg">${esc(m[0])}</span> <span class="cg">/</span> <b>${esc(m[1])}</b>`;
}
function skeletonHtml() {
  return `<div class="skel" style="height:32px; width:220px; margin-bottom:16px;"></div>
    <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(180px,1fr)); gap:16px; margin-bottom:16px;">
      <div class="skel" style="height:88px;"></div><div class="skel" style="height:88px;"></div><div class="skel" style="height:88px;"></div><div class="skel" style="height:88px;"></div>
    </div><div class="skel" style="height:260px;"></div>`;
}
function setTopUser(u) {
  if (!u) return;
  const av = $('topAvatar');
  if (av) av.textContent = (u.username || '管').slice(0, 1);
}
/* 顶栏：搜索跳用户管理、铃铛跳举报处理、头像跳我的账号 */
(function initTopbar() {
  const ts = $('topSearch');
  if (ts) ts.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    pageState.usersKw = ts.value.trim(); pageState.usersStatus = ''; pageState.users = 1;
    switchTab('users');
  });
  const bell = $('bellBtn'); if (bell) bell.onclick = () => switchTab('reports');
  const av = $('topAvatar'); if (av) av.onclick = () => switchTab('account');
  /* 动态折射：桌面端滚动时顶栏高光做 2% 以内位移（只改 CSS 变量，不在玻璃上做 transform 动画）；移动端/减动效关闭 */
  let lastY = window.scrollY || 0, ticking = false;
  window.addEventListener('scroll', () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      if (window.innerWidth <= 760 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const y = window.scrollY || 0, d = Math.max(-40, Math.min(40, y - lastY)); lastY = y;
      document.documentElement.style.setProperty('--specular-x', (30 + d * 0.05) + '%');
    });
  }, { passive: true });
})();
/* 用户中心抽屉 */
function openDrawer(title) {
  const m = $('drawerMask'), d = $('drawer');
  if (title) $('drawerTitle').textContent = title;
  if (m) { m.classList.remove('hidden'); requestAnimationFrame(() => m.classList.add('on')); }
  if (d) { d.classList.add('on'); d.setAttribute('aria-hidden', 'false'); }
}
function closeDrawer() {
  const m = $('drawerMask'), d = $('drawer');
  if (m) { m.classList.remove('on'); setTimeout(() => m.classList.add('hidden'), 230); }
  if (d) { d.classList.remove('on'); d.setAttribute('aria-hidden', 'true'); }
}
(function initDrawer() {
  const c = $('drawerClose'); if (c) c.onclick = closeDrawer;
  const m = $('drawerMask'); if (m) m.onclick = closeDrawer;
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });
})();

function switchTab(tab) {
  if (tab === 'admfloat1298') { window.openAdminFloat && window.openAdminFloat(); return; } /* fix1298 悬浮小窗入口 */
  curTab = tab; window.__xcTabGen = (window.__xcTabGen||0)+1; var myGen = window.__xcTabGen;
  try { const want = '#' + (tab === 'adminai' ? 'butler' : tab); if (location.hash !== want) history.replaceState(null, '', location.pathname + location.search + want); } catch {}
  setCrumb(tab);
  document.querySelectorAll('.side button[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  const fn = ({ dashboard: tabDashboard, retention: tabRetention, perms: () => window.tabPerms && window.tabPerms(), users: tabUsers, msgprivate: () => tabMessages('private'), msggroup: () => tabMessages('group'),
     groups: tabGroups, moments: tabMoments, comments: tabComments, checkins: tabCheckins, favorites: tabFavorites,
     invites: tabInvites, reports: tabReports, announce: tabAnnounce, words: tabWords, siteset: tabSiteSet, appversions: tabAppVersions, system: tabSystem, security: tabSecurity, account: tabAccount, logs: tabLogs, verify: tabVerify, feedbacks: tabFeedbacks, ucenter: tabUCenter, power: tabPower, giftloan: tabGiftLoan, stockadm: tabStockAdm, secadm: tabSecAdm, lifeadm: tabLifeAdm, soc: tabSoc, secguard: tabSecGuard, secxss: tabSecXss, secddos: tabSecDdos, secleak: tabSecLeak, locadm: tabLocAdm, seccheck: tabSecCheck, qrpay: tabQrPay, emailadm: tabEmailAdm, cloud170adm: tabCloud170Adm, pastelogs: tabPasteLogs, filesarch: tabFilesArch, liveadm: tabLiveAdm, kuaishuai: tabKuaishuai, lottery: tabLottery, admins: tabAdmins, accounts: tabAccounts, hot: tabHot, certify: tabCertify, review: tabReviewCenter, aimodel: () => window.tabAiModel34 && window.tabAiModel34(), aibutler: () => window.tabAiButler34 && window.tabAiButler34(), oneclick: () => window.tabOneClick && window.tabOneClick(), exceptions: () => window.tabExceptions && window.tabExceptions(), ledger: () => window.tabOps2Ledger && window.tabOps2Ledger(), churn: () => window.tabOps2Churn && window.tabOps2Churn(), tickets: () => window.tabOps2Tickets && window.tabOps2Tickets(), reviewtickets: () => window.tabOps2ReviewTickets && window.tabOps2ReviewTickets(), modrules: () => window.tabOps2ModRules && window.tabOps2ModRules(), pushcenter: () => window.tabOps2Push && window.tabOps2Push(), adminrisk: () => window.tabOps2AdminRisk && window.tabOps2AdminRisk(),
     perfadm: tabPerfAdm, apimon: () => window.tabOps3ApiMon && window.tabOps3ApiMon(), clienterrors: () => window.tabOps3ClientErrors && window.tabOps3ClientErrors(),
     taskqueue: () => window.tabOps3Tasks && window.tabOps3Tasks(), segments: () => window.tabOps3Segments && window.tabOps3Segments(),
     channels: () => window.tabOps3Channels && window.tabOps3Channels(), blacklist: () => window.tabOps3Blacklist && window.tabOps3Blacklist(),
     devices: () => window.tabOps3Devices && window.tabOps3Devices(), assets: () => window.tabOps3Assets && window.tabOps3Assets(),
     schedpub: () => window.tabOps3SchedPub && window.tabOps3SchedPub(), heatctl: () => window.tabOps3Heat && window.tabOps3Heat(),
     dmspam: () => window.tabOps3DmSpam && window.tabOps3DmSpam(), topics: () => window.tabOps3Topics && window.tabOps3Topics(),
     /* (v1.16.2) 动态注入页也登记进分发：AI 跳转/手机宫格/外部深链 switchTab('faceadm'|'stock27') 不再落未知页 */
     faceadm: () => window.tabFaceAdm28 && window.tabFaceAdm28(), compute1284tab: () => { $('tabContent').innerHTML = '<div class="chart-card"><h3>算力调度台</h3><p>点下方按钮打开调度台（弹窗）。</p><button class="primary" onclick="window.openCompute1284Admin&&window.openCompute1284Admin()">打开算力调度台</button></div>'; window.openCompute1284Admin && window.openCompute1284Admin(); }, sec1281tab: () => { $('tabContent').innerHTML = '<div class="chart-card"><h3>安全风控大屏</h3><p>点下方按钮打开大屏（弹窗）。</p><button class="primary" onclick="window.openSec1281Admin&&window.openSec1281Admin()">打开安全风控大屏</button></div>'; window.openSec1281Admin && window.openSec1281Admin(); }, guard1280tab: () => { $('tabContent').innerHTML = '<div class="chart-card"><h3>风控面板</h3><p>点下方按钮打开风控面板（弹窗）。</p><button class="primary" onclick="window.openGuard1280Panel&&window.openGuard1280Panel()">打开风控面板</button></div>'; window.openGuard1280Panel && window.openGuard1280Panel(); }, orphan1272tab: () => { $('tabContent').innerHTML = '<div class="chart-card"><h3>检查孤儿钱包</h3><p>清理前会二次确认，不自动删除。</p><button class="primary" onclick="window.openOrphan1272&&window.openOrphan1272()">开始检查</button></div>'; window.openOrphan1272 && window.openOrphan1272(); },
     stock27: () => window.tabStock27 && window.tabStock27() })[tab];
  if (!fn) { // (v1.16.2) 未知/未就绪页签只等懒加载重放一次，仍无处理器出错误卡，绝不无限重试骨架挂死
    $('tabContent').innerHTML = skeletonHtml();
    if (window.__xcAdminLoadModules && switchTab._unknownRetried !== tab) {
      switchTab._unknownRetried = tab;
      window.__xcAdminLoadModules().then(() => { if (curTab === tab) window.switchTab(tab); })
        .catch(() => { switchTab._unknownRetried = null; $('tabContent').innerHTML = '<div class="err-card"><div style="font-weight:600">页面模块加载失败</div><button class="primary" onclick="location.reload()">刷新重试</button></div>'; });
    } else {
      switchTab._unknownRetried = null;
      $('tabContent').innerHTML = '<div class="err-card"><div style="font-weight:600; font-size:14px; margin-bottom:6px;">这个页面不存在或模块未加载</div><div style="color:var(--sub); font-size:13px; margin-bottom:14px;">页签「' + esc(tab) + '」没有对应的页面处理器。刷新后台后若仍出现，请把页签名称反馈给站长。</div><button class="primary" onclick="location.reload()">刷新重试</button></div>';
    }
    return;
  }
  switchTab._unknownRetried = null;
  $('tabContent').innerHTML = skeletonHtml();
  window.scrollTo(0, 0);
  const fail = e => { if (window.__xcTabGen !== myGen) return; $('tabContent').innerHTML = `<div class="err-card"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4L2.8 20h18.4z"/><path d="M12 10v4.5M12 17.4h.01"/></svg><div style="font-weight:600; font-size:14px; margin:8px 0 4px;">这个页面加载失败</div><div style="color:var(--sub); font-size:13px; margin-bottom:14px;">${esc((e && e.message) || String(e))}</div><button class="primary" data-xcarg1="${esc(tab)}" onclick="switchTab(this.dataset.xcarg1)">重试</button></div>`; };
  try {
    const p = fn();
    if (p && p.catch) p.catch(fail);
    else if (p === undefined && $('tabContent').querySelector('.skel')) {
      /* (v1.16.2) () => window.tabX && window.tabX() 未就绪返回 undefined 且仍是骨架：等懒加载后只重放一次；
         重放后仍是骨架（模块加载失败/处理器缺失）出错误卡，不再骨架永久挂起或微任务死循环。
         同步渲染页（如发布公告）返回 undefined 但已画出内容，不在此列。 */
      if (window.__xcAdminLoadModules && switchTab._retried !== tab) {
        switchTab._retried = tab;
        window.__xcAdminLoadModules().then(() => { if (curTab === tab) window.switchTab(tab); })
          .catch(() => { switchTab._retried = null; fail(new Error('页面模块加载失败')); });
      } else {
        switchTab._retried = null;
        fail(new Error('页面模块未加载成功，请刷新后台重试'));
      }
    } else switchTab._retried = null;
  } catch (e) { fail(e); }
}
function pagerHtml(key, total, size) {
  const page = pageState[key] || 1;
  const pages = Math.max(1, Math.ceil(total / size));
  return `<div class="pager"><button data-xcarg1="${esc(key)}" onclick="goPage(this.dataset.xcarg1, ${page - 1})" ${page <= 1 ? 'disabled' : ''}>上一页</button>
    <span>第 ${page} / ${pages} 页 · 共 ${total} 条</span>
    <button data-xcarg1="${esc(key)}" onclick="goPage(this.dataset.xcarg1, ${page + 1})" ${page >= pages ? 'disabled' : ''}>下一页</button></div>`;
}
function goPage(key, p) { if (p < 1) return; pageState[key] = p; switchTab(curTab); }

/* ---------- 看板 ---------- */
/* 柱状图（规格）：柱宽 12px、间距 6px、单色直角无阴影；零值显示 2px 浅灰线 */
function barChart(rows) {
  if (!rows || !rows.length) return '<div class="empty-tip">暂无数据</div>';
  const max = Math.max(1, ...rows.map(r => r.cnt));
  return `<div class="bars">${rows.map(r => `
    <div class="bcol" style="flex:1;">
      <div class="bval">${r.cnt}</div>
      <div class="bar${r.cnt === 0 ? ' zero' : ''}" title="${esc(r.day)}：${r.cnt}" style="height:${r.cnt === 0 ? 2 : Math.max(4, Math.round(r.cnt / max * 104))}px;"></div>
      <div class="blab">${String(r.day).slice(5)}</div>
    </div>`).join('')}</div>`;
}
/* 折线图（规格）：原生 SVG 手绘，220px 高、水平网格 #f0f1f4、1.5px 蓝线、hover 圆点 + tooltip；无渐变填充/发光/入场动画 */
function lineChart(rows) {
  if (!rows || !rows.length) return '<div class="empty-tip">暂无数据</div>';
  const W = 720, H = 220, PL = 10, PR = 10, PT = 16, PB = 24;
  const max = Math.max(1, ...rows.map(r => r.cnt));
  const iw = W - PL - PR, ih = H - PT - PB;
  const x = i => rows.length === 1 ? PL + iw / 2 : PL + (i * iw) / (rows.length - 1);
  const y = v => PT + ih - (v / max) * ih;
  const grid = [0, 1, 2, 3].map(i => { const gy = PT + (ih * i) / 3; return `<line x1="${PL}" y1="${gy}" x2="${W - PR}" y2="${gy}" stroke="#f0f1f4" stroke-width="1"/>`; }).join('');
  const pts = rows.map((r, i) => `${x(i).toFixed(1)},${y(r.cnt).toFixed(1)}`).join(' ');
  const dots = rows.map((r, i) => `<circle class="lc-pt" cx="${x(i).toFixed(1)}" cy="${y(r.cnt).toFixed(1)}" r="4" fill="#fff" stroke="#0071e3" stroke-width="1.5"><title>${esc(r.day)}：${r.cnt} 条</title></circle>`).join('');
  const labs = rows.map((r, i) => `<text class="lc-lab" x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(String(r.day).slice(5))}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%; height:220px; display:block;" role="img">${grid}<polyline points="${pts}" fill="none" stroke="#0071e3" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>${dots}${labs}</svg>`;
}
async function tabDashboard() {
  const myGen177 = window.__xcTabGen;
  /* 四个统计接口互相独立，并行发（原串行瀑布在跨洋 RTT 下要等 4 个来回） */
  const [d, trend, regTrend, sys] = await Promise.all([
    afetch('/admin/api/stats/overview'),
    afetch('/admin/api/stats/messages?days=7'),
    afetch('/admin/api/stats/registrations?days=14').catch(() => []),
    afetch('/admin/api/system').catch(() => null),
  ]);
  if (window.__xcTabGen !== myGen177 || curTab !== 'dashboard') return; /* 5.0.177 迟到渲染不覆盖已切走的页（点管家被看板盖回=假冻结） */
  const st = d.storage;
  const totalBytes = st.image.bytes + st.video.bytes + st.file.bytes + st.avatar.bytes;
  const bell = $('bellDot'); if (bell) bell.classList.toggle('hidden', !(d.pendingReports > 0));
  const metric = (lbl, num, sub, trend) => `<div class="metric"><div class="m-lbl"><span>${lbl}</span>${trend || ''}</div><div class="m-num">${num}</div><div class="m-sub">${sub || ''}</div></div>`;
  $('tabContent').innerHTML = `
    <div id="homeButler156" style="border:1px solid var(--line,#e5e5ea);border-radius:22px;padding:16px;margin-bottom:16px;background:var(--panel,#fff);box-shadow:0 6px 24px rgba(0,0,0,.06)">
      <div style="display:flex;align-items:center;gap:10px"><div style="flex:1"><div style="font-size:17px;font-weight:800">AI 管家</div><div class="b-meta">发一句话自动管理后台 · 发账号名就能操控 · 低风险直接执行，高风险先确认</div></div><button class="ghost small" onclick="switchTab('adminai')">打开完整对话</button></div>
      <div id="hbMsgs156" style="max-height:260px;overflow-y:auto;display:flex;flex-direction:column;gap:10px;margin:12px 0"></div>
      <div style="display:flex;gap:8px;overflow-x:auto;padding-bottom:8px;scrollbar-width:none">${['后台体检','网站数据总览','查订单','查举报','客服任务队列','孤儿文件报告','今日 AI 调用量'].map(t=>`<button class="ghost small" style="flex:none;border-radius:999px" data-hb-chip="${t}">${t}</button>`).join('')}</div>
      <div style="display:flex;align-items:center;gap:8px;padding:8px 8px 8px 16px;border:1px solid var(--line,#e5e5ea);border-radius:26px">
        <button class="ghost small" style="border-radius:50%;width:34px;height:34px;padding:0" title="更多指令" onclick="switchTab('adminai')">＋</button>
        <input id="hbText156" placeholder="给 AI 管家发指令，如：查张三余额并给他发通知" style="flex:1;border:none;outline:none;background:transparent;font-size:15px;min-width:0">
        <button class="ghost small" style="border-radius:999px" id="hbMic156" title="语音输入">语音</button>
        <button class="primary" style="border-radius:999px;padding:9px 18px" id="hbSend156">发送</button>
      </div>
    </div>
    <h2 style="margin-bottom:16px;">数据看板</h2>
    <div class="metrics">
      ${metric('总用户', d.totalUsers, '今日新增 ' + d.todayNew + ' 人', d.todayNew > 0 ? '<span class="trend-up">▲ 今日 +' + d.todayNew + '</span>' : '')}
      ${metric('当前在线', d.onlineCount, '实时在线用户数')}
      ${metric('消息总量', d.totalMsg, '今日 ' + d.todayMsg + ' 条')}
      ${metric('群组总数', d.totalGroups, '含公开与私密群')}
    </div>
    <div class="metrics">
      ${metric('今日打卡', d.todayCheckins, '今日已打卡人数')}
      ${metric('文件总占用', fmtBytes(totalBytes), `图 ${fmtBytes(st.image.bytes)} · 视频 ${fmtBytes(st.video.bytes)} · 文件 ${fmtBytes(st.file.bytes)} · 头像 ${fmtBytes(st.avatar.bytes)}`)}
      ${metric('待处理举报', d.pendingReports || 0, d.pendingReports > 0 ? '请到举报处理页跟进' : '没有积压举报')}
      ${metric('封禁用户', d.bannedUsers || 0, '当前处于封禁状态')}
    </div>
    ${sys && sys.disk && (1 - sys.disk.free / sys.disk.total) > 0.85 ? '<div class="alertbar red"><span class="dot r"></span>磁盘使用率已超过 85%，请及时清理孤儿文件或扩容（在「系统与备份」页操作）。</div>' : ''}
    ${(d.pendingReports > 0) ? `<div class="alertbar orange"><span class="dot o"></span>有 <b>&nbsp;${d.pendingReports}&nbsp;</b> 条举报待处理。<button class="tbtn" onclick="switchTab('reports')">去处理</button></div>` : ''}
    <div class="chart-card"><h3>近 7 天消息量</h3>${lineChart(trend)}</div>
    <div class="chart-card"><h3>近 14 天新增注册</h3>${barChart(regTrend)}</div>
    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
      <button class="primary" onclick="switchTab('appversions')">发版与协议（上传更新包 / 改隐私政策）</button>
      <button onclick="switchTab('oneclick')">一键管理网站</button>
      <button onclick="switchTab('exceptions')">异常中心</button>
      <button onclick="switchTab('rbac')">角色 &amp; 权限管理（给管理员开通页面）</button>
    </div>
    <div style="display:flex; gap:8px;">
      <a href="/admin/api/export/users.csv" onclick="return dlWithToken(event, this.href)"><button>导出用户 CSV</button></a>
      <a href="/admin/api/export/messages.csv" onclick="return dlWithToken(event, this.href)"><button>导出消息 CSV</button></a>
    </div><div id="siteStatsHost"></div>`;
  /* 5.0.177 网站数据总览重渲染延到空闲帧，看板首屏/管家入口先可点 */
  if (window.renderSiteStats) { const go177 = () => { if (curTab === 'dashboard') window.renderSiteStats(); };
    if ('requestIdleCallback' in window) requestIdleCallback(go177, { timeout: 1200 }); else setTimeout(go177, 350); }
  /* (156) 首页 AI 管家接线：同管线发送/确认/最近结果 */
  (() => {
    const box = $('hbMsgs156'), inp = $('hbText156'); if (!box || !inp) return;
    const add = (me, text, meta) => { const d = document.createElement('div'); d.style.cssText = 'display:flex;' + (me ? 'justify-content:flex-end' : '');
      d.innerHTML = `<div style="max-width:86%;padding:10px 14px;border-radius:18px;font-size:14.5px;line-height:1.65;white-space:pre-wrap;word-break:break-word;${me ? 'background:#0071e3;color:#fff;border-bottom-right-radius:6px' : 'background:var(--panel2,#f2f2f7);border-bottom-left-radius:6px'}"></div>`;
      d.firstChild.textContent = text; box.appendChild(d);
      if (meta && meta.confirm) { const b = document.createElement('button'); b.className = 'danger'; b.textContent = '确认执行：' + (meta.confirm.action_name || meta.confirm.action);
        b.onclick = async () => { b.disabled = true; try { const r = await afetch('/admin/api/ai34/butler/confirm', { method: 'POST', body: { op_token: meta.confirm.op_token } });
          if (r.needs_second_confirm) { add(false, r.msg || '请二次确认', { confirm: { action: r.action, action_name: '二次确认：' + (r.action_name || ''), op_token: r.op_token } }); return; }
          add(false, '已执行：' + (r.msg || '')); } catch (e) {
          if (/FACE|人脸/.test(e.message || '')) { let tk178 = sessionStorage.getItem('xc_admin_face_ticket') || '';
            try { const j = JSON.parse(localStorage.getItem('xc_face_ticket37') || 'null'); if (!tk178 && j && j.exp > Date.now()) tk178 = j.ticket; } catch {}
            if (tk178) { try { const r2 = await afetch('/admin/api/ai34/butler/confirm', { method: 'POST', body: { op_token: meta.confirm.op_token, face_ticket: tk178 } });
              sessionStorage.removeItem('xc_admin_face_ticket'); try { localStorage.removeItem('xc_face_ticket37'); } catch {}
              add(false, '已执行（人脸核验通过）：' + (r2.msg || '')); return; } catch (e2) { add(false, '执行失败：' + e2.message); b.disabled = false; return; } }
            add(false, '被拦截：' + e.message + ''); b.disabled = false; return; }
          add(false, '执行失败：' + e.message); b.disabled = false; } };
        box.appendChild(b); }
      box.scrollTop = box.scrollHeight; return d; };
    const send = async () => { const text = inp.value.trim(); if (!text) return; inp.value = ''; add(true, text);
      const think = add(false, '思考中…');
      try { const r = await afetch('/admin/api/ai34/admin-chat/send', { method: 'POST', body: { text } }); think.remove(); add(false, r.reply || '', r.meta); }
      catch (e) { think.remove(); add(false, '请求失败：' + e.message); } };
    $('hbSend156').onclick = send;
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
    document.querySelectorAll('[data-hb-chip]').forEach(b => b.onclick = () => { inp.value = b.dataset.hbChip; send(); });
    const mic = $('hbMic156'); if (mic) mic.onclick = () => { if (window.xcVoice158) xcVoice158({ input: inp, btn: mic, context: '后台管家', uploadUrl: '/admin/api/ai34/voice-note', token: atoken }); };
  })(); /* 5.0.46 网站数据总览整合进首页 */
}
async function dlWithToken(e, url) {
  e.preventDefault();
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + atoken } });
  if (!r.ok) { toast('导出失败（HTTP ' + r.status + '），请确认权限后重试', 'err'); return false; }
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = url.split('/').pop();
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return false;
}

/* ---------- 用户 ---------- */
/* (22) 用户表「更多」菜单：原行内 15 个动作全部收进来（函数不变，只是入口收口）；点外部关闭 */
function toggleUserMenu22(ev, uid) {
  ev.stopPropagation();
  const old = document.getElementById('userMenu22'); if (old) { old.remove(); return; }
  const u = (window._usersById22 || {})[uid] || { id: uid };
  const items = [
    ['消息', `userMessages(${uid})`],
    [u.vip_until && u.vip_until > Date.now() ? (u.vip_level >= 2 ? 'SVIP 中 · 设置会员' : 'VIP 中 · 设置会员') : '开通 VIP/SVIP', `setVipDirect(${uid})`],
    ['画像', `callOpsAdmin('userProfileFull',${uid})`],
    ['冻结/解冻钱包', `freezeWallet(${uid})`],
    ['用户时光机', `timeMachine(${uid})`],
    ['强下线', `forceLogout(${uid})`],
    ['应用锁' + (u.app_lock_enabled ? '：开（点此强制关闭）' : '：关'), `appLockAdmin(${uid})`],
    ['发徽章', `grantBadgeDirect(${uid})`],
    ['指定解锁', `callOpsAdmin('grantUnlock',${uid})`],
    ['余额', `walletAdmin(${uid})`],
    u.status === 'banned' ? ['解封', `unbanUser(${uid})`] : ['封禁', `banUser(${uid})`, 'danger'],
  ];
  if (adminMe && adminMe.role === 'owner') items.push(['改角色', `setRole(${uid})`]);
  const m = document.createElement('div');
  m.id = 'userMenu22'; m.className = 'user-menu22';
  m.innerHTML = items.map(([t, fn, cls]) => `<button class="${cls || ''}" onclick="document.getElementById('userMenu22').remove();${fn}">${esc(t)}</button>`).join('');
  document.body.appendChild(m);
  const r = ev.currentTarget.getBoundingClientRect();
  m.style.top = Math.max(8, Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 4)) + 'px';
  m.style.left = Math.max(8, Math.min(window.innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth)) + 'px';
  setTimeout(() => document.addEventListener('click', function h() { const x = document.getElementById('userMenu22'); if (x) x.remove(); document.removeEventListener('click', h); }), 0);
}
/* (22) 统一审核中心：聚合读 /admin/api/review-center，处理动作走各模块既有接口，状态单源 */
async function tabReviewCenter() {
  const st = pageState.reviewStatus || 'pending';
  const d = await afetch('/admin/api/review-center?status=' + st);
  const data = d.data || d;
  const tag = s => s === 'pending' ? '<span class="tag22 pend">待审核</span>' : s === 'approved' ? '<span class="tag22 ok">已通过</span>' : s === 'resolved' ? '<span class="tag22 ok">已处理</span>' : '<span class="tag22 bad">已驳回</span>';
  const act = it => {
    if (it.status !== 'pending') return '';
    if (it.kind === 'shop') return `<button class="tbtn" onclick="reviewShop22(${it.id},1)">通过</button> <button class="tbtn danger" onclick="reviewShop22(${it.id},0)">驳回</button>`;
    if (it.kind === 'verify') return `<button class="tbtn" onclick="reviewVerify22(${it.id},1)">通过</button> <button class="tbtn danger" onclick="reviewVerify22(${it.id},0)">驳回</button>`;
    if (it.kind === 'certify') return `<button class="tbtn" onclick="reviewCertify22(${it.id},1)">通过</button> <button class="tbtn danger" onclick="reviewCertify22(${it.id},0)">驳回</button>`;
    if (it.kind === 'report') return `<button class="tbtn" onclick="reviewReport22(${it.id})">去处理</button>`;
    return '';
  };
  $('tabContent').innerHTML = `<h2 style="margin-bottom:6px;">审核中心</h2>
    <div class="b-meta" style="margin-bottom:12px;">商家入驻、商家认证、官方认证、举报四类待审一处看全；处理结果与商家侧「消息与申请」是同一条记录，自动同步。各模块原审核入口仍可用，状态一致。</div>
    <div class="filterbar">
      ${['pending', 'approved', 'rejected'].map(s => `<button class="${st === s ? 'primary' : ''}" data-xcarg1="${esc(s)}" onclick="pageState.reviewStatus=this.dataset.xcarg1;switchTab('review')">${s === 'pending' ? '待审核' + (data.counts && data.counts.pending ? '（' + data.counts.pending + '）' : '') : s === 'approved' ? '已通过' : '已驳回'}</button>`).join('')}
    </div>
    <table class="adm-users-table"><tr><th>类型</th><th>事项</th><th>申请人</th><th>状态</th><th>原因/备注</th><th>时间</th><th>操作</th></tr>
    ${(data.list || []).map(it => `<tr><td>${esc(it.kind_label)}</td><td>${esc(it.title)}</td><td>${esc(it.subtitle || '')}</td><td>${tag(it.status)}</td><td style="white-space:normal;max-width:260px;">${esc(it.reason || '')}</td><td>${esc(fmtT(it.created_at))}</td><td><div class="ops">${act(it)}</div></td></tr>`).join('') || '<tr><td colspan="7"><div class="empty-tip">这个分组暂时没有记录。</div></td></tr>'}</table>`;
}
async function reviewShop22(id, approve) {
  let reason = '';
  if (!approve) { reason = await aPrompt('驳回原因（商家会看到）', '资料不符合要求'); if (reason == null) return; }
  await afetch(`/admin/api/shops/${id}/review`, { method: 'POST', body: { approve: !!approve, reason } });
  toast(approve ? '已通过，商家已收到通知' : '已驳回，原因已同步给商家'); switchTab('review');
}
async function reviewVerify22(id, approve) {
  let reason = '';
  if (!approve) { reason = await aPrompt('驳回原因（商家会看到）', '资料不符合要求'); if (reason == null) return; }
  await afetch(`/admin/api/verifies/${id}/decide`, { method: 'POST', body: { ok: !!approve, reason } });
  toast('已处理，商家侧同步更新'); switchTab('review');
}
async function reviewCertify22(id, approve) {
  let reason = '';
  if (!approve) { reason = await aPrompt('驳回原因', ''); if (reason == null) return; }
  await afetch(`/admin/api/verify-apps/${id}/review`, { method: 'POST', body: { approve: !!approve, reason } });
  toast('已处理'); switchTab('review');
}
function reviewReport22(id) { pageState.reportFocus22 = id; switchTab('reports'); }

async function tabUsers() {
  const page = pageState.users || 1;
  const kw = pageState.usersKw || '', st = pageState.usersStatus || '';
  const d = await afetch(`/admin/api/users?page=${page}&size=20&keyword=${encodeURIComponent(kw)}&status=${st}`);
  $('tabContent').innerHTML = `<h2 style="margin-bottom:16px;">用户管理</h2>
    <div class="filterbar">
      <input id="uKw" placeholder="搜账号 / 昵称" value="${esc(kw)}" style="width:220px;">
      <select id="uStatus"><option value="">全部状态</option><option value="active" ${st === 'active' ? 'selected' : ''}>正常</option><option value="banned" ${st === 'banned' ? 'selected' : ''}>已封禁</option></select>
      <button class="primary" id="uSearch">查询</button>
      <span style="flex:1;"></span>
      <button id="batchBan">批量封禁</button><button id="batchUnban">批量解封</button><button id="batchNotify">批量发通知</button><button id="batchCoins">批量发金币</button><button id="batchDel" class="danger">批量删除</button>
    </div>
    <div class="b-meta" style="margin:-8px 0 12px;">勾选行后可批量操作（超级管理员不会被处理）；点昵称或「详情」打开用户中心抽屉。</div>
    <table class="adm-users-table"><tr><th style="width:36px;"><input type="checkbox" id="uCheckAll"></th><th class="n">ID</th><th>账号</th><th>昵称</th><th>角色</th><th>状态</th><th>注册时间</th><th>最后活跃</th><th>操作</th></tr>
    ${d.list.map(u => `<tr><td><input type="checkbox" class="u-check" value="${u.id}"></td><td class="n">${u.id}</td><td>${esc(u.account)}</td><td><button class="tbtn" onclick="openUcDetail(${u.id})" style="font-weight:500;">${esc(u.username)}</button></td>
      <td>${u.role === 'owner' ? '<span style="color:#7d3ff2;">超级管理员</span>' : u.role === 'admin' ? '<span style="color:var(--blue);">管理员</span>' : '<span style="color:var(--sub);">普通用户</span>'}</td>
      <td>${u.status === 'banned' ? '<span class="dot r"></span>已封禁' : '<span class="dot g"></span>正常'}</td>
      <td>${esc(u.reg_time || '')}</td><td>${esc(u.last_active || '-')}</td>
      <td><div class="ops">
        <button class="tbtn" onclick="openUcDetail(${u.id})">详情</button>
        <button class="tbtn" onclick="loanConfigAdmin(${u.id})" style="font-weight:700;color:var(--blue)">修改信用额度</button>
        <button class="tbtn" onclick="toggleUserMenu22(event, ${u.id})">更多</button>
      </div></td></tr>`).join('') || '<tr><td colspan="9"><div class="empty-tip">没有符合条件的用户，换个关键词试试。</div></td></tr>'}</table>
    ${pagerHtml('users', d.total, 20)}`;
  window._usersById22 = {}; (d.list || []).forEach(u => { window._usersById22[u.id] = u; }); // (22) 更多菜单读行数据
  $('uSearch').onclick = () => { pageState.usersKw = $('uKw').value; pageState.usersStatus = $('uStatus').value; pageState.users = 1; tabUsers(); };
  const checkedIds = () => [...document.querySelectorAll('.u-check:checked')].map(c => Number(c.value));
  $('uCheckAll').onchange = e => document.querySelectorAll('.u-check').forEach(c => { c.checked = e.target.checked; });
  const batch = async action => {
    const ids = checkedIds();
    if (!ids.length) return aAlert('先勾选用户');
    if (!await aConfirm(`确定对 ${ids.length} 个用户执行「${action === 'ban' ? '封禁' : action === 'unban' ? '解封' : '删除'}」？`)) return;
    if (action === 'delete' && !await aConfirm(`再次确认：永久删除这 ${ids.length} 个用户及其账号？此操作不可恢复（仅超级站长可执行，全程审计）。`)) return; /* v1.23.20 批量删除二次确认 */
    // 灵动通知条：任务上岛，进度由服务端逐项回写（activityId 关联），岛上点「取消任务」可中途停手
    let actId = null;
    if (window.Island && Island.isEnabled()) {
      const a = await Island.push({ type: 'batch', title: action === 'ban' ? '批量封禁' : action === 'unban' ? '批量解封' : '批量删除', subtitle: `准备处理 ${ids.length} 个用户`, progress: 0, priority: 70 });
      actId = a && a.id;
    }
    const d = await afetch('/admin/api/users/batch', { method: 'POST', body: { ids, action, activityId: actId || undefined } });
    aAlert(d && d.canceled ? `已取消，完成 ${d.count} 个` : '已处理 ' + d.count + ' 个'); tabUsers();
  };
  $('batchNotify').onclick = async () => {
    const ids = checkedIds(); if (!ids.length) return aAlert('先勾选用户');
    const text = await aPrompt(`给勾选的 ${ids.length} 个用户发系统通知（官方私信）`, '');
    if (!text) return;
    const r = await afetch('/admin/api/ops/users/batch-notify', { method: 'POST', body: { ids, text } });
    aAlert('已发送给 ' + r.count + ' 个用户');
  };
  $('batchCoins').onclick = async () => {
    const ids = checkedIds(); if (!ids.length) return aAlert('先勾选用户');
    const yuanTxt = await aPrompt(`给勾选的 ${ids.length} 个用户每人发多少元？（走钱包账本，可填负数扣回）`, '10');
    if (yuanTxt === null) return;
    const yuan = Number(yuanTxt);
    if (!Number.isFinite(yuan) || yuan === 0) return aAlert('金额不合法');
    if (!await aConfirm(`确定给 ${ids.length} 个用户每人${yuan > 0 ? '发' : '扣'} ¥${Math.abs(yuan)}？`)) return;
    const r = await afetch('/admin/api/ops/users/batch-coins', { method: 'POST', body: { ids, yuan } });
    aAlert('已处理 ' + r.count + ' 个用户' + (r.failed ? '，失败 ' + r.failed + ' 个' : ''));
  };
  $('batchBan').onclick = () => batch('ban');
  $('batchUnban').onclick = () => batch('unban');
  $('batchDel').onclick = () => batch('delete');
}
async function userDetail(id) {
  const u = await afetch('/admin/api/users/' + id);
  aShowText('用户详情', `账号：${u.account}\n昵称：${u.username}\n角色：${u.role} · 状态：${u.status}${u.banned_reason ? '\n封禁原因：' + u.banned_reason : ''}\n好友 ${u.friendCount} · 群 ${u.groupCount} · 消息 ${u.msgCount} · 动态 ${u.momentCount}\n签名：${u.signature || '-'}\n注册：${fmtT(u.created_at)} · 最后活跃：${fmtT(u.last_active_at)}`);
}
async function userMessages(id) {
  const list = await afetch('/admin/api/users/' + id + '/messages?size=50');
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">用户 ${id} 发出的消息</h2>
    <table><tr><th>类型</th><th>内容</th><th>时间</th></tr>
    ${list.map(m => `<tr><td>${m.kind === 'group' ? '群聊' : '私聊'}·${esc(m.type)}</td><td class="content-cell">${m.type === 'text' ? esc(m.content) : '[' + m.type + '] ' + esc(m.content)}</td><td>${fmtT(m.created_at)}</td></tr>`).join('')}</table>
    <div class="pager"><button onclick="switchTab('users')">← 返回用户列表</button></div>`;
}
async function banUser(id) {
  const reason = await aPrompt('封禁原因（可留空）'); if (reason === null) return;
  let hours = await aPick({ title: '封禁多久？', def: 24, danger: true, okText: '确认封禁', options: [
    { value: 1, label: '1 小时' }, { value: 24, label: '1 天' }, { value: 168, label: '1 周' },
    { value: 720, label: '30 天' }, { value: 0, label: '永久封禁', danger: true },
    { value: 'custom', label: '自定义时长', sub: '自己填小时数' }] });
  if (hours === null) return;
  if (hours === 'custom') { hours = await aPrompt('封禁时长（小时）', '24'); if (hours === null) return; }
  await afetch('/admin/api/users/' + id + '/ban', { method: 'POST', body: { reason, hours: Number(hours) || 0 } });
  tabUsers();
}
async function unbanUser(id) { await afetch('/admin/api/users/' + id + '/unban', { method: 'POST' }); tabUsers(); }
async function setRole(id) {
  const role = await aPick({ title: '设置角色', options: [
    { value: 'member', label: '普通用户', sub: '无后台权限' },
    { value: 'admin', label: '管理员', sub: '可登录后台，按权限开放页面' },
    { value: 'owner', label: '站长', sub: '最高权限，全部页面恒放行', danger: true }] });
  if (!role) return;
  try { await afetch('/admin/api/users/' + id + '/role', { method: 'PUT', body: { role } }); tabUsers(); }
  catch (e) { aAlert(e.message); }
}

/* ---------- 消息检索 ---------- */
async function tabMessages(kind) {
  const key = 'msg' + kind;
  const page = pageState[key] || 1;
  const kw = pageState[key + 'Kw'] || '';
  const d = await afetch(`/admin/api/messages/${kind}?page=${page}&size=20&keyword=${encodeURIComponent(kw)}`);
  const rows = kind === 'private'
    ? d.map(m => `<tr><td>${m.id}</td><td>${esc(m.from_name || '')}(${esc(m.from_acc || '')}) → ${esc(m.to_name || '')}(${esc(m.to_acc || '')})</td><td>${esc(m.type)}</td><td class="content-cell">${m.recalled ? '<i>（已撤回）</i>' : m.type === 'text' ? esc(m.content) : esc(m.content)}</td><td>${fmtT(m.created_at)}</td></tr>`).join('')
    : d.map(m => `<tr><td>${m.id}</td><td>${esc(m.group_name || '')}(群${m.group_id}) · ${esc(m.username || '')}</td><td>${esc(m.type)}</td><td class="content-cell">${m.recalled ? '<i>（已撤回）</i>' : m.type === 'text' ? esc(m.content) : esc(m.content)}</td><td>${fmtT(m.created_at)}</td></tr>`).join('');
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">${kind === 'private' ? '私聊' : '群消息'}检索（只读）</h2>
    <div class="toolbar"><input id="mKw" placeholder="关键词" value="${esc(kw)}"><button class="primary" id="mSearch">搜索</button></div>
    <table><tr><th>ID</th><th>会话</th><th>类型</th><th>内容</th><th>时间</th></tr>${rows || '<tr><td colspan="5">无结果</td></tr>'}</table>
    <div class="pager"><button data-xcarg1="${esc(key)}" onclick="goPage(this.dataset.xcarg1, ${page - 1})" ${page <= 1 ? 'disabled' : ''}>上一页</button><span>第 ${page} 页</span><button data-xcarg1="${esc(key)}" onclick="goPage(this.dataset.xcarg1, ${page + 1})" ${d.length < 20 ? 'disabled' : ''}>下一页</button></div>`;
  $('mSearch').onclick = () => { pageState[key + 'Kw'] = $('mKw').value; pageState[key] = 1; switchTab(curTab); };
}

/* ---------- 群组 ---------- */
async function tabGroups() {
  const page = pageState.groups || 1;
  const d = await afetch('/admin/api/groups?page=' + page + '&size=20');
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">群组管理</h2>
    <table><tr><th>群号</th><th>群名</th><th>群主</th><th>成员数</th><th>公告</th><th>操作</th></tr>
    ${d.map(g => `<tr><td>${g.id}</td><td>${esc(g.name)}</td><td>${esc(g.owner_name || '')}</td><td>${g.member_count}</td>
      <td class="content-cell">${esc(g.announcement || '')}</td>
      <td><div class="ops"><button onclick="groupDetail(${g.id})">成员</button><button class="danger" onclick="dissolveGroup(${g.id})">解散</button></div></td></tr>`).join('')}</table>
    <div class="pager"><button onclick="goPage('groups', ${page - 1})" ${page <= 1 ? 'disabled' : ''}>上一页</button><span>第 ${page} 页</span><button onclick="goPage('groups', ${page + 1})" ${d.length < 20 ? 'disabled' : ''}>下一页</button></div>`;
}
async function groupDetail(id) {
  const d = await afetch('/admin/api/groups/' + id);
  aShowText('群成员', d.members.map(m => `${m.username}（${m.account}）- ${m.role}${m.muted ? ' · 已禁言' : ''}`).join('\n'));
}
async function pinMoment(id) {
  const d = await afetch('/admin/api/moments/' + id + '/pin', { method: 'POST', body: {} });
  aAlert(d.pinned ? '已设为官方置顶' : '已取消置顶');
  tabMoments();
}
async function dissolveGroup(id) {
  if (!await aConfirm('解散该群？群消息将被删除。')) return;
  await afetch('/admin/api/groups/' + id, { method: 'DELETE' });
  tabGroups();
}

/* ---------- 内容审核 ---------- */
async function tabMoments() {
  const page = pageState.moments || 1;
  const d = await afetch('/admin/api/content/moments?page=' + page + '&size=20');
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">动态审核</h2>
    <table><tr><th>ID</th><th>作者</th><th>内容</th><th>媒体</th><th>时间</th><th>操作</th></tr>
    ${d.map(m => { const imgs = safeJsonArr(m.images); return `<tr><td>${m.id}</td><td>${esc(m.username || '')}</td>
      <td class="content-cell">${esc(m.content)}</td>
      <td>${imgs.slice(0, 2).map(u => `<img class="thumb" src="${esc(u)}">`).join(' ')}</td>
      <td>${fmtT(m.created_at)}</td><td><div class="ops"><button onclick="pinMoment(${m.id})">官方置顶</button>${m.anonymous ? `<button onclick="traceApply(${m.id})">申请溯源</button>` : ''}<button class="danger" onclick="delMoment(${m.id})">删除</button></div></td></tr>`; }).join('') || '<tr><td colspan="6"><div class="empty-tip">暂无动态</div></td></tr>'}</table>
    <div class="pager"><button onclick="goPage('moments', ${page - 1})" ${page <= 1 ? 'disabled' : ''}>上一页</button><span>第 ${page} 页</span><button onclick="goPage('moments', ${page + 1})" ${d.length < 20 ? 'disabled' : ''}>下一页</button></div><div id="tracePanel"></div>`;
  const tp = await tracePanelHtml(); const tpel = $('tracePanel'); if (tpel) tpel.innerHTML = tp;
}
async function delMoment(id) { if (!await aConfirm('删除这条动态？')) return; await afetch('/admin/api/content/moments/' + id, { method: 'DELETE' }); tabMoments(); }
/* (R7) 树洞溯源：匿名动态作者默认脱敏；管理员填理由申请 → 站长审批 → 通过后查看（全程审计） */
window.traceApply = async (momentId) => {
  const reason = await aPrompt('填写溯源理由（必填，将记录在案）：');
  if (!reason) return;
  try { await afetch('/admin/api/trace/request', { method: 'POST', body: { momentId, reason } }); aAlert('溯源申请已提交，等待站长审批'); tabMoments(); }
  catch (e) { aAlert(e.message); }
};
window.traceDecide = async (id, approve) => {
  await afetch('/admin/api/trace/' + id + '/decide', { method: 'POST', body: { approve } });
  aAlert(approve ? '已批准' : '已驳回'); tabMoments();
};
window.traceReveal = async (id) => {
  try {
    const d = await afetch('/admin/api/trace/' + id + '/reveal');
    const a = d.author || {};
    aAlert('作者：' + (a.username || '') + '（账号 ' + (a.account || '') + (a.custom_id ? '，小聊号 ' + a.custom_id : '') + '，ID ' + a.id + '）\n本次查看已写入审计日志。');
  } catch (e) { aAlert(e.message); }
};
async function tracePanelHtml() {
  try {
    const rows = await afetch('/admin/api/trace/requests');
    if (!rows || !rows.length) return '';
    return '<div class="card" style="margin-top:16px;"><h3>树洞溯源申请</h3>' + rows.map(t => '<div style="padding:6px 0; border-bottom:1px dashed #e5e7eb; font-size:13px;">#' + t.id + ' 动态#' + t.moment_id + ' · 申请人 ' + esc(t.requester_name || '') + ' · 理由：' + esc(t.reason || '') + ' · 状态：<b>' + esc(t.status) + '</b>' +
      (t.status === 'pending' && adminMe && adminMe.role === 'owner' ? ' <button class="ghost small" onclick="traceDecide(' + t.id + ', true)">批准</button><button class="ghost small" onclick="traceDecide(' + t.id + ', false)">驳回</button>' : '') +
      (t.status === 'approved' ? ' <button class="ghost small" onclick="traceReveal(' + t.id + ')">查看作者</button>' : '') + '</div>').join('') + '</div>';
  } catch { return ''; }
}
async function tabComments() {
  const page = pageState.comments || 1;
  const tt = pageState.commentsType || '';
  const d = await afetch(`/admin/api/content/comments?page=${page}&size=20&targetType=${tt}`);
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">评论 / 留言审核</h2>
    <div class="toolbar"><select id="cType"><option value="">全部</option><option value="moment" ${tt === 'moment' ? 'selected' : ''}>动态评论</option><option value="board" ${tt === 'board' ? 'selected' : ''}>留言板</option></select>
    <button class="primary" id="cGo">筛选</button></div>
    <table><tr><th>ID</th><th>类型</th><th>作者</th><th>内容</th><th>时间</th><th>操作</th></tr>
    ${d.map(c => `<tr><td>${c.id}</td><td>${c.target_type === 'board' ? '留言板→用户' + c.target_id : '动态' + c.target_id}</td><td>${esc(c.username || '')}</td>
      <td class="content-cell">${esc(c.content)}</td><td>${fmtT(c.created_at)}</td>
      <td><button class="danger" onclick="delComment(${c.id})">删除</button></td></tr>`).join('') || '<tr><td colspan="6"><div class="empty-tip">暂无评论 / 留言</div></td></tr>'}</table>
    <div class="pager"><button onclick="goPage('comments', ${page - 1})" ${page <= 1 ? 'disabled' : ''}>上一页</button><span>第 ${page} 页</span><button onclick="goPage('comments', ${page + 1})" ${d.length < 20 ? 'disabled' : ''}>下一页</button></div>`;
  $('cGo').onclick = () => { pageState.commentsType = $('cType').value; pageState.comments = 1; tabComments(); };
}
async function delComment(id) { if (!await aConfirm('删除这条评论/留言？')) return; await afetch('/admin/api/content/comments/' + id, { method: 'DELETE' }); tabComments(); }

/* ---------- 打卡 / 收藏 / 日志 ---------- */
async function tabCheckins() {
  const d = await afetch('/admin/api/checkins?size=20');
  const ppage = pageState.photock || 1;
  const pd = await afetch('/admin/api/photo-checkins?size=20&page=' + ppage).catch(() => ({ list: [], total: 0 }));
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">打卡记录（今日 ${d.todayCount} 人）</h2>
    <table><tr><th>用户</th><th>日期</th><th>附言</th><th>时间</th></tr>
    ${d.list.map(c => `<tr><td>${esc(c.username || '')}（${esc(c.account || '')}）</td><td>${c.checkin_date}</td><td class="content-cell">${esc(c.note || '')}</td><td>${fmtT(c.created_at)}</td></tr>`).join('')}</table>
    <h2 style="margin:22px 0 6px;">拍照打卡记录（共 ${pd.total} 条）</h2>
    <div style="color:var(--muted,#888); font-size:12.5px; margin-bottom:12px;">用户在打卡页知情同意后主动拍摄上传，照片与位置仅供考勤核对；每次打开本页查看都会记入管理员操作日志。</div>
    ${pd.list.length ? `<div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(210px,1fr)); gap:12px;">
      ${pd.list.map(c => `<div style="border:1px solid var(--border,#e5e5ea); border-radius:12px; overflow:hidden; background:var(--panel,#fff);">
        <a href="${esc(c.photo_url)}" target="_blank" rel="noopener"><img src="${esc(c.photo_url)}" alt="打卡照片" loading="lazy" style="width:100%; height:150px; object-fit:cover; display:block;"></a>
        <div style="padding:9px 11px; font-size:12.5px; line-height:1.65;">
          <b>${esc(c.username || '')}</b>（${esc(c.account || '')}）<br>
          🕐 ${fmtT(c.created_at)}<br>
          📍 ${esc(c.address || '') || (Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng)) && c.lat != null ? Number(c.lat).toFixed(5) + ', ' + Number(c.lng).toFixed(5) : '未提供位置')}
          ${c.address && c.lat != null && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng)) ? `<br><span style="color:var(--muted,#888);">${Number(c.lat).toFixed(5)}, ${Number(c.lng).toFixed(5)}</span>` : ''}
        </div></div>`).join('')}
    </div>
    <div class="pager"><button onclick="goPhotoCheckins(${ppage - 1})" ${ppage <= 1 ? 'disabled' : ''}>上一页</button><span>第 ${ppage} 页</span><button onclick="goPhotoCheckins(${ppage + 1})" ${pd.list.length < 20 ? 'disabled' : ''}>下一页</button></div>`
    : '<div style="color:var(--muted,#888); font-size:13px;">暂无拍照打卡记录</div>'}`;
}
function goPhotoCheckins(p) { if (p < 1) return; pageState.photock = p; tabCheckins(); }
async function tabFavorites() {
  const d = await afetch('/admin/api/favorites?size=20');
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">收藏记录（只读）</h2>
    <table><tr><th>ID</th><th>用户</th><th>类型</th><th>内容快照</th><th>时间</th></tr>
    ${d.map(f => { let snap = {}; try { snap = JSON.parse(f.snapshot || '{}'); } catch {}
      return `<tr><td>${f.id}</td><td>${esc(f.username || '')}</td><td>${f.kind}</td><td class="content-cell">${esc(snap.content || '[' + (snap.type || '') + ']')}</td><td>${fmtT(f.created_at)}</td></tr>`; }).join('')}</table>`;
}
const logDetails = {};
function showLogDetail(id) { aShowText('日志详情', logDetails[id] || '（无详情）'); }
async function tabLogs() {
  const page = pageState.logs || 1;
  const d = await afetch('/admin/api/logs?page=' + page + '&size=20');
  d.forEach(l => { logDetails[l.id] = String(l.detail || ''); });
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">管理员操作日志</h2>
    <table><tr><th>ID</th><th>操作人</th><th>动作</th><th>对象</th><th>详情</th><th>IP</th><th>时间</th></tr>
    ${d.map(l => { const det = String(l.detail || ''); const short = det.length > 90 ? det.slice(0, 90) + '…' : det;
      return `<tr><td>${l.id}</td><td>${esc(l.admin_account || '')}</td><td>${esc(l.action)}</td><td>${esc(l.target_type)} ${l.target_id || ''}</td>
      <td class="content-cell">${esc(short)}${det.length > 90 ? ` <a href="javascript:void(0)" onclick="showLogDetail(${l.id})">看全文</a>` : ''}</td><td>${esc(l.ip || '')}</td><td>${fmtT(l.created_at)}</td></tr>`; }).join('')}</table>
    <div class="pager"><button onclick="goPage('logs', ${page - 1})" ${page <= 1 ? 'disabled' : ''}>上一页</button><span>第 ${page} 页</span><button onclick="goPage('logs', ${page + 1})" ${d.length < 20 ? 'disabled' : ''}>下一页</button></div>`;
}

/* ---------- 管理员管理（仅站长）：任命/撤销 + 按模块的权限开关 ---------- */
const TAB_PERM = { backupadm: 'system', mascotadm: 'siteset', dressupadm: 'content', activityCenter: 'announce', couponCenter: 'wallet', loanRisk: 'wallet', stockControl: 'stock', lotteryAdmin: 'lottery', riskOps: 'security', ipRisk: 'security', keyManage: 'security', privacyMask: 'security', logArchive: 'system', channelManage: 'system', configDiff: 'system', healthProbe: 'system', autoRules: 'system', perfadm: 'dashboard', apimon: 'system', clienterrors: 'system', taskqueue: 'system', segments: 'users', channels: 'users', blacklist: 'security', devices: 'security', assets: 'wallet', schedpub: 'content', heatctl: 'content', dmspam: 'content', topics: 'content', ledger: 'wallet', churn: 'dashboard', tickets: 'content', reviewtickets: 'content', modrules: 'content', pushcenter: 'announce', adminrisk: 'security', oneclick: 'system', exceptions: 'system', dashboard: 'dashboard', users: 'users', msgprivate: 'users', msggroup: 'users', groups: 'users', checkins: 'users', favorites: 'users', ucenter: 'users', filesarch: 'users', invites: 'invites', giftloan: 'invites', power: 'security', verify: 'content', feedbacks: 'content', reports: 'content', review: 'content', moments: 'content', comments: 'content', announce: 'announce', words: 'announce', siteset: 'siteset', system: 'system', security: 'security', secadm: 'security', soc: 'security', secguard: 'security', secxss: 'security', secddos: 'security', secleak: 'security', locadm: 'location', seccheck: 'security', qrpay: 'wallet', emailadm: 'system', cloud170adm: 'system', pastelogs: 'security', logs: 'logs', stockadm: 'stock', lottery: 'lottery', lifeadm: 'live', liveadm: 'live', kuaishuai: 'live', account: null, admins: 'owner', aimodel: 'system', aibutler: 'system', adminai: 'extra:menu_admin_ai', retention: 'dashboard', accounts: 'wallet', hot: 'content', certify: 'content', perms: 'security', appversions: 'siteset', rbac: 'extra:menu_rbac', myperms: null, faceadm: 'security', stock27: 'stock', latency1172: 'dashboard', trade118: 'stock', lottery1183: 'lottery', wealth1186: 'wallet', arena1186: 'wallet', fx1187: 'wallet', equity: 'wallet', vpay: 'wallet', chessai: 'system', orphan1272tab: 'wallet', sec1281tab: 'security', guard1280tab: 'security', compute1284tab: 'system', admfloat1298: 'system', albumPriv: 'users', econ120: 'wallet', econ120war: 'wallet', oss122: 'system', ownerInbox: 'content', tax1232: 'wallet', tree1238: 'content', v113face: 'security', v113device: 'security', v113cooldown: 'security', v113accel: 'system', v113keepalive: 'system', v113wheelaccount: 'wallet', v113redeem: 'wallet', v1165optin: 'security', v1170algo: 'system', v113audit: 'logs', v114nfc: 'security', v114bluetooth: 'security', v121: 'system', virus115: 'security' };
function applyPermVisibility() {
  if (!adminMe) return;
  const perms = adminMe.perms || [];
  const extras = adminMe.extras || [];
  const owner = isOwnerAdmin(adminMe);
  const serverMenus = Array.isArray(window.__myMenus37) ? window.__myMenus37 : null;
  document.querySelectorAll('.side button[data-tab]').forEach(b => {
    let show;
    if (owner) show = true; /* (Bug5) 站长全显，不受目录/权限表影响 */
    else if (serverMenus) show = serverMenus.includes(b.dataset.tab);
    else {
      const need = TAB_PERM[b.dataset.tab];
      show = true;
      if (need === 'owner') show = false;
      else if (need && String(need).startsWith('extra:')) show = extras.includes(String(need).slice(6));
      else if (need) show = perms.includes(need);
    }
    b.style.display = show ? '' : 'none';
  });
  const h = document.querySelector('.side-h');
  if (h) h.style.display = (owner || !serverMenus || serverMenus.includes('adminai')) ? '' : 'none';
}
window.applyPermVisibility = applyPermVisibility;
window.TAB_PERM = TAB_PERM;
let permCatalogCache = [];
async function tabAdmins() {
  if (!permCatalogCache.length) permCatalogCache = await afetch('/admin/api/perm-catalog');
  const admins = await afetch('/admin/api/admins');
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">管理员管理</h2>
    <div class="card" style="margin-bottom:16px;">
      <div style="font-weight:700; margin-bottom:8px;">任命新管理员</div>
      <div class="toolbar" style="margin-bottom:6px;"><input id="admSearchKw" placeholder="搜账号 / 昵称" style="min-width:220px;"><button class="primary" id="admSearchBtn">搜索用户</button></div>
      <div id="admSearchRes" style="color:#86868b; font-size:13px;">搜到用户后点「任命为管理员」；新管理员默认零权限（安全口径），任命后在下面逐项打开需要的模块。</div>
    </div>
    ${admins.map(a => `<div class="card" style="margin-bottom:14px;" data-admin-card="${a.id}">
      <div style="display:flex; align-items:center; gap:9px; flex-wrap:wrap;">
        <b style="font-size:16px;">${esc(a.username)}</b><span style="color:#86868b;">@${esc(a.account)} · ID ${a.id}</span>
        ${a.role === 'owner' ? '<span class="tag owner">站长</span>' : '<span class="tag admin">管理员</span>'}
        ${a.role !== 'owner' ? `<button class="danger" style="margin-left:auto;" onclick="revokeAdmin(${a.id})">撤销管理员</button>` : '<span style="margin-left:auto; color:#86868b; font-size:12.5px;">站长拥有全部权限，不受开关限制</span>'}
      </div>
      ${a.role !== 'owner' ? `<div style="margin-top:10px; display:grid; grid-template-columns:repeat(auto-fill,minmax(250px,1fr)); gap:6px 14px;">
        ${permCatalogCache.map(p => `<label class="perm-row"><span>${esc(p.name)}</span><input type="checkbox" class="sw" data-perm="${p.key}" ${a.perms.includes(p.key) ? 'checked' : ''} onchange="saveAdminPerms(${a.id})"></label>`).join('')}
      </div>
      <div style="color:#86868b; font-size:12.5px; margin-top:8px;">${a.perms_explicit ? '已单独配置权限，开关即时生效（对方下次请求即按新权限校验）。' : '尚未单独配置：当前为零权限，什么模块都进不去；拨动开关保存后按开关执行。'}大额调账的批准始终只有站长能做，不受这里影响。</div>` : ''}
    </div>`).join('')}`;
  $('admSearchBtn').onclick = async () => {
    const kw = $('admSearchKw').value.trim();
    if (!kw) return;
    const d = await afetch('/admin/api/users?page=1&size=10&keyword=' + encodeURIComponent(kw));
    $('admSearchRes').innerHTML = (d.list || []).map(u => `<div class="perm-row" style="padding:7px 0;"><span>${esc(u.username)}（@${esc(u.account)} · ID ${u.id}）${u.role === 'owner' ? ' ·  站长' : u.role === 'admin' ? ' · 已是管理员' : ''}</span>${u.role === 'member' ? `<button class="primary" onclick="appointAdmin(${u.id})">任命为管理员</button>` : ''}</div>`).join('') || '没搜到用户';
  };
}
async function appointAdmin(uid) {
  await afetch('/admin/api/admins/' + uid + '/role', { method: 'POST', body: { role: 'admin' } });
  aAlert('已任命为管理员（默认零权限，请在下方逐项打开需要的模块，或到「角色 & 权限管理」套用角色）');
  switchTab('admins');
}
async function revokeAdmin(uid) {
  if (!await aConfirm('撤销该用户的管理员身份？他立刻无法再登录后台。')) return;
  await afetch('/admin/api/admins/' + uid + '/role', { method: 'POST', body: { role: 'member' } });
  switchTab('admins');
}
async function saveAdminPerms(uid) {
  const card = document.querySelector(`[data-admin-card="${uid}"]`);
  if (!card) return;
  const perms = [...card.querySelectorAll('input[data-perm]:checked')].map(i => i.dataset.perm);
  if (!perms.length && !await aConfirm('一个权限都不给？对方将什么后台页面都打不开（仍能登录但无事可做）。确定保存？')) { switchTab('admins'); return; }
  try { await afetch('/admin/api/admins/' + uid + '/permissions', { method: 'PUT', body: { perms } }); toast('权限已保存，即时生效'); }
  catch (e) { aAlert(e.message); switchTab('admins'); }
}

/* ---------- 启动 ---------- */
/* v1.23.19 网页版 access 只在内存：刷新后内存为空，用 HttpOnly cookie refresh 换新 access 再进后台 */
async function restoreAdmin1249() {
  if (atoken) return true;
  try {
    if (!localStorage.getItem('xc_admin_session_hint')) return false;
    const r = await fetch('/admin/api/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!r.ok) { localStorage.removeItem('xc_admin_token'); return false; }
    const d = await r.json().catch(() => ({}));
    const t = d.data && d.data.token;
    if (!t) return false;
    atoken = t; localStorage.setItem('xc_admin_token', t); /* 保险库拦截：只进内存不落盘 */
    return true;
  } catch { return false; }
}
restoreAdmin1249().then(ok => { if (ok && atoken) bootAdmin1249(); else showLogin(); });
function bootAdmin1249() {
  afetch('/admin/api/auth/me').then(u => {
    adminMe = u;
    setTopUser(u);
    $('whoami').textContent = u.username + '（' + (isOwnerAdmin(u) ? '超级管理员' : '管理员') + '）';
    showAdmin(); applyPermVisibility(); if (window.loadMyMenus37) loadMyMenus37(); switchTab(xcInitialTab177());
    if (window.Island) Island.boot().then(() => syncIslandBtn());
  }).catch(() => showLogin());
}

/* ---------- 邀请码 ---------- */
const INV_TYPE_NAMES = { vault: '解锁·保险箱', hd: '解锁·原画质发送', kitty_vip: '解锁·专属装扮', wallet: '解锁·钱包（旧）', loan_cash: '贷款码（入账 ¥100,000）', vip: 'VIP 码', svip: 'SVIP 码', unlock_all: '全功能解锁码', balance: '余额码', points: '点券码', growth: '成长值码' };
function invParamText(c) {
  if (c.feature === 'loan_cash') return '¥100,000 入账';
  if (c.feature === 'vip' || c.feature === 'svip') return (c.days || 30) + ' 天';
  if (c.feature === 'balance') return '¥' + ((c.amount_cents || 0) / 100).toFixed(2);
  if (c.feature === 'points') return (c.points || 0) + ' 点券';
  if (c.feature === 'growth') return '+' + (c.growth || 0) + ' 成长值';
  if (c.feature === 'unlock_all') return '全部需解锁功能';
  return '—';
}
async function tabInvites() {
  const list = await afetch('/admin/api/invites');
  const statusTag = { active: '<span class="tag ok">有效</span>', expired: '<span class="tag warn">已过期</span>', used_up: '<span class="tag warn">已用完</span>', disabled: '<span class="tag banned">已停用</span>' };
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">邀请码管理</h2>
    <div class="card" style="margin-bottom:16px;">
      <div class="toolbar">
        <input id="invCode" placeholder="邀请码（数字/字母，如 8888 或 VIP2026）" style="min-width:220px;">
        <select id="invFeature">
          <option value="vault">解锁：保险箱</option><option value="hd">解锁：原画质发送</option><option value="kitty_vip">解锁：专属装扮</option>
          <option value="unlock_all">全功能解锁码（全部一次开）</option>
          <option value="loan_cash">贷款码（兑换入账 ¥100,000）</option>
          <option value="vip"> VIP 码</option><option value="svip"> SVIP 码</option>
          <option value="balance">余额码（金额自定）</option>
          <option value="points">点券码</option><option value="growth">成长值码</option>
        </select>
        <input id="invUses" type="number" value="1" min="1" style="width:100px;" title="可用次数">
      </div>
      <div class="toolbar" id="invExtra">
        <span id="invDaysWrap" style="display:none;">会员天数 <input id="invDays" type="number" value="30" min="1" style="width:90px;"></span>
        <span id="invAmtWrap" style="display:none;">金额（元） <input id="invAmt" type="number" value="100" min="0" step="0.01" style="width:110px;"></span>
        <span id="invPtsWrap" style="display:none;">点券数 <input id="invPts" type="number" value="100" min="1" style="width:100px;"></span>
        <span id="invGrowWrap" style="display:none;">成长值 <input id="invGrow" type="number" value="100" min="1" style="width:100px;"></span>
        <span>有效期
          <select id="invExp"><option value="0">永久</option><option value="1">1 天</option><option value="7">7 天</option><option value="30">30 天</option><option value="custom">自定义日期…</option></select>
          <input id="invExpAt" type="datetime-local" style="display:none;">
        </span>
        <button class="primary" id="invCreate">生成邀请码</button>
      </div>
      <div style="color:#86868b; font-size:12.5px;">用户在「设置 → 兑换邀请码」或功能解锁弹窗里输入即可兑换；同一个人同一个码只能兑换一次。会员码是站长发放通道（与商城购买互不影响）。</div>
    </div>
    <table><tr><th>邀请码</th><th>类型</th><th>面额/参数</th><th>使用情况</th><th>状态</th><th>到期时间</th><th>创建时间</th><th>操作</th></tr>
    ${list.map(c => `<tr><td><b>${esc(c.code)}</b></td><td>${INV_TYPE_NAMES[c.feature] || c.feature}</td>
      <td>${invParamText(c)}</td>
      <td>${c.used_count} / ${c.max_uses}</td><td>${statusTag[c.status] || c.status}</td>
      <td>${c.expires_at ? new Date(c.expires_at).toLocaleString('zh-CN') : '永久'}</td>
      <td>${new Date(c.created_at).toLocaleString('zh-CN')}</td>
      <td>${c.disabled ? '' : `<button onclick="disableInvite(${c.id})">停用</button>`}</td></tr>`).join('') || '<tr><td colspan="8">暂无邀请码</td></tr>'}
    </table>`;
  const syncExtra = () => {
    const f = $('invFeature').value;
    $('invDaysWrap').style.display = (f === 'vip' || f === 'svip') ? '' : 'none';
    $('invAmtWrap').style.display = f === 'balance' ? '' : 'none';
    $('invPtsWrap').style.display = f === 'points' ? '' : 'none';
    $('invGrowWrap').style.display = f === 'growth' ? '' : 'none';
    $('invExpAt').style.display = $('invExp').value === 'custom' ? '' : 'none';
  };
  $('invFeature').onchange = syncExtra;
  $('invExp').onchange = syncExtra;
  $('invCreate').onclick = async () => {
    try {
      const body = { code: $('invCode').value.trim(), feature: $('invFeature').value, maxUses: Number($('invUses').value || 1),
        days: Number($('invDays').value || 30), amountCents: Math.round(Number($('invAmt').value || 0) * 100),
        points: Number($('invPts').value || 0), growth: Number($('invGrow').value || 0) };
      const exp = $('invExp').value;
      if (exp === 'custom') { const t = $('invExpAt').value ? new Date($('invExpAt').value).getTime() : 0; if (!t) return aAlert('选一下到期时间'); body.expiresAt = t; }
      else if (exp !== '0') body.validDays = Number(exp);
      await afetch('/admin/api/invites', { method: 'POST', body });
      switchTab('invites');
    } catch (e) { aAlert(e.message); }
  };
}
async function disableInvite(id) {
  if (!await aConfirm('停用这个邀请码？已解锁的用户不受影响。')) return;
  await afetch('/admin/api/invites/' + id, { method: 'DELETE' });
  switchTab('invites');
}

/* ---------- 举报 ---------- */
/* ---------- 官方认证审核 ---------- */
async function tabVerify() {
  const apps = await afetch('/admin/api/verify-apps?status=pending');
  const owned = await afetch('/admin/api/verifications');
  /* (37·J1) 卡片式布局：旧版宽表在手机端横向截断只露半截；每条申请一张卡，字段全量纵排，零横滚零遮挡 */
  $('tabContent').innerHTML = `
    <h3>待审核申请</h3>
    <div class="vrf-list37">
    ${apps.map(a => `<div class="vrf-card37">
      <div class="vrf-row37"><b>${esc(a.username || '')}</b><span class="b-meta">用户 #${a.user_id}</span><span class="vrf-type37">${a.color === 'blue' ? '企业/机构' : '个人'}</span></div>
      <div class="vrf-row37"><span class="b-meta">头衔</span><span>${esc(a.label)}</span></div>
      <div class="vrf-row37"><span class="b-meta">理由</span><span style="flex:1; min-width:0; word-break:break-word;">${esc(a.reason || '—')}</span></div>
      <div class="vrf-row37"><span class="b-meta">申请时间</span><span>${new Date(a.created_at).toLocaleString('zh-CN')}</span></div>
      <div class="vrf-ops37"><button class="primary" onclick="reviewVerify(${a.id}, true)">通过</button><button class="danger" onclick="reviewVerify(${a.id}, false)">驳回</button></div>
    </div>`).join('') || '<div class="empty-tip">暂无待审核</div>'}</div>
    <h3 style="margin-top:18px;">已发放认证</h3>
    <div class="vrf-list37">
    ${owned.map(v => `<div class="vrf-card37">
      <div class="vrf-row37"><b>${esc(v.username || '')}</b><span class="b-meta">用户 #${v.user_id}</span></div>
      <div class="vrf-row37"><span class="b-meta">徽章</span><span>${esc(v.kind)}</span><span class="b-meta">头衔</span><span>${esc(v.label)}</span></div>
      <div class="vrf-row37"><span class="b-meta">发放时间</span><span>${new Date(v.created_at).toLocaleString('zh-CN')}</span></div>
      <div class="vrf-ops37"><button class="danger" onclick="revokeVerify(${v.id})">撤销</button></div>
    </div>`).join('') || '<div class="empty-tip">暂无</div>'}</div>`;
}
async function reviewVerify(id, approve) {
  await afetch('/admin/api/verify-apps/' + id + '/review', { method: 'POST', body: { approve } });
  switchTab('verify');
}
async function revokeVerify(id) {
  if (!await aConfirm('确定撤销这个认证？')) return;
  await afetch('/admin/api/verifications/' + id, { method: 'DELETE' });
  switchTab('verify');
}

/* ---------- 高级权限 ---------- */
async function tabPower() {
  const [hp, alts, flags, ops, mood] = await Promise.all([
    afetch('/admin/api/honeypot'), afetch('/admin/api/alt-accounts'), afetch('/admin/api/flags'), afetch('/admin/api/pending-ops'), afetch('/admin/api/stats/mood')]);
  $('tabContent').innerHTML = `
  <h3>高级权限中心</h3>
  <div class="cards">
    <div class="card"><div class="num">${mood.moodIndex}</div><div class="lbl">全站情绪指数（积极占比%）</div></div>
    <div class="card"><div class="num">${mood.positive}</div><div class="lbl">积极表情消息</div></div>
    <div class="card"><div class="num">${mood.negative}</div><div class="lbl">消极表情消息</div></div>
    <div class="card"><div class="num">${mood.honeypotHits}</div><div class="lbl">蜜罐命中总次数</div></div>
  </div>
  <h4>蜜罐词（消息照发，但悄悄记录谁在说，用户无感知）</h4>
  <div class="toolbar"><input id="hpWord" placeholder="加一个蜜罐词"><button class="primary" id="hpAdd">添加</button></div>
  <div class="b-meta" style="color:#475569;">现有：${hp.words.map(w => esc(w.word)).join('、') || '无'}</div>
  <table><tr><th>用户</th><th>命中词</th><th>消息片段</th><th>时间</th></tr>${hp.hits.map(h => `<tr><td>${esc(h.username || h.user_id)}</td><td>${esc(h.word)}</td><td class="content-cell">${esc(h.snippet)}</td><td>${new Date(h.created_at).toLocaleString('zh-CN')}</td></tr>`).join('') || '<tr><td colspan="4">暂无命中</td></tr>'}</table>
  <h4 style="margin-top:18px;">分身检测（同一 IP 登录过多个账号）</h4>
  <table><tr><th>IP</th><th>账号数</th><th>用户ID</th></tr>${alts.map(a => `<tr><td>${esc(a.ip)}</td><td>${a.accounts}</td><td>${esc(a.uids)}</td></tr>`).join('') || '<tr><td colspan="3">暂无多开</td></tr>'}</table>
  <h4 style="margin-top:18px;">灰度发布（新功能按比例放量，用户在「实验室」看自己是否命中）</h4>
  <div class="toolbar"><input id="fgKey" placeholder="key（如 new_ui）"><input id="fgName" placeholder="显示名"><input id="fgRoll" type="number" placeholder="放量%" style="width:90px;"><button class="primary" id="fgAdd">保存</button></div>
  <table><tr><th>Key</th><th>名称</th><th>放量</th><th>启用</th></tr>${flags.map(f => `<tr><td>${esc(f.fkey)}</td><td>${esc(f.name)}</td><td>${f.rollout}%</td><td>${f.enabled ? '是' : '否'}</td></tr>`).join('') || '<tr><td colspan="4">暂无</td></tr>'}</table>
  <h4 style="margin-top:18px;">双人复核待批（≥¥500 的余额调整，批准仅站长）</h4>
  <table><tr><th>ID</th><th>内容</th><th>提交人</th><th>操作</th></tr>${ops.map(o => `<tr><td>${o.id}</td><td class="content-cell">${esc(o.payload)}</td><td>管理员${o.requester}</td><td>${adminMe && adminMe.role === 'owner' ? `<button class="primary" onclick="handleOp(${o.id}, true)">批准</button> ` : '<span class="b-meta" style="color:#94a3b8;">仅站长可批准</span> '}<button class="danger" onclick="handleOp(${o.id}, false)">驳回</button></td></tr>`).join('') || '<tr><td colspan="4">暂无待批</td></tr>'}</table>
  <div class="toolbar" style="margin-top:16px;"><button id="expAnon">导出匿名化数据（分析用，不含隐私）</button></div>`;
  $('hpAdd').onclick = async () => { await afetch('/admin/api/honeypot', { method: 'POST', body: { word: $('hpWord').value } }); tabPower(); };
  $('fgAdd').onclick = async () => { await afetch('/admin/api/flags', { method: 'POST', body: { key: $('fgKey').value, name: $('fgName').value, rollout: Number($('fgRoll').value || 0) } }); tabPower(); };
  $('expAnon').onclick = async () => {
    const r = await afetch('/admin/api/export/anonymized');
    const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'xiaochat-anonymized.json'; a.click();
  };
}
async function grantLoanAdmin(uid) {
  const amt = await aPrompt('代放款金额（元）：'); if (!amt) return;
  const days = await aPrompt('期限（天）：', '30') || '30';
  const r = await afetch('/admin/api/users/' + uid + '/grant-loan', { method: 'POST', body: { amount_cents: Math.round(Number(amt) * 100), days: Number(days) } });
  aAlert(r && r.ok ? ' 已放款，贷款单 #' + r.loanId : (r && r.msg) || '失败');
}
async function walletIntegrity() {
  const r = await afetch('/admin/api/wallet/integrity');
  if (!r || !Array.isArray(r.bad)) return aAlert('校验失败');
  aAlert(r.bad.length === 0 ? ` 账本校验通过：${r.checked} 个钱包，哈希链完整，账本合计与余额全部一致` : ' 发现异常钱包：' + JSON.stringify(r.bad));
}
async function handleOp(id, approve) {
  const r = await afetch('/admin/api/pending-ops/' + id + '/handle', { method: 'POST', body: { approve } });
  if (r && r.msg) aAlert(r.msg);
  tabPower();
}
async function freezeWallet(uid) {
  const act = await aPick({ title: '钱包冻结管理', options: [
    { value: 'freeze', label: '🧊 冻结钱包', sub: '只能看不能动（站长账号不可冻结）' },
    { value: 'unfreeze', label: '🔓 解封钱包', sub: '清冻结标记+风险分+支付锁，立即生效不秒冻' },
    { value: 'unfreeze_all', label: '🔓 全部解封', sub: '连带贷款冻结，并把信誉分恢复到 350' }] });
  if (!act) return;
  try {
    const r = await afetch('/admin/api/users/' + uid + '/freeze-wallet', { method: 'POST', body: { frozen: act === 'freeze', all: act === 'unfreeze_all' } });
    if (act === 'freeze') return aAlert('已冻结（原因已明示给用户）');
    const rem = (r && r.remaining) || {};
    const warns = [];
    if (rem.loan_frozen) warns.push('贷款冻结仍在（需「全部解封」或解冻贷款账户）');
    if (rem.credit_frozen) warns.push('信誉分 ' + rem.credit_score + ' <350，支出仍冻结（需「全部解封」）');
    aAlert('✅ 已解封：钱包冻结标记、风险分、支付密码锁已全部清除，用户刷新钱包页立即恢复' + (warns.length ? '\n⚠️ 注意：' + warns.join('；') : ''));
  } catch (e) { aAlert(e.message || '操作失败'); }
}
async function timeMachine(uid) {
  const d = await aPrompt('输入日期（如 2026-11-01）查看该用户在那时的状态快照：'); if (!d) return;
  const at = new Date(d + 'T23:59:59').getTime();
  const r = await afetch('/admin/api/users/' + uid + '/time-machine?at=' + at);
  if (r && r.msgs !== undefined) aAlert(` ${d} 时的他：\n累计消息 ${r.msgs} 条 · 动态 ${r.moments} 条 · 好友 ${r.friends} 人 · 累计消费 ¥${(r.spent_cents / 100).toFixed(2)}`);
}

/* ---------- 用户中心 ---------- */
let ucCat = 'all', ucData = null;
async function tabUCenter() {
  const d = await afetch('/admin/api/user-categories');
  ucData = d;
  $('tabContent').innerHTML = `
    <h2 style="margin-bottom:16px;">用户中心</h2>
    <div class="filterbar"><input id="ucQ" placeholder="输入用户 ID / 账号 / 昵称 / 小聊号搜索" style="min-width:280px;"><button class="primary" id="ucSearch">搜索</button></div>
    <div class="toolbar">
      <button class="ghost" data-c="all">全部用户</button>
      <button class="ghost" data-c="quality">优质用户</button>
      <button class="ghost" data-c="risk">风险用户</button>
      <button class="ghost" data-c="good">好用户</button>
      <button class="ghost" data-c="top">使用量 Top</button>
    </div>
    <div class="b-meta">分类口径：优质 = 会员或高成长且零举报 · 风险 = 被举报过或封禁中 · 好用户 = 注册满 1 天、活跃且零举报 · 使用量按发送消息数排。点任意用户，详情从右侧抽屉滑出。</div>
    <div id="ucList" style="margin-top:12px;"></div>`;
  document.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { ucCat = b.dataset.c; renderUcList(ucData[ucCat] || []); });
  $('ucSearch').onclick = async () => {
    const q = $('ucQ').value.trim(); if (!q) return;
    const r = await afetch('/admin/api/user-search?q=' + encodeURIComponent(q));
    renderUcList(Array.isArray(r) ? r : []);
  };
  renderUcList(ucData.all || []);
}
function renderUcList(list) {
  $('ucList').innerHTML = '<table><tr><th class="n">ID</th><th>用户</th><th>等级</th><th class="n">成长</th><th class="n">消息数</th><th class="n">被举报</th><th>状态</th><th>操作</th></tr>' +
    (list.map(u => `<tr><td class="n">${u.id}</td><td><button class="tbtn" onclick="openUcDetail(${u.id})" style="font-weight:500;">${esc(u.username)}</button> <span style="color:var(--sub);">${esc(u.account)}</span></td><td>${u.vip_level_now >= 2 ? 'SVIP' : u.vip_level_now >= 1 ? 'VIP' : '普通'}</td><td class="n">${u.growth_value || 0}</td><td class="n">${u.msg_count}</td><td class="n">${u.reports_against}</td><td>${u.status === 'banned' ? '<span class="dot r"></span>已封禁' : '<span class="dot g"></span>正常'}</td>
      <td><button class="tbtn" onclick="openUcDetail(${u.id})">详情 / 设置</button> <button class="tbtn" onclick="loanConfigAdmin(${u.id})" style="font-weight:700;color:var(--blue)">修改信用额度</button></td></tr>`).join('') || '<tr><td colspan="8"><div class="empty-tip">暂无用户</div></td></tr>') + '</table>';
}
/* 用户详情：右侧抽屉滑出（基本资料 / 会员状态 / 聊天概览 / 好友 / 功能开关 / 操作） */
async function openUcDetail(uid) {
  openDrawer('用户中心');
  const body = $('drawerBody');
  body.innerHTML = '<div class="skel" style="height:120px; margin-bottom:12px;"></div><div class="skel" style="height:200px;"></div>';
  const d = await afetch('/admin/api/users/' + uid + '/center');
  const { user: u, friends, groups, wallet_cents, badges, catalog, stats } = d;
  const vipName = stats.vip_level_now >= 2 ? 'SVIP' : stats.vip_level_now >= 1 ? 'VIP' : '普通用户';
  const kv = (k, v) => `<div class="perm-row"><span style="color:var(--sub);">${k}</span><span style="text-align:right;">${v}</span></div>`;
  $('drawerTitle').textContent = u.username + ' · 用户中心';
  body.innerHTML = `
    <div style="display:flex; align-items:center; gap:12px; margin-bottom:4px;">
      <div class="avatar" style="width:44px; height:44px; font-size:16px; cursor:default;">${esc((u.username || '?').slice(0, 1))}</div>
      <div><div style="font-size:15px; font-weight:600;">${esc(u.username)}</div>
      <div class="b-meta">ID ${u.id} · ${esc(u.account)} · 小聊号 ${esc(u.custom_id || '未设置')}</div></div>
    </div>
    <div class="uc-sec">基本资料</div>
    ${kv('状态', (u.status === 'banned' ? '<span class="dot r"></span>已封禁' : '<span class="dot g"></span>正常'))}
    ${kv('注册时间', new Date(u.created_at).toLocaleString('zh-CN'))}
    ${kv('最近活跃', u.last_active_at ? new Date(u.last_active_at).toLocaleString('zh-CN') : '—')}
    ${kv('地区', esc(u.region || '未上报（用户未授权定位或尚未静默上报，刷新详情可再看）'))}
    ${kv('签名', esc(u.signature || '—'))}
    ${kv('认证', badges.map(b => esc(b.label)).join('、') || '无')}
    ${kv('信誉分', '<b>' + d.credit_score + '</b>')}
    <div style="border:2px solid var(--blue);border-radius:14px;padding:14px;margin:10px 0;background:var(--panel2)">
      <div style="font-size:16px;font-weight:800">信用额度（贷款额度）</div>
      <div style="font-size:24px;font-weight:800;margin:6px 0">${d.credit_limit_info && d.credit_limit_info.unlimited ? '无上限' : '¥' + (((d.credit_limit_info && d.credit_limit_info.limit_cents) || 0) / 100).toFixed(2)}</div>
      <div class="b-meta">来源：${{admin:'管理员按人设置',code:'邀请码额度',default:'全站默认'}[(d.credit_limit_info||{}).source] || '全站默认'} · 已用 ¥${((d.credit_used_cents||0)/100).toFixed(2)} · 信誉分 ${d.credit_score}</div>
    <div style="margin-top:14px;border:2px solid var(--blue,#007aff);border:1px solid var(--border,#e3e6ec);border-radius:14px;padding:14px">
      <label style="display:block;font-weight:700">信誉分定分（当前 ${d.credit_score} 分，无上限想加多少加多少）
        <input id="lcScore168" type="number" min="0" step="1" value="${d.credit_score}" style="display:block;width:100%;margin-top:6px;padding:12px;font-size:18px">
        <span class="b-meta">输入分数保存立即生效，贷款额度按信誉分联动（低于 400 分额度归零）；不改分数就保持原值。</span></label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${[300,500,850,1000,5000,10000].map(v => `<button type="button" class="ghost" data-lc-score="${v}">${v} 分</button>`).join('')}</div>
      <label style="display:block;margin-top:12px;font-weight:700">定分原因（写审计）
        <input id="lcScoreReason168" type="text" value="后台信用额度弹窗定分" maxlength="200" style="display:block;width:100%;margin-top:6px;padding:12px;font-size:16px"></label>
    </div>
      <button class="primary" style="width:100%;margin-top:10px;padding:12px;font-size:16px" onclick="loanConfigAdmin(${u.id})">修改信用额度 / 利率 / 期限</button>
    </div>
    <div style="border:2px solid #d97706;border-radius:14px;padding:14px;margin:10px 0;background:var(--panel2)">
      <div style="font-size:16px;font-weight:800">信誉分</div>
      <div style="font-size:24px;font-weight:800;margin:6px 0">${d.credit_score} 分</div>
      <div class="b-meta">低于 400 分贷款额度归零，低于 350 分支出冻结，低于 300 分限制发动态/建群。改分立即生效并写审计。</div>
      <button class="primary" style="width:100%;margin-top:10px;padding:12px;font-size:16px" onclick="creditScoreAdmin156(${u.id}, ${d.credit_score})">修改信誉分</button>
    </div>
    ${kv('贷款记录', (d.loans || []).map(l => '#' + l.id + ' ¥' + (l.principal_cents / 100).toFixed(2) + '（' + l.status + '）').join('、') || '无')}
    <div class="uc-sec">会员状态</div>
    ${kv('等级', vipName)}
    ${kv('到期', u.vip_until ? new Date(u.vip_until).toLocaleString('zh-CN') : '—')}
    ${kv('钱包余额', '¥' + (wallet_cents / 100).toFixed(2))}
    ${kv('成长值', String(u.growth_value || 0))}
    <div class="uc-sec">聊天概览</div>
    ${kv('消息总数', stats.msg_count + ' 条')}
    ${kv('被举报', stats.reports_against + ' 次')}
    ${kv('所在群', groups.map(g => esc(g.name)).join('、') || '无')}
    <div class="uc-sec">好友（${friends.length}）</div>
    <div class="b-meta" style="line-height:1.9;">${friends.map(f => esc(f.remark || f.username)).join('、') || '暂无好友'}</div>
    <div class="uc-sec">功能开关（关掉立即生效，连 SVIP 也拦）</div>
    ${catalog.map(c => `<div class="perm-row"><span>${esc(c.name)}${c.gated ? ` <span style="color:${c.unlocked ? '#1e9e4a' : 'var(--weak)'}; font-size:12px;">${c.unlocked ? '已解锁' : '未解锁'}</span>` : ''}</span><input type="checkbox" class="sw" ${c.blocked ? '' : 'checked'} data-xcarg1="${esc(c.key)}" onchange="ucToggleFeature(${u.id}, this.dataset.xcarg1, this.checked)"></div>`).join('')}
    <div class="uc-sec">会员权限</div>
    <div class="row" style="margin:0 0 6px;">
      <button class="primary" onclick="setVipDirect(${u.id})">设置会员有效期</button>
    </div>
    <div class="uc-sec">资金与钱包</div>
    <div class="row" style="margin:0 0 6px;">
      <button onclick="walletAdmin(${u.id})">改余额</button>
      <button onclick="accountLimitAdmin(${u.id}, ${u.admin_daily_limit_cents == null ? 'null' : u.admin_daily_limit_cents})">账户限制（${fmtLimitCents(u.admin_daily_limit_cents)}）</button>
      <button onclick="freezeWallet(${u.id})">冻结/解冻钱包</button>
      <button onclick="grantLoanAdmin(${u.id})">代放款</button>
      <button class="primary" onclick="loanConfigAdmin(${u.id})">修改信用额度</button>
      <button onclick="loanUnfreezeAdmin(${u.id})">解冻贷款账户</button>
      <button onclick="walletIntegrity()">账本校验</button>
    </div>
    <div class="uc-sec">认证与资料</div>
    <div class="row" style="margin:0 0 6px;">
      <button onclick="grantBadgeDirect(${u.id})">发认证徽章</button>
      <button onclick="profileEditAdmin(${u.id})">改资料（昵称/签名/地区）</button>
      <button onclick="customIdAdmin(${u.id})">改小聊号</button>
    </div>
    <div class="uc-sec">密码与安全</div>
    <div class="row" style="margin:0 0 6px;">
      <button onclick="resetPayPwAdmin(${u.id})">重置支付密码</button>
      <button onclick="resetLoginPwAdmin(${u.id})">重置登录密码</button>
      <button onclick="appLockAdmin(${u.id})">应用锁：${u.app_lock_enabled ? '开（点此强制关闭）' : '关'}</button>
      <button onclick="forceLogout(${u.id})">强下线</button>
    </div>
    <div class="uc-sec">数据查看</div>
    <div class="row" style="margin:0 0 6px;">
      <button onclick="ucViewMessages(${u.id})">看他的聊天消息</button>
      <button onclick="ucLocations26(${u.id})">位置记录</button>
      <button onclick="locPermAdmin(${u.id})">定位权限</button>
      <button onclick="stockUserAdmin(${u.id})">看他的股票盈亏</button>
      <button onclick="timeMachine(${u.id})">用户时光机</button>
    </div>
    <div class="uc-sec">直播与存储</div>
    <div class="row" style="margin:0 0 6px;">
      <button onclick="liveRatioAdmin(${u.id})">直播比例（抽成/提现）</button>
      <button onclick="storageQuotaAdmin(${u.id})">存储配额</button>
    </div>
    <div class="uc-sec">社交关系</div>
    <div class="row" style="margin:0 0 6px;">
      <button onclick="forceFollowAdmin(${u.id})">强制关注（安排他关注）</button>
      <button onclick="forceFollowListAdmin(${u.id})">后台安排的关注</button>
    </div>
    <div class="uc-sec">风控处罚</div>
    <div class="row" style="margin:0;">
      <button class="danger" onclick="banUser(${u.id})">封禁</button>
      <button onclick="unbanUser(${u.id})">解封</button>
    </div>
    <div id="ucMsgs" style="margin-top:12px;"></div>
    <div id="ucLocs26" style="margin-top:12px;"></div>`;
}
/* f26 位置查档：只显示用户在站内主动发送/共享/签到/SOS 的记录 */
async function ucLocations26(uid) {
  const box = $('ucLocs26'); if (!box) return;
  box.innerHTML = '<div class="b-meta" style="color:#475569;">加载位置记录中…</div>';
  const d = await afetch('/admin/api/users/' + uid + '/locations');
  const list = (d && d.list) || [];
  if (!list.length) {
    box.innerHTML = `<h4 style="margin:12px 0 6px;">位置记录</h4><div class="b-meta" style="color:#475569;">暂无记录（该用户从未在站内发送/共享过位置）</div>`;
    return;
  }
  box.innerHTML = `<h4 style="margin:12px 0 6px;">位置记录（${list.length} 条 · 仅含站内主动分享）</h4>
  <div style="max-height:320px; overflow:auto;">
  <table style="width:100%; border-collapse:collapse; font-size:12.5px;">
    <tr style="text-align:left; color:#94a3b8;"><th style="padding:4px;">时间</th><th>类型</th><th>地点</th><th>地址</th><th>经纬度</th><th>来源</th><th></th></tr>
    ${list.map(r => `<tr style="border-top:1px solid #e2e8f0;">
      <td style="padding:4px; white-space:nowrap;">${new Date(r.created_at).toLocaleString('zh-CN')}</td>
      <td>${esc(r.kind_name)}</td><td>${esc(r.poi_name || '—')}</td><td>${esc(r.address || '—')}</td>
      <td style="white-space:nowrap;">${r.lat != null && r.lng != null ? r.lat + ', ' + r.lng : '精确坐标已隐藏（需安全权限）'}</td><td>${esc(r.source || '—')}</td>
      <td>${r.map_url ? `<a href="${esc(r.map_url)}" target="_blank" rel="noopener" style="color:#7dd3fc;">地图</a>` : '<span class="b-meta">—</span>'}</td></tr>`).join('')}
  </table></div>`;
}
async function ucToggleFeature(uid, feature, allowed) {
  await afetch('/admin/api/users/' + uid + '/feature-block', { method: 'POST', body: { feature, blocked: !allowed } });
}
async function ucViewMessages(uid) {
  const d = await afetch('/admin/api/users/' + uid + '/messages-recent');
  const { priv, grp } = d;
  const fmt = m => `<div class="b-meta" style="color:#475569;">[${new Date(m.created_at).toLocaleString('zh-CN')}] ${m.type === 'text' ? esc(m.content) : '[' + m.type + ']'}</div>`;
  $('ucMsgs').innerHTML = `<h4>最近私聊（对方：标注）</h4>${priv.slice(0, 30).map(m => fmt(m) + `<div class="b-meta" style="color:#64748b;">↳ 与 ${esc(m.peer_name || '?')} 的会话</div>`).join('') || '暂无'}<h4 style="margin-top:10px;">最近群聊发言</h4>${grp.slice(0, 20).map(m => fmt(m) + `<div class="b-meta" style="color:#64748b;">↳ 群：${esc(m.group_name || '')}</div>`).join('') || '暂无'}`;
}

/* ---------- 反馈处理 ---------- */
const FB_STATUS_LABEL = { submitted: '已提交', processing: '处理中', replied: '已回复', resolved: '已解决', open: '已提交', closed: '已解决' };
const FB_CAT_LABEL = { bug: 'Bug', suggestion: '建议', other: '其他' };
const FB_FILTER = { category: '', status: '', user_id: '' };
const FB_ST_COLOR = { submitted: '#8b91a1', processing: '#0071e3', replied: '#177245', resolved: '#0e7490' };
function fbPill(status) { const s = FB_STATUS_LABEL[status] ? status : 'submitted'; return `<span style="background:${FB_ST_COLOR[s]}1f; color:${FB_ST_COLOR[s]}; font-size:11px; font-weight:700; border-radius:99px; padding:2px 9px;">${FB_STATUS_LABEL[s]}</span>`; }
function fbCatPill(cat) { return `<span style="background:#eef0f4; color:#475569; font-size:11px; font-weight:700; border-radius:99px; padding:2px 9px;">${FB_CAT_LABEL[cat] || '其他'}</span>`; }
async function tabFeedbacks() {
  const qs = new URLSearchParams();
  if (FB_FILTER.category) qs.set('category', FB_FILTER.category);
  if (FB_FILTER.status) qs.set('status', FB_FILTER.status);
  if (FB_FILTER.user_id) qs.set('user_id', FB_FILTER.user_id);
  const d = await afetch('/admin/api/feedbacks' + (qs.toString() ? '?' + qs.toString() : ''));
  const rows = Array.isArray(d) ? d : [];
  $('tabContent').innerHTML = `<h3>意见反馈中心（用户在反馈中心实时看到状态与回复）</h3>
    <div class="card" style="text-align:left; margin-bottom:12px; display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
      <select id="fbFCat" onchange="FB_FILTER.category=this.value; tabFeedbacks();">
        <option value="">全部类型</option>${Object.entries(FB_CAT_LABEL).map(([k, v]) => `<option value="${k}" ${FB_FILTER.category === k ? 'selected' : ''}>${v}</option>`).join('')}
      </select>
      <select id="fbFStatus" onchange="FB_FILTER.status=this.value; tabFeedbacks();">
        <option value="">全部状态</option>${['submitted', 'processing', 'replied', 'resolved'].map(s => `<option value="${s}" ${FB_FILTER.status === s ? 'selected' : ''}>${FB_STATUS_LABEL[s]}</option>`).join('')}
      </select>
      <input id="fbFUid" type="number" placeholder="按用户 ID 搜索" value="${esc(FB_FILTER.user_id)}" style="width:150px;">
      <button class="primary" onclick="FB_FILTER.user_id=($('fbFUid')||{}).value||''; tabFeedbacks();">搜索</button>
      <button class="ghost" onclick="FB_FILTER.category=''; FB_FILTER.status=''; FB_FILTER.user_id=''; tabFeedbacks();">重置</button>
      <span style="color:#64748b; font-size:12.5px;">共 ${rows.length} 条 · SVIP 优先在前</span>
    </div>
    <div id="fbDetailWrap"></div>
    ${rows.map(f => { let media = []; try { media = JSON.parse(f.media || '[]'); } catch {} return `
    <div class="card" style="text-align:left; margin-bottom:10px;${f.is_svip ? ' border:1.5px solid #d4af37; box-shadow:0 2px 10px rgba(212,175,55,.18);' : ''}">
      <div style="display:flex; gap:7px; align-items:center; flex-wrap:wrap;">${fbCatPill(f.category)} ${fbPill(f.status)}
        <b>${esc(f.username || '#' + f.user_id)}</b><span style="color:#64748b; font-size:12.5px;">ID ${f.user_id}</span>
        ${f.is_svip ? '<span style="background:linear-gradient(135deg,#f7e08b,#d4af37); color:#5c4300; font-size:11px; font-weight:800; border-radius:5px; padding:1.5px 7px; letter-spacing:.4px;">SVIP 优先</span>' : (f.vip_level || 0) >= 1 ? '<span style="color:#0071e3; font-size:12px; font-weight:700;">VIP</span>' : ''}
        <span style="color:#64748b; font-size:12.5px;">${new Date(f.created_at).toLocaleString('zh-CN')}</span>
        ${media.length ? `<span style="color:#64748b; font-size:12.5px;">含素材 ${media.map(m => m.type === 'video' ? '🎬' : '🖼').join(' ')}</span>` : ''}
      </div>
      ${f.title ? `<div style="margin-top:6px; font-weight:700;">${esc(f.title)}</div>` : ''}
      <div style="margin:5px 0; color:#334155;">${esc(String(f.content || '').slice(0, 140))}${String(f.content || '').length > 140 ? '…' : ''}</div>
      <div style="display:flex; gap:6px; margin-top:6px;">
        <button class="primary" onclick="viewFeedback(${f.id})">查看详情</button>
        <button class="ghost" onclick="closeFeedback(${f.id})">标记已解决</button>
      </div>
    </div>`; }).join('') || '<div class="empty-tip">暂无反馈</div>'}`;
}
async function viewFeedback(id) {
  const f = await afetch('/admin/api/feedbacks/' + id);
  if (!f || !f.id) return;
  let media = []; try { media = JSON.parse(f.media || '[]'); } catch {}
  const wrap = $('fbDetailWrap'); if (!wrap) return;
  wrap.innerHTML = `<div class="card" style="text-align:left; margin-bottom:12px; border:1.5px solid #0071e3;">
    <div style="display:flex; gap:7px; align-items:center; flex-wrap:wrap;">${fbCatPill(f.category)} ${fbPill(f.status)}
      <b>${esc(f.username || '#' + f.user_id)}</b><span style="color:#64748b; font-size:12.5px;">用户 ID ${f.user_id} · 反馈 #${f.id} · ${new Date(f.created_at).toLocaleString('zh-CN')}</span>
      <span style="flex:1;"></span><button class="ghost" onclick="$('fbDetailWrap').innerHTML=''">收起 ✕</button></div>
    ${f.title ? `<div style="margin-top:8px; font-weight:700; font-size:15.5px;">${esc(f.title)}</div>` : ''}
    <div style="margin:7px 0; white-space:pre-wrap; line-height:1.7;">${esc(f.content)}</div>
    ${media.map(m => m.type === 'video' ? `<video src="${esc(m.url)}" controls style="max-width:300px; border-radius:10px;"></video>` : `<a href="${esc(m.url)}" target="_blank"><img src="${esc(m.url)}" style="max-width:150px; border-radius:10px;"></a>`).join(' ')}
    <div style="margin-top:12px; border-top:1px dashed #e2e8f0; padding-top:10px;">
      <b>沟通历史</b>
      ${(f.replies || []).map(r => `<div style="margin-top:8px; padding:8px 11px; border-radius:10px; ${r.author === 'official' ? 'background:rgba(23,114,69,.07); border:1px solid rgba(23,114,69,.22);' : 'background:#f4f6fb; border:1px solid #e2e8f0;'}">
        <b>${r.author === 'official' ? '官方回复' : '用户追问'}</b> <span style="color:#64748b; font-size:12px;">${new Date(r.created_at).toLocaleString('zh-CN')}</span>
        <div style="white-space:pre-wrap; margin-top:3px;">${esc(r.content)}</div></div>`).join('') || '<div style="color:#64748b; margin-top:6px;">暂无回复记录</div>'}
      ${f.reply && !(f.replies || []).length ? `<div style="margin-top:8px; padding:8px 11px; border-radius:10px; background:rgba(23,114,69,.07);"><b>官方回复</b><div>${esc(f.reply)}</div></div>` : ''}
    </div>
    <div style="display:flex; gap:6px; margin-top:12px; flex-wrap:wrap; align-items:center;">
      <textarea id="fbReply_${f.id}" rows="2" placeholder="写回复（用户可见）" style="flex:1; min-width:220px;" oninput="fbReplyBtnState(${f.id})"></textarea>
      <select id="fbStatus_${f.id}">
        ${['submitted', 'processing', 'replied', 'resolved'].map(s => `<option value="${s}" ${f.status === s ? 'selected' : ''}>${FB_STATUS_LABEL[s]}</option>`).join('')}
      </select>
    </div>
    <div style="display:flex; gap:6px; margin-top:8px;">
      <button class="ghost" onclick="saveFeedbackStatus(${f.id})">保存状态</button>
      <button class="primary" id="fbSendBtn_${f.id}" disabled style="opacity:.45;" onclick="replyFeedback(${f.id})">发送回复</button>
    </div>
  </div>`;
  wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function fbReplyBtnState(id) {
  const ta = $('fbReply_' + id), btn = $('fbSendBtn_' + id);
  if (!ta || !btn) return;
  const empty = !ta.value.trim();
  btn.disabled = empty; btn.style.opacity = empty ? '.45' : '1';
}
async function replyFeedback(id) {
  const reply = (($('fbReply_' + id) || {}).value || '').trim();
  if (!reply) return aAlert('先写回复内容');
  const status = ($('fbStatus_' + id) || {}).value || 'replied';
  await afetch('/admin/api/feedbacks/' + id + '/reply', { method: 'POST', body: { reply, status } });
  aAlert('回复已发送，用户在反馈中心可见并会收到站内通知');
  tabFeedbacks().then(() => viewFeedback(id));
}
async function saveFeedbackStatus(id) {
  const status = ($('fbStatus_' + id) || {}).value || 'processing';
  await afetch('/admin/api/feedbacks/' + id + '/reply', { method: 'POST', body: { status } });
  aAlert('状态已保存，用户会收到站内通知');
  tabFeedbacks().then(() => viewFeedback(id));
}
async function closeFeedback(id) { await afetch('/admin/api/feedbacks/' + id + '/close', { method: 'POST', body: {} }); aAlert('已标记为已解决，用户会收到站内通知'); tabFeedbacks(); }

async function tabReports() {
  const list = await afetch('/admin/api/reports');
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">待处理举报</h2>
    <table><tr><th>举报人</th><th>类型</th><th>目标ID</th><th>原因</th><th>时间</th><th>操作</th></tr>
    ${list.map(r => `<tr><td>${esc(r.reporter_name)}</td><td>${r.target_type}</td><td>${r.target_id}</td>
      <td class="content-cell">${esc(r.reason || '')}</td><td>${new Date(r.created_at).toLocaleString('zh-CN')}</td>
      <td><button onclick="resolveReport(${r.id})">标记已处理</button></td></tr>`).join('') || '<tr><td colspan="6">暂无待处理举报</td></tr>'}
    </table>`;
}
async function resolveReport(id) {
  await afetch('/admin/api/reports/' + id + '/resolve', { method: 'POST', body: {} });
  switchTab('reports');
}

/* ---------- 公告 ---------- */
function tabAnnounce() {
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">发布全站公告</h2>
    <p style="color:#94a3b8; font-size:13px; margin-bottom:10px;">发布后所有用户打开小聊都会在顶部看到横幅，点 ✕ 可关掉（下次新公告会再出现）。</p>
    <input id="annText" placeholder="公告内容，如：今晚 23 点维护 10 分钟" style="width:min(100%,560px);">
    <div class="toolbar" style="margin-top:10px;"><input id="annImg" placeholder="配图 URL（可选，置顶公告会展示大图）" style="min-width:300px;"><label style="display:flex; align-items:center; gap:6px;"><input type="checkbox" id="annPin" class="sw">置顶玻璃弹窗（用户可点 ✕ 关闭）</label></div>
    <div class="toolbar" style="margin-top:10px;"><span style="color:#94a3b8;">生效时间（可空）</span><input type="datetime-local" id="annStart"><span style="color:#94a3b8;">结束时间（可空）</span><input type="datetime-local" id="annEnd"></div>
    <button class="primary" id="annGo">发布公告</button>
    <div class="msg" id="annMsg"></div>
    <h3 style="margin:22px 0 8px;">已发布公告</h3><div id="annList">加载中…</div>
    <h3 style="margin:22px 0 8px;">实时广播（在线用户立刻弹窗）</h3>
    <input id="bcText" placeholder="广播内容，如：服务器 5 分钟后重启，请保存聊天" style="width:min(100%,560px);">
    <button class="primary" id="bcGo" style="margin-left:8px;">发送广播</button>
    <div class="msg" id="bcMsg"></div>`;
  $('annGo').onclick = async () => {
    try {
      await afetch('/admin/api/announcements', { method: 'POST', body: { content: $('annText').value.trim(), image: $('annImg').value.trim(), pinned_top: $('annPin').checked, starts_at: $('annStart').value || undefined, ends_at: $('annEnd').value || undefined } });
      $('annMsg').textContent = '已发布 ';
      $('annText').value = '';
      loadAnnList();
    } catch (e) { $('annMsg').textContent = e.message; }
  };
  async function loadAnnList() {
    const rows = await afetch('/admin/api/announcements').catch(() => []);
    const list = Array.isArray(rows) ? rows : (rows.data || []);
    $('annList').innerHTML = '<table><tr><th>内容</th><th>置顶</th><th>配图</th><th>时间</th><th>操作</th></tr>' +
      (list.map(a => `<tr><td>${esc(a.content)}</td><td>${a.pinned_top ? '是' : '否'}</td><td>${a.image ? '有' : '无'}</td><td>${new Date(a.created_at).toLocaleString('zh-CN')}</td><td><button class="danger" onclick="delAnnouncement(${a.id})">删除</button></td></tr>`).join('') || '<tr><td colspan="5">暂无公告</td></tr>') + '</table>';
  }
  loadAnnList();
  $('bcGo').onclick = async () => {
    try {
      const d = await afetch('/admin/api/broadcast', { method: 'POST', body: { text: $('bcText').value.trim() } });
      $('bcMsg').textContent = `已广播给 ${d.online} 位在线用户 （同时存为公告横幅）`;
      $('bcText').value = '';
    } catch (e) { $('bcMsg').textContent = e.message; }
  };
}

/* ---------- VIP / SVIP 开通 + 指定解锁（用户管理行内按钮调用） ---------- */
async function forceLogout(uid) {
  if (!await aConfirm('强制该用户下线？其所有设备需重新登录')) return;
  await afetch('/admin/api/users/' + uid + '/force-logout', { method: 'POST', body: {} });
  aAlert('已强制下线');
}
async function grantBadgeDirect(uid) {
  const kind = await aPick({ title: '徽章类型', def: 'personal', options: [
    { value: 'personal', label: '🟡 金色个人认证' }, { value: 'official', label: '🔵 蓝色机构认证' }] });
  if (!kind) return;
  const label = await aPrompt('认证头衔', '官方认证');
  if (!label) return;
  try { await afetch('/admin/api/users/' + uid + '/grant-badge', { method: 'POST', body: { kind, label } }); aAlert('徽章已发放'); }
  catch (e) { aAlert(e.message); }
}
async function delAnnouncement(id) {
  if (!await aConfirm('删除这条公告？')) return;
  await afetch('/admin/api/announcements/' + id, { method: 'DELETE' });
  switchTab('announce');
}
/* (23) 设置会员有效期：VIP/SVIP 独立开关+天数，两行互不干扰；关=清到期，开=now+天数。
   后端契约 POST /users/:id/vip-set {vip:{on,days}, svip:{on,days}}。废除旧的 0/1/2 数字 prompt。 */
function setVipDirect(uid) {
  return new Promise(resolve => {
    const cur22 = (window._usersById22 || {})[uid] || {};
    const curOn = cur22.vip_until && cur22.vip_until > Date.now();
    const curDays = curOn ? Math.max(1, Math.ceil((cur22.vip_until - Date.now()) / 86400000)) : 30;
    const mask = document.createElement('div');
    mask.className = 'adlg-mask';
    mask.innerHTML = `<div class="adlg-card" role="dialog" aria-modal="true" style="border-radius:20px;">
      <div class="adlg-title">设置会员有效期</div>
      <div style="display:flex;flex-direction:column;gap:14px;margin-top:6px;">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="width:52px;font-weight:600;">VIP</span>
          <input type="checkbox" class="sw" id="vipOn" ${curOn && (cur22.vip_level || 0) === 1 ? 'checked' : ''}>
          <input type="number" id="vipDays" min="1" step="1" value="${curDays}" style="flex:1;min-width:0;" placeholder="天数" ${curOn && (cur22.vip_level || 0) === 1 ? '' : 'disabled'}>
          <span style="color:var(--sub);">天</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="width:52px;font-weight:600;">SVIP</span>
          <input type="checkbox" class="sw" id="svipOn" ${curOn && (cur22.vip_level || 0) >= 2 ? 'checked' : ''}>
          <input type="number" id="svipDays" min="1" step="1" value="${curDays}" style="flex:1;min-width:0;" placeholder="天数" ${curOn && (cur22.vip_level || 0) >= 2 ? '' : 'disabled'}>
          <span style="color:var(--sub);">天</span>
        </div>
      </div>
      <div style="font-size:12px;color:var(--sub);line-height:1.6;margin-top:12px;">开启的行从现在起按天数生效；关闭的行不参与。两档共用一个到期时间：只开一档按该档天数，两个都开时等级取 SVIP、到期按 SVIP 天数；两个都关 = 取消会员并清空到期。</div>
      <div class="adlg-err" id="vipErr" style="color:#e5484d;font-size:12.5px;min-height:16px;margin-top:6px;"></div>
      <div class="adlg-btns"><button class="adlg-btn" data-x="0">取消</button><button class="adlg-btn primary" data-x="1">保存</button></div>
    </div>`;
    document.body.appendChild(mask);
    requestAnimationFrame(() => mask.classList.add('on'));
    const q = sel => mask.querySelector(sel);
    const sync = () => { q('#vipDays').disabled = !q('#vipOn').checked; q('#svipDays').disabled = !q('#svipOn').checked; };
    q('#vipOn').addEventListener('change', sync); q('#svipOn').addEventListener('change', sync);
    const finish = v => { mask.classList.remove('on'); setTimeout(() => mask.remove(), 150); resolve(v); };
    mask.addEventListener('mousedown', e => { if (e.target === mask) finish(false); });
    mask.querySelectorAll('.adlg-btn').forEach(b => b.onclick = async () => {
      if (b.dataset.x === '0') return finish(false);
      const vip = { on: q('#vipOn').checked, days: Number(q('#vipDays').value) };
      const svip = { on: q('#svipOn').checked, days: Number(q('#svipDays').value) };
      const err = q('#vipErr');
      if (vip.on && (!Number.isInteger(vip.days) || vip.days < 1)) { err.textContent = 'VIP 已开启，天数必须是 ≥1 的整数'; return; }
      if (svip.on && (!Number.isInteger(svip.days) || svip.days < 1)) { err.textContent = 'SVIP 已开启，天数必须是 ≥1 的整数'; return; }
      try {
        await afetch('/admin/api/users/' + uid + '/vip-set', { method: 'POST', body: { vip, svip } });
        finish(true);
        toast('会员设置已保存');
        openUcDetail(uid);
      } catch (e) { err.textContent = e.message || '保存失败'; }
    });
  });
}
/* (23) 模块1：管理员给单个用户设自定义每日支出限额（设了才生效；空/0=不限；只拦负数与非数字） */
async function accountLimitAdmin(uid, curCents) {
  const cur = (curCents > 0 && curCents < 1e14) ? (curCents / 100) : '';
  const v = await aPrompt('设置该用户的每日支出限额（元，最高 ¥500 亿/天）。留空或填 0 = 不限制；只对今后支出生效，信誉冻结规则不变。当前：' + (curCents > 0 ? fmtLimitCents(curCents) : '不限制'), cur);
  if (v === null) return;
  const t = String(v).trim();
  let cents = null;
  if (t !== '' && t !== '0') {
    const yuan = Number(t);
    if (!Number.isFinite(yuan) || yuan < 0) { aAlert('金额不合法：不能为负数或非数字'); return; }
    cents = Math.round(yuan * 100);
  }
  try {
    await afetch('/admin/api/users/' + uid + '/account-limit', { method: 'POST', body: { daily_limit_cents: cents } });
    toast(cents ? '已设置每日限额 ' + fmtLimitCents(cents) : '已取消该用户的每日限额');
    openUcDetail(uid);
  } catch (e) { aAlert(e.message); }
}
/* (25) 定位权限定制：资格三档（未开通/可使用/禁用）+ 跟随默认。
   注意口径：这里设的只是「功能资格」，不是采集开关——设为可使用后，用户仍需自己在设置里
   打开安全定位并授权浏览器定位，才会产生安全定位记录。 */
async function locPermAdmin(uid) {
  let cur = null;
  try { const d = await afetch('/admin/api/loc25/users/search?q=' + uid); cur = (d.list || []).find(x => x.id === uid) || null; } catch (e) { aAlert(e.message); return; }
  if (!cur) { aAlert('用户不存在'); return; }
  const mask = document.createElement('div');
  mask.className = 'adlg-mask';
  const opt = (v, label, desc) => `<label style="display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid var(--line,#e8e8ed);border-radius:12px;cursor:pointer;">
    <input type="radio" name="locPerm25" value="${v}" style="margin-top:3px;" ${(String(cur.perm_explicit ? cur.perm : 'null') === String(v)) ? 'checked' : ''}>
    <span><b>${label}</b><div style="font-size:12px;color:var(--sub);line-height:1.6;">${desc}</div></span></label>`;
  mask.innerHTML = `<div class="adlg-card" role="dialog" aria-modal="true" style="border-radius:20px;">
    <div class="adlg-title">定位权限 · ${esc(cur.username)}（ID ${cur.id}）</div>
    <div style="font-size:12.5px;color:var(--sub);line-height:1.7;margin:6px 0 12px;">当前生效：<b>${esc(cur.perm_label)}</b>${cur.perm_explicit ? '（单独设置）' : '（跟随全局默认）'} · 用户安全定位开关：${cur.sec_on ? '已开启' : '未开启'} · 已有记录 ${cur.record_count} 条<br>资格只是「能不能用定位功能」：设为可使用后，用户仍需自己在设置里打开安全定位并授权浏览器定位，才会产生记录；管理员无法替用户开启采集。</div>
    <div style="display:flex;flex-direction:column;gap:8px;">
      ${opt('null', '跟随全局默认', '不单独设置，按定位管控页的「新用户默认资格」生效')}
      ${opt('0', '未开通', '用户看不到安全定位开关，聊天发位置入口置灰不可用')}
      ${opt('1', '可使用', '用户可自行开关安全定位、可用聊天发位置')}
      ${opt('2', '禁用', '资格撤销：定位功能停用；若用户正开着安全定位，立即停止记录')}
    </div>
    <div class="adlg-err" id="locPermErr" style="color:#e5484d;font-size:12.5px;min-height:16px;margin-top:6px;"></div>
    <div class="adlg-btns"><button class="adlg-btn" data-x="0">取消</button><button class="adlg-btn primary" data-x="1">保存</button></div>
  </div>`;
  document.body.appendChild(mask);
  requestAnimationFrame(() => mask.classList.add('on'));
  const close = () => { mask.classList.remove('on'); setTimeout(() => mask.remove(), 180); };
  mask.querySelector('[data-x="0"]').onclick = close;
  mask.onclick = e => { if (e.target === mask) close(); };
  mask.querySelector('[data-x="1"]').onclick = async () => {
    const sel = mask.querySelector('input[name="locPerm25"]:checked');
    if (!sel) return;
    const v = sel.value === 'null' ? null : Number(sel.value);
    try {
      await afetch('/admin/api/loc25/users/' + uid + '/perm', { method: 'POST', body: { perm: v } });
      toast('定位权限已更新'); close(); openUcDetail(uid);
    } catch (e) { mask.querySelector('#locPermErr').textContent = e.message || '保存失败'; }
  };
}

/* ================= (25) 定位管控页 ================= */
const loc25Page = { recPage: 1 };
async function tabLocAdm() {
  const d = await afetch('/admin/api/loc25/policy');
  const p = d.policy || {}, s = d.stats || {};
  $('tabContent').innerHTML = `<h3>定位管控</h3>
    <div class="b-meta" style="margin-bottom:10px;">红线：这里管的是「功能资格」与合法来源记录（用户主动分享 / 用户开启安全定位后的安全时刻记录）。管理员开通资格 ≠ 开始采集；用户没自己打开开关、没授权浏览器定位，就不会有安全定位记录。</div>
    <div class="cards">
      <div class="card"><div class="b-meta">定位记录总量</div><div style="font-size:15px;font-weight:600;">${s.total || 0} 条</div></div>
      <div class="card"><div class="b-meta">今日新增</div><div style="font-size:15px;font-weight:600;">${s.today || 0} 条</div></div>
      <div class="card"><div class="b-meta">有记录的用户</div><div style="font-size:15px;font-weight:600;">${s.users || 0} 人</div></div>
    </div>
    <div class="uc-sec">全局策略</div>
    <div class="perm-row"><span>全局定位总开关<div class="b-meta">关则全站定位功能停用（聊天发位置与安全定位都停）</div></span><input type="checkbox" class="sw" id="lcGlobal" ${p.global_on ? 'checked' : ''}></div>
    <div class="perm-row"><span>新用户默认资格<div class="b-meta">只影响没有被单独设置过的用户；默认「未开通」更稳妥</div></span>
      <select id="lcDefPerm"><option value="0" ${p.default_perm === 0 ? 'selected' : ''}>未开通</option><option value="1" ${p.default_perm === 1 ? 'selected' : ''}>可使用</option></select></div>
    <div class="perm-row"><span>记录保留天数<div class="b-meta">到期自动清理（清理动作写审计）</div></span><span><input id="lcDays" type="number" min="1" max="3650" value="${p.retention_days || 90}" style="width:80px;"> 天</span></div>
    <div class="perm-row"><span>风控联动<div class="b-meta">安全定位城市跳变时产生告警并给用户发邮件提醒（只告警不拦截）</div></span><input type="checkbox" class="sw" id="lcRisk" ${p.risk_link ? 'checked' : ''}></div>
    <div class="toolbar"><button class="primary" onclick="locPolicySave25()">保存策略</button></div>
    <div class="uc-sec">按用户定制资格（搜索用户）</div>
    <div class="toolbar"><input id="lcUserKw" placeholder="输入用户 ID / 昵称 / 账号" style="flex:1;min-width:200px;"><button class="primary" onclick="locUserSearch25()">搜索</button></div>
    <div id="lcUsers"></div>
    <div class="uc-sec">定位记录（仅合法来源）</div>
    <div class="toolbar">
      <input id="lcKw" placeholder="昵称/账号关键词" style="min-width:140px;">
      <input id="lcUid" placeholder="用户ID" type="number" style="width:90px;">
      <input id="lcCity" placeholder="城市" style="width:100px;">
      <select id="lcSource"><option value="">全部来源</option><option value="chat_share">聊天分享</option><option value="security_login">登录安全定位</option><option value="security_pay">大额支付安全定位</option></select>
      <input id="lcFrom" type="date"><input id="lcTo" type="date">
      <button class="primary" onclick="loc25Page.recPage=1;locRecords25()">筛选</button>
      <button onclick="locExport25()">导出 CSV</button>
    </div>
    <div id="lcRecords"></div>`;
  locUserSearch25();
  locRecords25();
}
async function locPolicySave25() {
  try {
    await afetch('/admin/api/loc25/policy', { method: 'PUT', body: { global_on: $('lcGlobal').checked, default_perm: Number($('lcDefPerm').value), retention_days: Number($('lcDays').value) || 90, risk_link: $('lcRisk').checked } });
    toast('定位策略已保存'); switchTab('locadm');
  } catch (e) { aAlert(e.message); }
}
async function locUserSearch25() {
  const box = $('lcUsers'); if (!box) return;
  const kw = ($('lcUserKw') || {}).value || '';
  const d = await afetch('/admin/api/loc25/users/search?q=' + encodeURIComponent(kw.trim()));
  const list = d.list || [];
  box.innerHTML = `<table><tr><th>用户</th><th>状态</th><th>生效资格</th><th>安全定位</th><th>记录数</th><th>最近记录</th><th></th></tr>${list.map(u => `<tr>
    <td>${esc(u.username)}<div class="b-meta">ID ${u.id} · ${esc(u.account)}</div></td>
    <td>${u.status === 'banned' ? '已封禁' : '正常'}</td>
    <td>${esc(u.perm_label)}${u.perm_explicit ? '' : '（默认）'}</td>
    <td>${u.sec_on ? '已开启' : '未开启'}</td><td>${u.record_count}</td>
    <td>${u.last_at ? new Date(u.last_at).toLocaleString('zh-CN') + (u.last_city ? ' · ' + esc(u.last_city) : '') : '—'}</td>
    <td style="white-space:nowrap;"><button onclick="locPermAdmin(${u.id})">设定资格</button> <button onclick="locUserRecords25(${u.id})">看记录</button></td></tr>`).join('') || '<tr><td colspan="7">暂无用户</td></tr>'}</table>`;
}
function locFilterQS25() {
  const qs = new URLSearchParams();
  const kw = ($('lcKw') || {}).value, uid = ($('lcUid') || {}).value, city = ($('lcCity') || {}).value, src = ($('lcSource') || {}).value;
  const f = ($('lcFrom') || {}).value, t = ($('lcTo') || {}).value;
  if (kw) qs.set('kw', kw.trim());
  if (uid) qs.set('uid', uid);
  if (city) qs.set('city', city.trim());
  if (src) qs.set('source', src);
  if (f) qs.set('from', String(new Date(f + 'T00:00:00').getTime()));
  if (t) qs.set('to', String(new Date(t + 'T23:59:59').getTime()));
  return qs;
}
async function locRecords25() {
  const box = $('lcRecords'); if (!box) return;
  const qs = locFilterQS25(); qs.set('page', String(loc25Page.recPage));
  const d = await afetch('/admin/api/loc25/records?' + qs.toString());
  const pages = Math.max(1, Math.ceil((d.total || 0) / (d.size || 20)));
  box.innerHTML = `<table><tr><th>时间</th><th>用户</th><th>来源</th><th>城市</th><th>地址</th><th>经纬度</th><th>IP</th></tr>${(d.list || []).map(r => `<tr>
    <td style="white-space:nowrap;">${new Date(r.created_at).toLocaleString('zh-CN')}</td>
    <td>${esc(r.username)}<div class="b-meta">ID ${r.uid}</div></td>
    <td>${esc(r.source_label)}</td><td>${esc(r.city || '—')}</td><td>${esc(r.address || '—')}</td>
    <td style="white-space:nowrap;">${r.lat != null && r.lng != null ? r.lat + ', ' + r.lng : '精确坐标已隐藏（需安全权限）'}</td><td>${esc(r.ip || '—')}</td></tr>`).join('') || '<tr><td colspan="7">暂无记录</td></tr>'}</table>
    <div class="pager"><button ${loc25Page.recPage <= 1 ? 'disabled' : ''} onclick="loc25Page.recPage--;locRecords25()">上一页</button><span class="b-meta">第 ${loc25Page.recPage} / ${pages} 页 · 共 ${d.total || 0} 条</span><button ${loc25Page.recPage >= pages ? 'disabled' : ''} onclick="loc25Page.recPage++;locRecords25()">下一页</button></div>`;
}
async function locUserRecords25(uid) {
  const d = await afetch('/admin/api/loc25/users/' + uid + '/records');
  const box = $('lcRecords'); if (!box) return;
  box.innerHTML = `<div class="toolbar"><button onclick="locRecords25()">← 返回全部记录</button><span class="b-meta">${esc(d.user.username)}（ID ${d.user.id}）的历史定位 · 资格 ${esc(d.state.perm_label)} · 安全定位 ${d.state.sec_on ? '开' : '关'}</span></div>
    <table><tr><th>时间</th><th>来源</th><th>城市</th><th>地址</th><th>经纬度</th><th>IP</th></tr>${(d.list || []).map(r => `<tr>
    <td style="white-space:nowrap;">${new Date(r.created_at).toLocaleString('zh-CN')}</td><td>${esc(r.source_label)}</td><td>${esc(r.city || '—')}</td><td>${esc(r.address || '—')}</td><td style="white-space:nowrap;">${r.lat != null && r.lng != null ? r.lat + ', ' + r.lng : '精确坐标已隐藏（需安全权限）'}</td><td>${esc(r.ip || '—')}</td></tr>`).join('') || '<tr><td colspan="6">暂无记录</td></tr>'}</table>`;
}
async function locExport25() {
  const qs = locFilterQS25();
  const r = await fetch('/admin/api/loc25/records/export?' + qs.toString(), { headers: { Authorization: 'Bearer ' + atoken } });
  if (!r.ok) { aAlert('导出失败'); return; }
  const b = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b); a.download = 'loc25-records.csv'; a.click();
  toast('已导出（导出动作已写入审计日志）');
}

/* fix1300 旧装扮解锁/用户画像实现已物理删除：新实现在 ops.js（开关面板/兴趣画像）。
   懒加载未就绪时先补载模块再调用，不再保留旧手打选择版兜底。 */
function callOpsAdmin(name, uid) {
  if (typeof window[name] === 'function') return window[name](uid);
  if (window.__xcAdminLoadModules) {
    return window.__xcAdminLoadModules().then(() => {
      if (typeof window[name] === 'function') return window[name](uid);
      toast('页面模块加载失败，请检查网络后重试', 'err');
    });
  }
  toast('页面模块加载失败，请刷新后台重试', 'err');
}

/* ---------- 系统与备份 ---------- */
const mb = n => (n / 1048576).toFixed(1) + ' MB';
async function tabSystem() {
  const s = await afetch('/admin/api/system');
  try {
    const [spend, gact, sales, wov] = await Promise.all([
      afetch('/admin/api/stats/spending'), afetch('/admin/api/stats/group-activity'),
      afetch('/admin/api/stats/shop-sales'), afetch('/admin/api/stats/wallet-overview'),
    ]);
    const sp = spend || [], ga = gact || [], sl = sales || [], wo = wov || {};
    setTimeout(() => {
      const host = $('tabContent');
      if (!host) return;
      const div = document.createElement('div');
      div.innerHTML = `<h3 style="margin:20px 0 8px;">数据报表（本轮新增）</h3>
        <div class="cards">
          <div class="card"><div class="num">¥${((wo.totalBalance_cents || 0) / 100).toFixed(2)}</div><div class="lbl">全站钱包总余额（${wo.wallets || 0} 个钱包）</div></div>
          <div class="card"><div class="num">${wo.txToday || 0}</div><div class="lbl">今日流水笔数</div></div>
        </div>
        <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:14px; margin-top:10px;">
          <div><b>消费排行 Top</b>${sp.slice(0, 8).map(r => `<div class="b-meta" style="color:#475569;">${esc(r.username || '#' + r.user_id)} · ¥${(r.spent / 100).toFixed(2)}</div>`).join('') || '<div class="b-meta">暂无</div>'}</div>
          <div><b>群活跃排行</b>${ga.slice(0, 8).map(r => `<div class="b-meta" style="color:#475569;">${esc(r.name)} · ${r.msgs} 条消息</div>`).join('') || '<div class="b-meta">暂无</div>'}</div>
          <div><b>商品销量</b>${sl.slice(0, 8).map(r => `<div class="b-meta" style="color:#475569;">${esc(r.name)} · 卖出 ${r.sold}</div>`).join('') || '<div class="b-meta">暂无</div>'}</div>
        </div>`;
      host.appendChild(div);
    }, 60);
  } catch {}
  const bks = await afetch('/admin/api/backups');
  const diskPct = s.disk ? Math.round((1 - s.disk.free / s.disk.total) * 100) : 0;
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">系统状态与备份</h2>
    <div class="cards">
      <div class="card"><div class="num">${s.memMB} MB</div><div class="lbl">服务内存占用</div></div>
      <div class="card"><div class="num">${mb(s.dbSize)}</div><div class="lbl">数据库大小</div></div>
      <div class="card"><div class="num">${mb(s.uploadsSize)}</div><div class="lbl">上传文件（${s.uploadsCount} 个）</div></div>
      <div class="card"><div class="num">${s.disk ? mb(s.disk.free) : '—'}</div><div class="lbl">磁盘剩余（已用 ${diskPct}%）</div></div>
      <div class="card"><div class="num">${s.users} / ${s.messages}</div><div class="lbl">用户数 / 消息总数</div></div>
      <div class="card"><div class="num">${Math.floor(s.uptimeSec / 3600)}h</div><div class="lbl">已运行（Node ${esc(s.nodeVersion)}）</div></div>
      <div class="card"><div class="num">${s.heapMB} MB</div><div class="lbl">堆内存（共 ${s.cpuCount} 核 CPU）</div></div>
      <div class="card"><div class="num">${(s.loadAvg || []).join(' / ')}</div><div class="lbl">系统负载 1/5/15 分钟（低于核数就健康）</div></div>
    </div>
    <div class="toolbar" style="margin-top:18px;">
      <button class="primary" id="bkNow">立即备份数据库</button>
      <button id="bkClean">清理孤儿文件</button>
      <span style="color:#94a3b8; font-size:12.5px;">系统每天自动备份一份，保留最近 14 份。聊天记录全在数据库里，备份 = 保命。</span>
    </div>
    <table><tr><th>备份文件</th><th>大小</th><th>时间</th><th>操作</th></tr>
    ${bks.map(b => `<tr><td>${esc(b.name)}</td><td>${mb(b.size)}</td><td>${new Date(b.mtime).toLocaleString('zh-CN')}</td>
      <td><button data-xcarg1="${esc(encodeURIComponent(b.name || ''))}" onclick="dlBackup(decodeURIComponent(this.dataset.xcarg1))">下载</button>
      <button data-xcarg1="${esc(b.name)}" onclick="delBackup(this.dataset.xcarg1)">删除</button></td></tr>`).join('') || '<tr><td colspan="4">暂无备份，点上面立即备份</td></tr>'}
    </table>`;
  $('bkNow').onclick = async () => {
    // 灵动通知条：备份是真实长任务，上岛显示进行中 → 完成变对勾 / 失败变红
    let actId = null;
    if (window.Island && Island.isEnabled()) {
      const a = await Island.push({ type: 'backup', title: '正在备份数据库', subtitle: '生成完整备份文件…', progress: -1, priority: 70 });
      actId = a && a.id;
    }
    try {
      const d = await afetch('/admin/api/backup', { method: 'POST', body: {} });
      if (actId) await Island.resolve(actId, 'success');
      aAlert('备份完成：' + d.file); switchTab('system');
    } catch (e) {
      if (actId) await Island.resolve(actId, 'error');
      aAlert('备份失败：' + e.message);
    }
  };
  $('bkClean').onclick = async () => {
    if (!await aConfirm('清理未被任何消息/动态/相册引用的孤儿文件？引用中的文件不会动。')) return;
    const d = await afetch('/admin/api/cleanup-orphans', { method: 'POST', body: {} });
    aAlert(`清理完成：删除 ${d.removed} 个孤儿文件，释放 ${d.freedMB} MB`);
    switchTab('system');
  };
}
async function dlBackup(name) {
  const r = await fetch('/admin/api/backups/' + encodeURIComponent(name) + '/download', { headers: { Authorization: 'Bearer ' + atoken } });
  if (!r.ok) return aAlert('下载失败');
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
}
async function delBackup(name) {
  if (!await aConfirm('删除备份 ' + name + '？')) return;
  await afetch('/admin/api/backups/' + encodeURIComponent(name), { method: 'DELETE' });
  switchTab('system');
}

/* ---------- 钱包余额 ---------- */
async function walletAdmin(uid) {
  const d = await afetch('/admin/api/users/' + uid + '/wallet');
  const yuan = c => '¥' + (c / 100).toFixed(2);
  const mode = await aPick({ title: '调整余额方式', msg: '该用户当前余额：' + yuan(d.balance_cents), def: 'add', options: [
    { value: 'add', label: '➕ 增加余额' }, { value: 'sub', label: '➖ 扣减余额' }, { value: 'set', label: '🎯 直接设为指定金额' }] });
  if (!mode) return;
  const amtTxt = await aPrompt(mode === 'set' ? '设为多少元？' : mode === 'add' ? '增加多少元？' : '扣减多少元？', '10');
  if (!amtTxt) return;
  const body = { reason: '后台调整' };
  if (mode === 'set') body.set_cents = Math.round(parseFloat(amtTxt) * 100);
  else body.delta_cents = Math.round(parseFloat(amtTxt) * 100) * (mode === 'sub' ? -1 : 1);
  if (Number.isNaN(body.set_cents) && Number.isNaN(body.delta_cents)) return aAlert('金额格式不对');
  try {
    const r = await afetch('/admin/api/users/' + uid + '/balance', { method: 'POST', body });
    aAlert('调整完成，新余额：' + yuan(r.balance_cents));
  } catch (e) { aAlert(e.message); }
}

/* ---------- 安全与权限 ---------- */
async function tabSecurity() {
  const online = await afetch('/admin/api/online').catch(() => []);
  const bans = await afetch('/admin/api/ip-bans').catch(() => []);
  let adminsHtml = '<div style="color:#94a3b8; font-size:13px;">管理员列表仅超级管理员(owner)可见</div>';
  try {
    const admins = await afetch('/admin/api/admins');
    adminsHtml = admins.map(a => `<div class="toolbar"><span>${esc(a.username)}（${esc(a.account)}）</span><span class="tag">${a.role === 'owner' ? ' 超级管理员' : '管理员'}</span>
      ${a.role !== 'owner' ? `<button onclick="setAdminRole(${a.id}, 'member')">撤销管理员</button>` : ''}</div>`).join('');
  } catch {}
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">安全与权限</h2>
    <h3 style="margin:10px 0 8px;">当前在线（${online.length} 人）</h3>
    <div style="display:flex; gap:7px; flex-wrap:wrap; margin-bottom:16px;">${online.map(u => `<span class="tag">${esc(u.username)}</span>`).join('') || '<span style="color:#94a3b8;">暂无在线用户</span>'}</div>
    <h3 style="margin:10px 0 8px;">管理员团队</h3>${adminsHtml}
    <div class="toolbar"><input id="promoteId" placeholder="输入用户数字ID 提升为管理员" style="min-width:230px;"><button class="primary" id="promoteBtn">提升为管理员</button></div>
    <h3 style="margin:16px 0 8px;"> IP 封禁</h3>
    <div class="toolbar"><input id="ipIn" placeholder="如 1.2.3.4"><input id="ipReason" placeholder="原因（可选）"><button class="primary" id="ipAdd">封禁 IP</button></div>
    <table><tr><th>IP</th><th>原因</th><th>时间</th><th>操作</th></tr>
    ${bans.map(b => `<tr><td>${esc(b.ip)}</td><td>${esc(b.reason || '')}</td><td>${new Date(b.created_at).toLocaleString('zh-CN')}</td><td><button onclick="unbanIp(${b.id})">解封</button></td></tr>`).join('') || '<tr><td colspan="4">暂无封禁</td></tr>'}</table>
    <div class="toolbar" style="margin-top:16px;"><button id="csvBtn">导出用户列表 CSV</button></div>`;
  $('promoteBtn').onclick = async () => {
    const id = Number($('promoteId').value);
    if (!id) return aAlert('先填用户数字ID（在用户管理里看）');
    try { await afetch('/admin/api/admins/' + id + '/role', { method: 'POST', body: { role: 'admin' } }); aAlert('已提升为管理员'); switchTab('security'); }
    catch (e) { aAlert(e.message); }
  };
  $('ipAdd').onclick = async () => {
    try { await afetch('/admin/api/ip-bans', { method: 'POST', body: { ip: $('ipIn').value.trim(), reason: $('ipReason').value.trim() } }); switchTab('security'); }
    catch (e) { aAlert(e.message); }
  };
  const logs = await afetch('/admin/api/login-logs').catch(() => []);
  $('tabContent').insertAdjacentHTML('beforeend', `<h3 style="margin:18px 0 8px;">最近登录记录</h3>
    <table><tr><th>用户</th><th>IP</th><th>设备</th><th>时间</th></tr>
    ${logs.slice(0, 30).map(l => `<tr><td>${esc(l.username)}（${esc(l.account)}）</td><td>${esc(l.ip || '')}</td><td style="max-width:280px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(l.ua || '')}</td><td>${new Date(l.created_at).toLocaleString('zh-CN')}</td></tr>`).join('') || '<tr><td colspan="4">暂无记录</td></tr>'}</table>`);
  $('csvBtn').onclick = async () => {
    const r = await fetch('/admin/api/users/export.csv', { headers: { Authorization: 'Bearer ' + atoken } });
    const blob = await r.blob();
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'users.csv'; a.click();
  };
}
async function setAdminRole(id, role) {
  if (!await aConfirm('确定调整该用户的后台角色？')) return;
  await afetch('/admin/api/admins/' + id + '/role', { method: 'POST', body: { role } });
  switchTab('security');
}
async function unbanIp(id) { await afetch('/admin/api/ip-bans/' + id, { method: 'DELETE' }); switchTab('security'); }

/* ---------- 我的账号 ---------- */
async function tabAccount() {
  const meA = await afetch('/admin/api/auth/me');
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">我的后台账号</h2>
    <p style="color:#86868b; margin-bottom:12px;">当前账号：<b style="color:#1d1d1f;">${esc(meA.account)}</b> · 昵称 ${esc(meA.username)} · 角色 ${meA.role === 'owner' ? ' 超级管理员' : '管理员'}</p>
    <div class="toolbar"><span style="color:#94a3b8;">当前密码（必填）</span><input type="password" id="curPw" style="min-width:220px;"></div>
    <div class="toolbar"><span style="color:#94a3b8;">新登录账号（不改留空）</span><input id="newAcc" style="min-width:220px;"></div>
    <div class="toolbar"><span style="color:#94a3b8;">新密码（至少 8 位，不改留空）</span><input type="password" id="newPw" style="min-width:220px;"></div>
    <button class="primary" id="credSave">保存修改</button><div class="msg" id="credMsg"></div>
    <p style="color:#94a3b8; font-size:12.5px; margin-top:12px;">改完账号/密码后，当前登录不会掉线，下次登录用新的。</p>
    <div style="margin-top:22px; border:1px solid #e5e7eb; border-radius:12px; padding:16px;">
      <h3 style="margin:0 0 8px;">后台 App 版本</h3>
      <div style="color:#94a3b8; font-size:13px;">当前版本：<b data-xc-version-label style="color:#1d1d1f;">-</b><i id="xcAdminUpdateDot" style="display:none; width:8px; height:8px; border-radius:50%; background:#E54D42; margin-left:7px; vertical-align:middle;"></i></div>
      <div class="toolbar" style="margin-top:10px;"><button id="xcAdminCheckUpdate">检查更新</button><span style="color:#94a3b8; font-size:12.5px;">新版本在「版本管理」页上传发布；覆盖安装后不会掉登录。</span></div>
    </div>`;
  const ck = $('xcAdminCheckUpdate');
  if (ck) ck.onclick = () => { if (window.xcCheckUpdate) window.xcCheckUpdate(true); else aAlert('更新组件未加载'); };
  /* (v1.10.2) 版本只认单一事实源：APK 原生桥真实包版本 / 服务端 /api/version/current */
  const paintAdminVer = () => { const lb = document.querySelector('[data-xc-version-label]'); const v = window.__XC_VERSION__ || {}; if (lb) lb.textContent = v.name ? ('v' + v.name) : '—'; };
  paintAdminVer();
  if (window.xcEnsureVersion) window.xcEnsureVersion().then(paintAdminVer);
  $('credSave').onclick = async () => {
    try {
      const d = await afetch('/admin/api/me/credentials', { method: 'PUT', body: { currentPassword: $('curPw').value, newAccount: $('newAcc').value.trim() || undefined, newPassword: $('newPw').value || undefined } });
      $('credMsg').textContent = ' ' + d.msg;
    } catch (e) { $('credMsg').textContent = ' ' + e.message; }
  };
}

/* ---------- 敏感词 ---------- */
async function tabWords() {
  const list = await afetch('/admin/api/words');
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">敏感词管理</h2>
    <p style="color:#94a3b8; font-size:13px; margin-bottom:10px;">用户私聊/群聊文本包含敏感词时直接拦截发送（动态与评论请在审核页处理）。</p>
    <div class="toolbar"><input id="wordIn" placeholder="输入敏感词"><button class="primary" id="wordAdd">添加</button></div>
    <table><tr><th>敏感词</th><th>添加时间</th><th>操作</th></tr>
    ${list.map(w => `<tr><td>${esc(w.word)}</td><td>${new Date(w.created_at).toLocaleString('zh-CN')}</td><td><button onclick="delWord(${w.id})">删除</button></td></tr>`).join('') || '<tr><td colspan="3">暂无敏感词</td></tr>'}
    </table>`;
  $('wordAdd').onclick = async () => {
    try { await afetch('/admin/api/words', { method: 'POST', body: { word: $('wordIn').value.trim() } }); switchTab('words'); }
    catch (e) { aAlert(e.message); }
  };
}
async function delWord(id) { await afetch('/admin/api/words/' + id, { method: 'DELETE' }); switchTab('words'); }

/* ---------- 站点设置 ---------- */
async function tabSiteSet() {
  const s = await afetch('/admin/api/settings');
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">站点设置</h2>
    <div style="border:1.5px solid var(--blue,#0071e3); border-radius:12px; padding:14px 16px; margin-bottom:18px; display:flex; align-items:center; gap:12px; background:var(--card,#fff);">
      <div style="flex:1;"><b style="font-size:15px;">灵动通知条</b>
        <div style="color:#94a3b8; font-size:12.5px; margin-top:3px; line-height:1.6;">后台顶部的任务状态条：批量处理进度、新举报提醒、备份等长任务、连接状态都会汇到这里。关闭后通知条完全不显示、实时连接也断开（顶栏的通知条图标也能开关）。</div></div>
      <label style="display:flex; align-items:center; gap:8px; font-size:13px;">开启 <input type="checkbox" class="sw" id="islandSw"></label>
    </div>
    <div class="toolbar"><span style="color:#94a3b8;">站点名称</span><input id="siteName" value="${esc(s.site_name || '小聊')}" style="min-width:200px;"></div>
    <div class="toolbar"><label style="display:flex; gap:7px; align-items:center;"><input type="checkbox" class="sw" id="regOpen" ${s.register_open !== '0' ? 'checked' : ''}>开放新用户注册</label></div>
    <div class="toolbar"><label style="display:flex; gap:7px; align-items:center;"><input type="checkbox" class="sw" id="maintMode" ${s.maintenance === '1' ? 'checked' : ''}>维护模式（开启后普通用户无法使用，管理员不受影响）</label></div>
    <div class="toolbar"><label style="display:flex; gap:7px; align-items:center;"><input type="checkbox" class="sw" id="adminLoginLock" ${s.admin_login_lock !== '0' ? 'checked' : ''}>后台登录账号锁定（同一管理员账号连错 5 次密码锁定 10 分钟，防换 IP 爆破）</label></div>
    <div class="toolbar"><span style="color:#94a3b8;">注册活动 IP 白名单</span><input id="regWl" value="${esc(s.reg_captcha_ip_whitelist || '')}" placeholder="校园/活动现场出口 IP，多个用逗号分隔；白名单内注册不触发人机验证" style="min-width:380px;"></div>
    <div class="toolbar"><span style="color:#94a3b8;">新用户欢迎语</span><input id="welcomeMsg" value="${esc(s.welcome_msg || '')}" placeholder="如：欢迎来到小聊，先去完善资料吧" style="min-width:320px;"></div>
    <div style="border:1px solid #e5e7eb; border-radius:12px; padding:14px 16px; margin:14px 0;">
      <h3 style="margin:0 0 6px;">运营者信息（关于页展示）</h3>
      <div style="color:#94a3b8; font-size:12.5px; line-height:1.7; margin-bottom:10px;">填写后展示在用户端「关于小聊」页；留空则显示待填写占位。保存走配置中心留版本。</div>
      <div class="toolbar"><span style="color:#94a3b8;">运营者名称</span><input id="opName" value="${esc(s.operator_name || '')}" placeholder="如：小聊工作室" style="min-width:280px;"></div>
      <div class="toolbar"><span style="color:#94a3b8;">联系方式</span><input id="opContact" value="${esc(s.operator_contact || '')}" placeholder="站长邮箱等公开联系方式" style="min-width:280px;"></div>
      <div class="toolbar"><span style="color:#94a3b8;">备案信息</span><input id="opIcp" value="${esc(s.operator_icp || '')}" placeholder="如：京ICP备xxxxxxxx号（没有可留空）" style="min-width:280px;"></div>
      <div class="toolbar"><span style="color:#94a3b8;">补充说明</span><input id="opNote" value="${esc(s.operator_note || '')}" placeholder="可选" style="min-width:280px;"><button id="opSave">保存运营者信息</button><span class="msg" id="opMsg"></span></div>
    </div>
    <div class="toolbar"><span style="color:#94a3b8;">高德地图 Key</span><input id="amapKey" value="" placeholder="${s.amap_key_set ? '已设置（' + esc(s.amap_key || '') + '），留空保持不变，填新 Key 替换' : 'Web 端 JS API Key；留空则用开源地图降级'}" style="min-width:320px;"><button id="amapSave">保存地图 Key</button>${s.amap_key_set ? '<button id="amapClear">清除 Key</button>' : ''}<span class="msg" id="amapMsg"></span></div>
    <button class="primary" id="siteSave">保存设置</button><div class="msg" id="siteMsg"></div>
    <div style="margin-top:26px; border:1px solid #e5e7eb; border-radius:12px; padding:16px;">
      <h3 style="margin:0 0 8px;">转账优惠（平台补贴）</h3>
      <div style="color:#94a3b8; font-size:13px; line-height:1.8;">用户间转账按折扣率实付，收款方足额到账，差额由平台补贴。例：8 折时转 ¥10，发送方只扣 ¥8，收款方到账 ¥10。<br>只对新转账生效；红包、商城、还款等其他扣款不享优惠；每日支出限额按转账原额计入。</div>
      <div class="toolbar" style="margin-top:10px;"><span style="color:#94a3b8;">折扣率（万分比）</span><input id="tdBp" type="number" min="1000" max="10000" step="100" style="width:130px;"><span style="color:#94a3b8; font-size:12px;">10000=无优惠，8000=8 折，5000=5 折（区间 1000–10000）</span></div>
      <div class="toolbar" style="margin-top:10px;"><span style="color:#94a3b8;">每人每日补贴上限（元）</span><input id="tdCapDay" type="number" min="0" step="1" style="width:110px;"><span style="color:#94a3b8;">同一好友每日补贴上限（元）</span><input id="tdCapPair" type="number" min="0" step="1" style="width:110px;"><span style="color:#94a3b8; font-size:12px;">防两人互转薅补贴，超限部分按原额实付；0=不给补贴</span><button id="tdSave">保存折扣率与补贴上限</button><span class="msg" id="tdMsg"></span></div>
      <div id="tdStats" style="color:#94a3b8; font-size:13px;">补贴统计加载中…</div>
    </div>
    <div style="margin-top:18px; border:1px solid #e5e7eb; border-radius:12px; padding:16px;">
      <h3 style="margin:0 0 8px;">支付验证（小额免密 / 大额建议人脸）</h3>
      <div style="color:#94a3b8; font-size:13px; line-height:1.8;">金额分档：不超过免密额度的小额消费免输支付密码（0 = 关闭免密，全部要密码）；达到人脸门槛的大额付款建议扫脸确认，<b>支付密码永远可替代，不强制扫脸</b>；中间档输支付密码。转账、红包、提现、扫码付款永不免密，不受免密额度影响。保存后立即生效并留版本。</div>
      <div class="toolbar" style="margin-top:10px;"><span style="color:#94a3b8;">免密额度（元）</span><input id="paNoPw" type="number" min="0" max="10000" step="0.01" style="width:130px;"><span style="color:#94a3b8; font-size:12px;">0 = 关闭；上限 ¥10,000</span></div>
      <div class="toolbar" style="margin-top:10px;"><label style="display:flex;align-items:center;gap:8px;cursor:pointer;"><input id="paTradeFace" type="checkbox" checked style="width:18px;height:18px;"> <b>大额交易人脸验证（全站）</b></label><span style="color:#94a3b8; font-size:12px;">关闭后全站大额转账/买股票/高倍杠杆不再弹人脸，用户直接输支付密码；开启时用户也可在人脸设置里自行关闭。</span></div>
      <div class="toolbar"><span style="color:#94a3b8;">人脸建议门槛（元）</span><input id="paFace" type="number" min="1" max="1000000" step="0.01" style="width:130px;"><span style="color:#94a3b8; font-size:12px;">默认 ¥5,000；须大于免密额度</span><button id="paSave">保存支付验证</button><span class="msg" id="paMsg"></span></div>
    </div>
    <div style="margin-top:18px; border:1.5px solid var(--blue,#0071e3); border-radius:12px; padding:16px;">
      <h3 style="margin:0 0 8px;">YesPlayMusic（音乐模块）</h3>
      <div style="color:#94a3b8; font-size:13px; line-height:1.8;">在 1Panel 应用商店安装 YesPlayMusic 后，把它的访问地址填这里（http/https 完整地址，如 https://music.你的域名 或 http://服务器IP:端口）。用户在「发现 → 音乐 → 设置 → YesPlayMusic」打开；<b>留空或关闭 = 未配置，用户自动降级用小聊本地音乐</b>，不报错。保存立即生效。</div>
      <div class="toolbar" style="margin-top:10px;"><label style="display:flex;align-items:center;gap:8px;cursor:pointer;"><input id="ypmOn" type="checkbox" checked style="width:18px;height:18px;"> <b>开启 YesPlayMusic 入口</b></label></div>
      <div class="toolbar"><span style="color:#94a3b8;">服务地址</span><input id="ypmUrl" placeholder="https://…（留空=未配置）" style="min-width:340px;"><button id="ypmSave" class="primary">保存 YesPlayMusic</button><span class="msg" id="ypmMsg"></span></div>
    </div>
    <div style="margin-top:18px; border:1px solid #e5e7eb; border-radius:12px; padding:16px;">
      <h3 style="margin:0 0 8px;">存储配额（每位用户可上传文件总容量）</h3>
      <div style="color:#94a3b8; font-size:13px; line-height:1.8;">按会员等级设置三档默认配额，保存后<b>立即对全站生效</b>（含已注册用户）。<br>在「用户管理 → 存储配额」给单个用户单独设的配额<b>优先于此处</b>，不受这里影响。<br>每档范围 10 – 102400 MB：不能设 0（会锁死所有人上传）；上限 102400 MB 已超过整台服务器磁盘，再大没有意义。</div>
      <div class="toolbar" style="margin-top:10px;"><span style="color:#94a3b8;">普通用户</span><input id="sqNormal" type="number" min="10" max="102400" step="1" style="width:120px;"><span style="color:#94a3b8; font-size:12px;">MB</span></div>
      <div class="toolbar"><span style="color:#94a3b8;">VIP</span><input id="sqVip" type="number" min="10" max="102400" step="1" style="width:120px;"><span style="color:#94a3b8; font-size:12px;">MB</span></div>
      <div class="toolbar"><span style="color:#94a3b8;">SVIP</span><input id="sqSvip" type="number" min="10" max="102400" step="1" style="width:120px;"><span style="color:#94a3b8; font-size:12px;">MB</span></div>
      <div class="toolbar"><button id="sqSave">保存配额</button><span class="msg" id="sqMsg"></span><span style="color:#94a3b8; font-size:12px;">内置默认：普通 200 / VIP 1024 / SVIP 2048 MB</span></div>
    </div>`;
  $('amapSave').onclick = async () => {
    const v = $('amapKey').value.trim();
    if (!v && s.amap_key_set) { $('amapMsg').textContent = '留空保持现有 Key 不变；要换 Key 请填新值，要移除请点「清除 Key」'; return; }
    const d = await afetch('/admin/api/map-settings', { method: 'POST', body: { amap_key: v } });
    $('amapMsg').textContent = '已保存 （用户端刷新后生效）';
  };
  if ($('amapClear')) $('amapClear').onclick = async () => {
    await afetch('/admin/api/map-settings', { method: 'POST', body: { amap_key: '' } });
    $('amapMsg').textContent = '已清除（用户端刷新后走开源地图降级）';
  };
  // 灵动通知条开关（与顶栏图标共用同一份服务端设置）
  const islSw = $('islandSw');
  if (islSw) {
    islSw.checked = !window.Island || Island.isEnabled();
    islSw.onchange = async () => { if (window.Island) { await Island.setEnabled(islSw.checked); syncIslandBtn(); } };
  }
  const opSaveBtn = $('opSave');
  if (opSaveBtn) opSaveBtn.onclick = async () => {
    for (const [key, id] of [['operator_name','opName'],['operator_contact','opContact'],['operator_icp','opIcp'],['operator_note','opNote']]) {
      await afetch('/admin/api/config/set', { method: 'POST', body: { key, value: $(id).value.trim(), note: 'operator-info' } });
    }
    $('opMsg').textContent = '已保存（用户端关于页即时展示）';
  };
  $('siteSave').onclick = async () => {
    await afetch('/admin/api/settings', { method: 'POST', body: { siteName: $('siteName').value.trim(), registerOpen: $('regOpen').checked, maintenance: $('maintMode').checked, welcomeMsg: $('welcomeMsg').value.trim(), adminLoginLock: $('adminLoginLock').checked, regCaptchaIpWhitelist: $('regWl').value.trim() } });
    $('siteMsg').textContent = '已保存 ';
  };
  const loadTd = async () => {
    const d = await afetch('/admin/api/transfer-discount');
    if (!d || d.discount_bp === undefined) { $('tdStats').textContent = '补贴统计加载失败'; return; }
    $('tdBp').value = d.discount_bp;
    if ($('tdCapDay')) $('tdCapDay').value = (d.subsidy_daily_cap_cents ?? 5000) / 100;
    if ($('tdCapPair')) $('tdCapPair').value = (d.subsidy_pair_daily_cap_cents ?? 2000) / 100;
    const Y = c => '¥' + (c / 100).toFixed(2);
    $('tdStats').innerHTML = `当前折扣率：<b>${d.discount_bp}</b>（${d.discount_bp >= 10000 ? '无优惠' : (d.discount_bp / 1000) + ' 折'}） · 每人每日补贴上限 <b>${Y(d.subsidy_daily_cap_cents ?? 5000)}</b> · 同一好友每日上限 <b>${Y(d.subsidy_pair_daily_cap_cents ?? 2000)}</b> · 今日补贴：<b>${Y(d.today.subsidy_cents)}</b>（${d.today.count} 笔） · 累计补贴：<b>${Y(d.total.subsidy_cents)}</b>（${d.total.count} 笔）`;
  };
  loadTd();
  const loadPa = async () => {
    try {
      const d = await afetch('/admin/api/pay-auth-settings');
      if (!d || d.pay_face_threshold_cents === undefined) { $('paMsg').textContent = '支付验证设置加载失败'; return; }
      $('paNoPw').value = (d.pay_no_pw_max_cents / 100);
      $('paFace').value = (d.pay_face_threshold_cents / 100);
      if ($('paTradeFace')) $('paTradeFace').checked = d.face_trade_on !== false;
    } catch (e) { $('paMsg').textContent = '支付验证设置加载失败：' + e.message; }
  };
  loadPa();
  const loadYpm = async () => {
    try {
      const d = await afetch('/admin/api/music113/config');
      const c = (d && d.config) || {};
      if ($('ypmOn')) $('ypmOn').checked = c.yesplaymusic_enabled !== 0 && c.yesplaymusic_enabled !== false;
      if ($('ypmUrl')) $('ypmUrl').value = c.yesplaymusic_url || '';
      if ($('ypmMsg')) $('ypmMsg').textContent = c.yesplaymusic_url ? '已配置，用户端入口已开通' : '未配置（用户端降级本地音乐）';
    } catch (e) { if ($('ypmMsg')) $('ypmMsg').textContent = '加载失败：' + e.message; }
  };
  loadYpm();
  if ($('ypmSave')) $('ypmSave').onclick = async () => {
    try {
      await afetch('/admin/api/music113/config', { method: 'PUT', body: { yesplaymusic_enabled: $('ypmOn').checked ? 1 : 0, yesplaymusic_url: $('ypmUrl').value.trim() } });
      $('ypmMsg').textContent = '已保存（立即生效）'; loadYpm();
    } catch (e) { $('ypmMsg').textContent = e.message || '保存失败'; }
  };
  $('paSave').onclick = async () => {
    try {
      await afetch('/admin/api/pay-auth-settings', { method: 'POST', body: {
        pay_no_pw_max_cents: Math.round(Number($('paNoPw').value) * 100),
        pay_face_threshold_cents: Math.round(Number($('paFace').value) * 100),
        face_trade_on: $('paTradeFace') ? $('paTradeFace').checked : true,
      } });
      $('paMsg').textContent = '已保存（立即生效）';
      loadPa();
    } catch (e) { $('paMsg').textContent = e.message || '保存失败'; }
  };
  $('tdSave').onclick = async () => {
    const bp = Math.floor(Number($('tdBp').value));
    await afetch('/admin/api/transfer-discount', { method: 'POST', body: { discount_bp: bp,
      subsidy_daily_cap_cents: Math.round(Number($('tdCapDay').value) * 100),
      subsidy_pair_daily_cap_cents: Math.round(Number($('tdCapPair').value) * 100) } });
    $('tdMsg').textContent = '已保存 （仅对新转账生效）';
    loadTd();
  };
  // 存储配额三档：读当前生效值回显，保存走既有 /settings 接口
  const loadSq = async () => {
    try {
      const d = await afetch('/admin/api/storage-quotas');
      if (!d || d.normal_mb === undefined) { $('sqMsg').textContent = '配额加载失败'; return; }
      $('sqNormal').value = d.normal_mb; $('sqVip').value = d.vip_mb; $('sqSvip').value = d.svip_mb;
    } catch (e) { $('sqMsg').textContent = '配额加载失败：' + e.message; }
  };
  loadSq();
  // (R6) 配置版本与回滚：站点设置每次保存都留版，这里可查任意键历史并一键回滚
  try {
    const card = document.createElement('div');
    card.style.cssText = 'margin-top:18px; border:1px solid #e5e7eb; border-radius:12px; padding:16px;';
    card.innerHTML = '<h3 style="margin:0 0 8px;">配置版本与回滚</h3>' +
      '<div style="color:#94a3b8; font-size:13px; line-height:1.8;">站点设置每次保存都会留一版（旧值→新值、操作者、时间）。改错了选一条历史版本「回滚到此版本之前的值」即可恢复；回滚本身也会留版，可再滚回。</div>' +
      '<div class="toolbar" style="margin-top:10px;"><input id="cfgKey" placeholder="按配置键过滤，如 site_name / maintenance" style="min-width:260px;"><button id="cfgLoad">查看版本</button></div>' +
      '<div id="cfgList" style="font-size:13px;"></div>';
    $('tabContent').appendChild(card);
    window.cfgRollback = async (id) => {
      if (!await aConfirm('确认回滚到该版本之前的值？', { okText: '回滚' })) return;
      await afetch('/admin/api/config/rollback', { method: 'POST', body: { versionId: id } });
      aAlert('已回滚，刷新页面后可见新值');
      $('cfgLoad').click();
    };
    $('cfgLoad').onclick = async () => {
      const rows = await afetch('/admin/api/config/versions?limit=50' + ($('cfgKey').value.trim() ? '&key=' + encodeURIComponent($('cfgKey').value.trim()) : ''));
      $('cfgList').innerHTML = (rows || []).map(v => '<div style="padding:7px 0; border-bottom:1px dashed #e5e7eb;">#' + v.id + ' <b>' + esc(v.key) + '</b>：' + esc(String(v.old_value == null ? '(无)' : v.old_value).slice(0, 40)) + ' → ' + esc(String(v.new_value == null ? '(无)' : v.new_value).slice(0, 40)) + ' <span style="color:#94a3b8;">' + fmtT(v.created_at) + (v.note ? ' · ' + esc(v.note) : '') + '</span> <button class="ghost small" onclick="cfgRollback(' + v.id + ')">回滚到此版之前</button></div>').join('') || '<div class="muted">暂无版本记录（保存一次站点设置后生成）</div>';
    };
  } catch {}
  // (R-update) 隐私政策 / 用户协议：存配置中心（privacy_policy / terms_of_service），保存留版本、可在上方「配置版本与回滚」里按 key 回滚
  try {
    const pcard = document.createElement('div');
    pcard.style.cssText = 'margin-top:18px; border:1px solid #e5e7eb; border-radius:12px; padding:16px;';
    pcard.innerHTML = '<h3 style="margin:0 0 8px;">隐私政策与用户协议</h3>' +
      '<div style="color:#94a3b8; font-size:13px; line-height:1.8;">在这里编辑的内容会即时展示在用户端登录页与设置里的《用户服务协议》《小聊隐私政策》（带更新日期）。纯文本保存，空行分段，前台按段落展示；留空则用户端回退内置文案。每次保存都会在配置中心留版本，可按 key（privacy_policy / terms_of_service）回滚。</div>' +
      '<div style="margin-top:10px;"><div style="color:#94a3b8; font-size:13px; margin-bottom:5px;">《小聊隐私政策》</div><textarea id="polPrivacy" rows="9" style="width:100%; box-sizing:border-box; font-size:13.5px; line-height:1.7; padding:10px; border:1px solid #d9dee6; border-radius:8px;" placeholder="留空 = 使用内置隐私政策"></textarea></div>' +
      '<div style="margin-top:12px;"><div style="color:#94a3b8; font-size:13px; margin-bottom:5px;">《用户服务协议》</div><textarea id="polTerms" rows="9" style="width:100%; box-sizing:border-box; font-size:13.5px; line-height:1.7; padding:10px; border:1px solid #d9dee6; border-radius:8px;" placeholder="留空 = 使用内置用户协议"></textarea></div>' +
      '<div class="toolbar" style="margin-top:10px;"><button class="primary" id="polSave">保存政策与协议</button><span class="msg" id="polMsg"></span></div>';
    $('tabContent').appendChild(pcard);
    afetch('/admin/api/app-versions/policy').then(d => {
      if (d) { $('polPrivacy').value = d.privacy_policy || ''; $('polTerms').value = d.terms_of_service || ''; }
    }).catch(() => { $('polMsg').textContent = '政策内容加载失败'; });
    $('polSave').onclick = async () => {
      try {
        await afetch('/admin/api/app-versions/policy', { method: 'POST', body: { privacy_policy: $('polPrivacy').value, terms_of_service: $('polTerms').value } });
        $('polMsg').textContent = '已保存（用户端刷新后生效，已留版本）';
      } catch (e) { $('polMsg').textContent = '保存失败：' + e.message; }
    };
  } catch {}
  $('sqSave').onclick = async () => {
    try {
      await afetch('/admin/api/settings', { method: 'POST', body: { storageQuotaNormalMb: Math.floor(Number($('sqNormal').value)), storageQuotaVipMb: Math.floor(Number($('sqVip').value)), storageQuotaSvipMb: Math.floor(Number($('sqSvip').value)) } });
      $('sqMsg').textContent = '已保存 （全站立即生效）';
      loadSq();
    } catch (e) { $('sqMsg').textContent = '保存失败：' + e.message; }
  };
}

/* ---------- 礼物特效与贷款 ---------- */
async function tabGiftLoan() {
  const [ls, fx] = await Promise.all([afetch('/admin/api/loan-settings'), afetch('/admin/api/gift-effects')]);
  const s = ls, Y = c => '¥' + (c / 100).toFixed(2);
  $('tabContent').innerHTML = `
  <div style="border:2px solid var(--blue);border-radius:14px;padding:16px;margin-bottom:18px;background:var(--panel2)">
    <h3 style="margin:0 0 6px">修改单个用户信用额度</h3>
    <div class="b-meta">输入用户 ID，或先到「用户管理」点每行「修改信用额度」。可设固定额度、无上限或跟随默认，保存立即生效。</div>
    <div style="display:flex;gap:10px;margin-top:12px;flex-wrap:wrap"><input id="lcUid1295" type="number" min="1" placeholder="用户 ID" style="flex:1;min-width:160px;padding:12px;font-size:16px"><button class="primary" id="lcOpen1295" style="padding:12px 20px;font-size:16px">打开信用额度设置</button></div>
  </div>
  <h3>贷款利率（这里填日利率%，改完立即生效）</h3><div class="b-meta">与「贷款风控」是同一个利率：风控页填年利率＝日利率×365，这里填日利率，两处保存互相同步。例：日利率0.05%＝年利率18.25%。</div>
  <div class="form-grid">
    <label>默认额度上限（分，-1=无上限）<input id="lsLimit" type="number" value="${s.default_limit_cents}"></label>
    <label>邀请码默认额度（分，生成码未选档位时用）<input id="lsCodeLimit" type="number" value="${s.code_limit_cents}"></label>
    <label style="grid-column:1/-1;font-size:16px"><b>计息方式</b><select id="lsRateMode" style="font-size:18px;padding:12px;width:100%"><option value="day" ${s.rate_mode!=='minute'?'selected':''}>按天计息</option><option value="minute" ${s.rate_mode==='minute'?'selected':''}>按分钟计息（每分钟多少利息）</option></select></label><label style="grid-column:1/-1;font-size:16px"><b>每分钟利率（%）想改多少改多少，无上限</b><input id="lsRateMinute" type="number" step="0.01" min="0" value="${s.rate_per_minute_pct||0}" style="font-size:20px;padding:12px"><span class="muted">例：填 1 就是每分钟1%，借1000元每分钟利息10元。切到按分钟后保存前台立即生效并显示每分钟利息。</span></label><label style="grid-column:1/-1;font-size:16px"><b>借款日利率（%）想改多少改多少，无上限</b><input id="lsRate" type="number" step="0.01" min="0" value="${s.rate_pct != null ? s.rate_pct : (s.rate_bp||0)/100}" style="font-size:20px;padding:12px"><span class="muted">例：填 0.05 就是每天 0.05%（年化约18.25%）；填 1 就是每天1%。保存后前台立即生效。</span></label>
    <label>借款期限（天）<input id="lsTerm" type="number" value="${s.term_days}"></label>
  </div>
  <button class="primary" id="lsSave">保存贷款设置</button>
  <h3 style="margin-top:22px;">贷款邀请码（用户兑换后，贷款额度 = 码面额度）</h3>
  <div class="toolbar"><input id="lcCode" placeholder="如 VIP8888"><select id="lcLimitSel"><option value="5000000">额度 ¥50,000</option><option value="10000000" selected>额度 ¥100,000</option><option value="100000000">额度 ¥1,000,000</option><option value="-1">额度 无限制</option><option value="custom">自定义额度…</option></select><input id="lcLimitCustom" type="number" placeholder="自定义额度（分）" style="width:150px;display:none;"><input id="lcUses" type="number" placeholder="可用次数(0=不限)" style="width:130px;"><button class="primary" id="lcAdd">生成邀请码</button></div>
  <table><tr><th>邀请码</th><th>解锁额度</th><th>已用/上限</th><th>状态</th><th>操作</th></tr>
  ${(s.codes || []).map(c => `<tr><td><b>${esc(c.code)}</b></td><td>${c.limit_cents === -1 ? '无限制' : Y(c.limit_cents)}</td><td>${c.used_count}/${c.max_uses || '∞'}</td><td>${c.enabled ? '启用' : '停用'}</td><td><button class="ghost small" onclick="lcDel(${c.id})">停用</button></td></tr>`).join('')}</table>
  <h3 style="margin-top:22px;">强制绑定关系</h3>
  <div class="toolbar"><input id="rfA" type="number" placeholder="用户ID A" style="width:110px;"><input id="rfB" type="number" placeholder="用户ID B" style="width:110px;">
  <select id="rfType"><option>情侣</option><option>爱人</option><option>闺蜜</option><option>兄弟</option><option>同学</option><option>父母</option><option>亲子</option><option>男同</option><option>女同</option><option>朋友</option><option value="">（解绑）</option></select>
  <button class="primary" id="rfGo">强制绑定</button></div>
  <h3 style="margin-top:22px;">礼物特效库（名称/祝福语/动画/价格都可改）</h3>
  <table><tr><th>名称</th><th>场景</th><th>动画</th><th>价格</th><th>状态</th><th>操作</th></tr>
  ${(fx || []).map(e => `<tr><td>${esc(e.name)}</td><td>${esc(e.scene)}</td><td>${esc(e.anim)}</td><td>${Y(e.price_cents)}</td><td>${e.enabled ? '启用' : '停用'}</td>
  <td><button class="ghost small" data-xcarg1="${esc(encodeURIComponent(e.name || ''))}" data-xcarg2="${esc(encodeURIComponent(e.blessing || ''))}" onclick="fxEdit(${e.id}, decodeURIComponent(this.dataset.xcarg1), decodeURIComponent(this.dataset.xcarg2), ${Number(e.price_cents) || 0})">编辑</button> <button class="ghost small" onclick="fxDel(${e.id})">停用</button></td></tr>`).join('')}</table>
  <div class="toolbar"><input id="fxName" placeholder="新特效名称"><select id="fxScene"><option value="friend">送朋友</option><option value="lover">送爱人</option><option value="couple">送情侣</option><option value="bestie">送闺蜜</option><option value="bro">送兄弟</option><option value="classmate">送同学</option><option value="parents">送父母</option><option value="self">自己用</option></select>
  <select id="fxAnim"><option value="hearts">爱心</option><option value="fireworks">烟花</option><option value="petals">花瓣</option><option value="stars">星河</option><option value="confetti">彩带</option><option value="bubbles">泡泡</option><option value="lanterns">灯笼</option><option value="halo">流光</option></select>
  <input id="fxBless" placeholder="祝福语" style="flex:1;"><input id="fxPrice" type="number" placeholder="价格(分)" style="width:110px;"><button class="primary" id="fxAdd">新增特效</button></div>`;
  $('lcOpen1295').onclick = () => { const id = Number($('lcUid1295').value); if (!id) return aAlert('先填用户 ID'); loanConfigAdmin(id); };
  $('lsSave').onclick = async () => { const _r=Number($('lsRate').value)||0,_m=Number($('lsRateMinute').value)||0; if((_r>1||_m>0.1)&&!confirm('请确认利率单位：日利率 '+_r+'%（年化约 '+(_r*365).toFixed(2)+'%，借1000元10天利息 '+(1000*_r/100*10).toFixed(2)+' 元）；每分钟 '+_m+'%（借1000元每分钟利息 '+(1000*_m/100).toFixed(2)+' 元）。确定保存吗？')) return; await afetch('/admin/api/loan-settings', { method: 'POST', body: { default_limit_cents: Number($('lsLimit').value), code_limit_cents: Number($('lsCodeLimit').value), rate_pct: Number($('lsRate').value), rate_mode: $('lsRateMode').value, rate_per_minute_pct: Number($('lsRateMinute').value), term_days: Number($('lsTerm').value) } }); toast('贷款利率已保存，前台立即生效'); };
  $('lcLimitSel').onchange = () => { $('lcLimitCustom').style.display = $('lcLimitSel').value === 'custom' ? '' : 'none'; };
  $('lcAdd').onclick = async () => { try { const sel = $('lcLimitSel').value; const limit_cents = sel === 'custom' ? Math.floor(Number($('lcLimitCustom').value || 0)) : Number(sel); if (sel === 'custom' && !(limit_cents > 0)) { toast('先填自定义额度（分）'); return; } await afetch('/admin/api/loan-codes', { method: 'POST', body: { code: $('lcCode').value, max_uses: Number($('lcUses').value || 0), limit_cents } }); toast('邀请码已生成'); tabGiftLoan(); } catch (e) { toast(e.message); } };
  $('rfGo').onclick = async () => { try { await afetch('/admin/api/relationship/force', { method: 'POST', body: { a: Number($('rfA').value), b: Number($('rfB').value), type: $('rfType').value } }); toast('已强制绑定'); } catch (e) { toast(e.message); } };
  $('fxAdd').onclick = async () => { await afetch('/admin/api/gift-effects', { method: 'POST', body: { name: $('fxName').value, scene: $('fxScene').value, anim: $('fxAnim').value, blessing: $('fxBless').value, price_cents: Number($('fxPrice').value || 0) } }); tabGiftLoan(); };
}
async function lcDel(id) { await afetch('/admin/api/loan-codes/' + id, { method: 'DELETE' }); tabGiftLoan(); }
async function fxDel(id) { await afetch('/admin/api/gift-effects/' + id, { method: 'DELETE' }); tabGiftLoan(); }
async function fxEdit(id, name, blessing, price) {
  const n = await aPrompt('特效名称', name); if (n === null) return;
  const b = await aPrompt('祝福语', blessing); if (b === null) return;
  const p = await aPrompt('价格（分）', price); if (p === null) return;
  const fx = await afetch('/admin/api/gift-effects');
  const cur = (fx || []).find(e => e.id === id);
  await afetch('/admin/api/gift-effects', { method: 'POST', body: { id, name: n, blessing: b, price_cents: Number(p), scene: cur.scene, anim: cur.anim, enabled: !!cur.enabled } });
  tabGiftLoan();
}

async function loanConfigAdmin(uid) {
  const d = await afetch('/admin/api/users/' + uid + '/center');
  const u = d.user || {}, cfg = d.loan_config || {}, info = d.credit_limit_info || {};
  const mode = cfg.personal_limit_cents === -1 ? 'unlimited' : cfg.personal_limit_cents != null ? 'custom' : 'default';
  const yuan = cfg.personal_limit_cents != null && cfg.personal_limit_cents >= 0 ? cfg.personal_limit_cents / 100 : '';
  document.getElementById('loanCfg1295')?.remove();
  const wrap = document.createElement('div'); wrap.id = 'loanCfg1295';
  wrap.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px';
  wrap.innerHTML = `<div style="background:var(--panel,#fff);color:var(--text,#111);border-radius:18px;max-width:560px;width:100%;max-height:92vh;overflow:auto;padding:22px;box-shadow:0 20px 60px rgba(0,0,0,.3)">
    <h3 style="margin:0 0 6px;font-size:20px">修改信用额度</h3>
    <div class="b-meta">${esc(u.username || '')}（ID ${uid}）· 当前生效：<b>${info.unlimited ? '无上限' : '¥' + ((info.limit_cents || 0) / 100).toFixed(2)}</b> · 已用 ¥${((d.credit_used_cents || 0) / 100).toFixed(2)} · 信誉分 ${d.credit_score}</div>
    <label style="display:block;margin-top:16px;font-weight:700">额度方式
      <select id="lcMode1295" style="display:block;width:100%;margin-top:6px;padding:12px;font-size:16px">
        <option value="custom" ${mode === 'custom' ? 'selected' : ''}>按人设置固定额度</option>
        <option value="unlimited" ${mode === 'unlimited' ? 'selected' : ''}>按人无上限</option>
        <option value="default" ${mode === 'default' ? 'selected' : ''}>跟随全站默认 / 邀请码额度</option>
      </select></label>
    <label id="lcYuanWrap1295" style="display:block;margin-top:14px;font-weight:700">信用额度（元）
      <input id="lcYuan1295" type="number" min="0" step="0.01" value="${yuan}" placeholder="例如 50000" style="display:block;width:100%;margin-top:6px;padding:12px;font-size:18px">
      <span class="b-meta">直接填元，不用换算成分；填 0 表示禁止借款。</span></label>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${[1000,10000,50000,100000,1000000].map(v => `<button type="button" class="ghost" data-lc-yuan="${v}">¥${v.toLocaleString()}</button>`).join('')}</div>
    <label style="display:block;margin-top:16px;font-weight:700">个人日利率 %（留空跟随全局，当前生效 ${cfg.effective_rate_pct ?? ''}%）
      <input id="lcRate1295" type="number" min="0" step="0.01" value="${cfg.personal_rate_pct == null ? '' : cfg.personal_rate_pct}" style="display:block;width:100%;margin-top:6px;padding:12px;font-size:16px"></label>
    <label style="display:block;margin-top:14px;font-weight:700">个人每分钟利率 %（留空跟随全局，当前生效 ${cfg.effective_rate_per_minute_pct ?? ''}%，无上限）
      <input id="lcMinute169" type="number" min="0" step="0.01" value="${cfg.personal_rate_per_minute_pct == null ? '' : cfg.personal_rate_per_minute_pct}" style="display:block;width:100%;margin-top:6px;padding:12px;font-size:16px"></label>
    <label style="display:block;margin-top:14px;font-weight:700">个人借款期限（天，留空跟随全局，当前生效 ${cfg.effective_term_days ?? ''} 天）
      <input id="lcTerm1295" type="number" min="1" step="1" value="${cfg.personal_term_days == null ? '' : cfg.personal_term_days}" style="display:block;width:100%;margin-top:6px;padding:12px;font-size:16px"></label>
    <div id="lcSaved169" style="display:none;margin-top:16px;padding:14px;border-radius:12px;background:#e8f7ee;color:#116b3a;font-weight:800;font-size:16px;text-align:center"></div>
    <div style="display:flex;gap:10px;margin-top:14px"><button class="primary" id="lcSave1295" style="flex:1;padding:13px;font-size:16px">保存并立即生效</button><button class="ghost" id="lcCancel1295" style="flex:1;padding:13px">取消</button></div>
  </div>`;
  document.body.appendChild(wrap);
  const syncMode = () => { document.getElementById('lcYuanWrap1295').style.display = document.getElementById('lcMode1295').value === 'custom' ? '' : 'none'; };
  document.getElementById('lcMode1295').onchange = syncMode; syncMode();
  wrap.querySelectorAll('[data-lc-yuan]').forEach(b => b.onclick = () => { document.getElementById('lcMode1295').value = 'custom'; syncMode(); document.getElementById('lcYuan1295').value = b.dataset.lcYuan; });
  wrap.querySelectorAll('[data-lc-score]').forEach(b => b.onclick = () => { document.getElementById('lcScore168').value = b.dataset.lcScore; });
  document.getElementById('lcCancel1295').onclick = () => wrap.remove();
  wrap.addEventListener('click', e => { if (e.target === wrap) wrap.remove(); });
  document.getElementById('lcSave1295').onclick = async () => {
    const m = document.getElementById('lcMode1295').value;
    const yTxt = document.getElementById('lcYuan1295').value.trim();
    const y = Number(yTxt);
    if (m === 'custom' && (yTxt === '' || !Number.isFinite(y) || y < 0)) return aAlert('请填写信用额度金额（元），空着不会保存'); /* fix1297 空金额不再误存0 */
    const limit_cents = m === 'unlimited' ? -1 : m === 'default' ? null : Math.round(y * 100);
    const rateTxt = document.getElementById('lcRate1295').value.trim(), termTxt = document.getElementById('lcTerm1295').value.trim();
    const summary = m === 'unlimited' ? '无上限' : m === 'default' ? '跟随全站默认/邀请码' : '¥' + y.toFixed(2);
    const scoreTxt = document.getElementById('lcScore168').value.trim();
    const scoreVal = Math.round(Number(scoreTxt));
    const scoreChanged = scoreTxt !== '' && Number.isFinite(scoreVal) && scoreVal !== Number(d.credit_score);
    if (scoreTxt !== '' && (!Number.isFinite(scoreVal) || scoreVal < 0)) return aAlert('信誉分请填不小于0的整数，无上限');
    const scoreReason = document.getElementById('lcScoreReason168').value.trim();
    if (scoreChanged && !scoreReason) return aAlert('修改信誉分请填写定分原因（写审计）');
    if (!await aConfirm(`确认把 ${u.username || uid} 的信用额度改为「${summary}」${scoreChanged ? '，信誉分 ' + d.credit_score + ' → ' + scoreVal + ' 分' : ''}？保存后立即生效并通知用户。`)) return;
    const r = await afetch('/admin/api/users/' + uid + '/loan-config', { method: 'POST', body: { limit_cents, rate_pct: rateTxt === '' ? null : Number(rateTxt), rate_per_minute_pct: document.getElementById('lcMinute169').value.trim()===''?null:Number(document.getElementById('lcMinute169').value), term_days: termTxt === '' ? null : Number(termTxt) } });
    let scoreMsg = '';
    if (scoreChanged) {
      const sr = await afetch('/admin/api/users/' + uid + '/credit-score', { method: 'POST', body: { score: scoreVal, reason: scoreReason } });
      scoreMsg = '；信誉分 ' + sr.before + ' → ' + sr.credit_score + '，联动额度 ¥' + ((sr.credit_limit_cents || 0) / 100).toFixed(2);
    }
    const _sv=document.getElementById('lcSaved169');if(_sv){_sv.style.display='block';_sv.textContent='✓ 已保存并立即生效'+scoreMsg;_sv.scrollIntoView({behavior:'smooth',block:'center'});} const _sb=document.getElementById('lcSave1295');if(_sb){_sb.textContent='✓ 已保存';setTimeout(()=>{_sb.textContent='保存并立即生效';},3000);} toast('信用额度已保存：' + (r.credit_limit_info && r.credit_limit_info.unlimited ? '无上限' : '¥' + (((r.credit_limit_info || {}).limit_cents || 0) / 100).toFixed(2)) + scoreMsg);
    if (document.getElementById('drawerBody')) openUcDetail(uid);
  };
}
async function loanUnfreezeAdmin(uid) {
  if (!await aConfirm('解冻该用户的贷款冻结账户？（欠款仍在，只是不再冻结功能）')) return;
  await afetch('/admin/api/users/' + uid + '/loan-unfreeze', { method: 'POST', body: {} });
  toast('已解冻');
}

/* ---------- 炒股后台 ---------- */
async function tabStockAdm() {
  const r = await afetch('/admin/api/stock/settings');
  const s = r, Y = c => '¥' + (c / 100).toFixed(2);
  $('tabContent').innerHTML = `
  <h3>炒股后台（行情引擎：周期性 + 周种子，全站同价）</h3>
  <div class="cards"><div class="card"><div class="num">${s.total_stocks}</div><div class="lbl">股票总数</div></div>
  <div class="card"><div class="num">${s.week_seed}</div><div class="lbl">本周算法种子（每周自动轮换）</div></div></div>
  <div class="form-grid">
    <label>金池金额（分，默认 1 亿）<input id="stPool" type="number" value="${s.pool_cents}"></label>
    <label>默认涨跌停幅度 %（A股 10）<input id="stLimit" type="number" value="${s.limit_pct}"></label>
  </div>
  <button class="primary" id="stSave">保存</button>
  <h3 style="margin-top:22px;">涨跌参数（对全站所有人一致生效）</h3>
  <div class="toolbar"><input id="bzCode" placeholder="股票键 如 A:600519 或 SECTOR:科技" style="flex:1;">
  <input id="bzDrift" type="number" placeholder="每日漂移 万分比（正涨负跌）" style="width:180px;">
  <input id="bzLimit" type="number" placeholder="涨跌停%（0=默认）" style="width:140px;">
  <button class="primary" id="bzGo">设置参数</button></div>
  <p class="muted">参数只作用于整只股票或整个板块：同一时刻所有用户看到的价格完全一致。本后台没有、也不会有针对单个用户的价格或收益操纵入口。</p>
  <h4 style="margin:14px 0 6px;">个股参数</h4>
  <table><tr><th>标的</th><th>每日漂移</th><th>涨跌停</th><th>生效自</th><th>操作</th></tr>
  ${(s.biases || []).filter(b => !String(b.code).startsWith('SECTOR:')).map(b => `<tr><td><b>${esc(b.code)}</b></td><td>${b.drift_bp > 0 ? '助涨 +' : b.drift_bp < 0 ? '助跌 ' : ''}${b.drift_bp}</td><td>${b.limit_pct || '默认'}</td><td>${new Date(b.since).toLocaleString('zh-CN')}</td><td><button class="ghost small" data-xcarg1="${esc(encodeURIComponent(b.code || ''))}" onclick="bzDel(decodeURIComponent(this.dataset.xcarg1))">清除</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">暂无个股参数</td></tr>'}</table>
  <h4 style="margin:14px 0 6px;">板块参数</h4>
  <table><tr><th>标的</th><th>每日漂移</th><th>涨跌停</th><th>生效自</th><th>操作</th></tr>
  ${(s.biases || []).filter(b => String(b.code).startsWith('SECTOR:')).map(b => `<tr><td><b>${esc(b.code)}</b></td><td>${b.drift_bp > 0 ? '助涨 +' : b.drift_bp < 0 ? '助跌 ' : ''}${b.drift_bp}</td><td>${b.limit_pct || '默认'}</td><td>${new Date(b.since).toLocaleString('zh-CN')}</td><td><button class="ghost small" data-xcarg1="${esc(encodeURIComponent(b.code || ''))}" onclick="bzDel(decodeURIComponent(this.dataset.xcarg1))">清除</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">暂无板块参数</td></tr>'}</table>
  <h3 style="margin-top:22px;">按人预览股票盈亏</h3>
  <div class="toolbar"><input id="suId" type="number" placeholder="用户 ID"><button class="primary" id="suGo">查看持仓与盈亏</button></div>
  <div id="suBox"></div>`;
  $('stSave').onclick = async () => { await afetch('/admin/api/stock/settings', { method: 'POST', body: { pool_cents: Number($('stPool').value), limit_pct: Number($('stLimit').value) } }); toast('已保存'); };
  $('bzGo').onclick = async () => { await afetch('/admin/api/stock/bias', { method: 'POST', body: { code: $('bzCode').value, drift_bp: Number($('bzDrift').value || 0), limit_pct: Number($('bzLimit').value || 0) } }); toast('参数已设置'); tabStockAdm(); };
  $('suGo').onclick = async () => {
    const d = await afetch('/admin/api/stock/user/' + $('suId').value);
    const Y2 = c => '¥' + (c / 100).toFixed(2);
    $('suBox').innerHTML = d ? `<div class="card" style="padding:12px;">账户现金 ${d.account ? Y2(d.account.cash_cents) : '未开户'} · 负余额 ${d.account ? Y2(d.account.debt_cents) : 0} · 持仓总盈亏 <b style="color:${d.total_pnl_cents >= 0 ? '#e60012' : '#00a651'};">${Y2(d.total_pnl_cents)}</b>
    ${(d.holdings || []).map(h => `<div>· ${esc(h.name)} ${h.shares}股 现价 ${Y2(h.price_cents)} 盈亏 ${Y2(h.pnl_cents)}</div>`).join('')}</div>` : '查不到';
  };
}
async function bzDel(code) { await afetch('/admin/api/stock/bias/' + encodeURIComponent(code), { method: 'DELETE' }); tabStockAdm(); }
async function profileEditAdmin(uid) {
  const username = await aPrompt('新昵称（留空不改）', ''); if (username === null) return;
  const signature = await aPrompt('新签名（留空不改）', ''); if (signature === null) return;
  const region = await aPrompt('新地区（留空不改）', ''); if (region === null) return;
  const body = {};
  if (username) body.username = username;
  if (signature) body.signature = signature;
  if (region) body.region = region;
  if (!Object.keys(body).length) { if (await aConfirm('什么都没填。确定要重置他的头像为默认吗？')) body.reset_avatar = true; else return; }
  try { await afetch('/admin/api/users/' + uid + '/profile-edit', { method: 'POST', body }); toast('资料已修改'); } catch (e) { toast(e.message); }
}
async function customIdAdmin(uid) {
  const cid = await aPrompt('输入新的小聊号（4-20 位）'); if (!cid) return;
  try { await afetch('/admin/api/users/' + uid + '/profile-edit', { method: 'POST', body: { custom_id: cid } }); toast('小聊号已修改'); } catch (e) { toast(e.message); }
}
async function resetPayPwAdmin(uid) {
  if (!await aConfirm('重置他的支付密码？他下次用钱包时要重新设置')) return;
  await afetch('/admin/api/users/' + uid + '/reset-pay-password', { method: 'POST', body: {} });
  toast('支付密码已重置');
}
async function stockUserAdmin(uid) {
  switchTab('stockadm');
  setTimeout(async () => { const i = $('suId'); if (i) { i.value = uid; $('suGo').click(); } }, 350);
}

/* ---------- 安全中心 ---------- */
async function tabSecAdm() {
  const r = await afetch('/admin/api/security/overview');
  const s = r;
  $('tabContent').innerHTML = `
  <h3>安全中心</h3>
  <div class="cards">
    <div class="card"><div class="num">${s.locks.length}</div><div class="lbl">登录锁定账号（密码错 5 次）</div></div>
    <div class="card"><div class="num">${s.idem_count}</div><div class="lbl">钱包幂等拦截记录</div></div>
    <div class="card"><div class="num">${s.frozen_wallets}</div><div class="lbl">钱包被冻结用户</div></div>
    <div class="card"><div class="num">${s.frozen_loans}</div><div class="lbl">贷款逾期冻结用户</div></div>
  </div>
  <h3>登录锁定</h3>
  ${s.locks.map(l => `<div class="toolbar"><span>${esc(l.account)} · 错 ${l.fails} 次</span><button class="ghost small" data-xcarg1="${esc(encodeURIComponent(l.account || ''))}" onclick="unlockLoginAdm(decodeURIComponent(this.dataset.xcarg1))">解锁</button></div>`).join('') || '<div class="empty-tip">暂无锁定</div>'}
  <h3 style="margin-top:18px;">最近登录（含异地识别）</h3>
  <table><tr><th>用户</th><th>IP</th><th>设备</th><th>时间</th></tr>
  ${(s.recent_logins || []).map(l => `<tr><td>${esc(l.username || l.account || '')}</td><td>${esc(l.ip)}</td><td style="max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(l.ua || '')}</td><td>${new Date(l.created_at).toLocaleString('zh-CN')}</td></tr>`).join('')}</table>
  <div class="b-meta" style="margin-top:10px;">已上线的安全措施：密码 bcrypt 加密 · 登录爆破锁定 · 异地登录提醒 · 账本哈希链防篡改 · 笔记 AES-256 加密存储 · 钱包幂等防重复扣款 · 上传白名单+文件头校验 · 安全响应头（CSP/HSTS） · 全局限流 · JWT 令牌版本（强下线即失效）</div>`;
}
async function unlockLoginAdm(account) { await afetch('/admin/api/security/unlock-login', { method: 'POST', body: { account } }); toast('已解锁'); tabSecAdm(); }
/* ---------- 生活服务管理 ---------- */
async function tabLifeAdm() {
  const r = await afetch('/admin/api/life/overview');
  const s = r, Y = c => '¥' + (c / 100).toFixed(2);
  $('tabContent').innerHTML = `
  <h3>生活服务管理</h3>
  <div class="cards"><div class="card"><div class="num">${s.food_orders.c}</div><div class="lbl">外卖/团购订单数</div></div>
  <div class="card"><div class="num">${Y(s.food_orders.s)}</div><div class="lbl">外卖/团购成交额</div></div></div>
  <h3>‍ 任务市场</h3>
  ${(s.jobs || []).map(j => `<div class="toolbar"><span>#${j.id} ${esc(j.title)} · ${Y(j.reward_cents)} · ${j.status}</span>${['open', 'taken'].includes(j.status) ? `<button class="ghost small" onclick="jobCloseAdm(${j.id})">关闭并退款</button>` : ''}</div>`).join('') || '<div class="empty-tip">暂无</div>'}
  <h3>众筹</h3>
  ${(s.crowds || []).map(c => `<div class="toolbar"><span>${esc(c.title)} · 已筹 ${Y(c.raised_cents)}/${Y(c.goal_cents)} · ${c.status}</span>${c.status === 'open' ? `<button class="ghost small" onclick="crowdCloseAdm(${c.id})">关闭</button>` : ''}</div>`).join('') || '<div class="empty-tip">暂无</div>'}
  <h3>直播中</h3>
  ${(s.lives || []).map(l => `<div class="toolbar"><span>${esc(l.title)} · 热度 ${l.viewers}</span><button class="ghost small" onclick="liveCloseAdm(${l.id})">关停</button></div>`).join('') || '<div class="empty-tip">暂无直播</div>'}
  <h3>二手在售</h3>
  ${(s.idles || []).map(i => `<div class="toolbar"><span>${esc(i.name)} · ${Y(i.price_cents)}</span><button class="ghost small" onclick="idleOffAdm(${i.id})">下架</button></div>`).join('') || '<div class="empty-tip">暂无</div>'}`;
}
async function jobCloseAdm(id) { await afetch('/admin/api/jobs/' + id + '/close', { method: 'POST', body: {} }); toast('已关闭并退款'); tabLifeAdm(); }
async function crowdCloseAdm(id) { await afetch('/admin/api/crowd/' + id + '/close', { method: 'POST', body: {} }); toast('已关闭'); tabLifeAdm(); }
async function liveCloseAdm(id) { await afetch('/admin/api/live/' + id + '/close', { method: 'POST', body: {} }); toast('已关停'); tabLifeAdm(); }
async function idleOffAdm(id) { await afetch('/admin/api/idle/' + id + '/off', { method: 'POST', body: {} }); toast('已下架'); tabLifeAdm(); }

/* ---------- 安全运营中心 SOC ---------- */
async function tabSoc() {
  const r = await afetch('/admin/api/soc/overview');
  const s = r;
  $('tabContent').innerHTML = `
  <h3>安全运营中心（智能风控）</h3>
  <div class="cards">
    <div class="card"><div class="num">${s.risky_users.length}</div><div class="lbl">有风险分的用户</div></div>
    <div class="card"><div class="num">${s.log_chain.ok ? ' 完整' : ' 断裂@' + s.log_chain.bad_id}</div><div class="lbl">管理员日志哈希链（校验 ${s.log_chain.checked || 0} 条）</div></div>
  </div>
  <div class="b-meta">风控规则：登录失败 +6（每日上限 30）· 支付密码错 +10（上限 50）· 触发蜜罐 +25（上限 50）· 疑似诈骗举报 +3（上限 6）；正常转账/红包/消费不计分；风险分 ≥80 且近 7 天至少 2 类异常才自动冻结；每天衰减 10 分；站长账号豁免不计分不冻结。解封会同时清风险分，立即生效不会秒冻。</div>
  <h3 style="margin-top:16px;">🧊 钱包冻结管理</h3>
  <div class="toolbar"><input id="fzQ" placeholder="按账号 / 昵称 / 用户ID 搜索冻结用户" style="flex:1;min-width:180px;" onkeydown="if(event.key==='Enter')fzSearch()"><button class="ghost small" onclick="fzSearch()">搜索</button><button class="ghost small" onclick="document.getElementById('fzQ').value='';fzSearch()">看全部冻结</button></div>
  <div id="fzList">${fzRowsHtml(s.risky_users || [])}</div>
  <h3 style="margin-top:16px;">最近风控事件</h3>
  <table><tr><th>用户</th><th>事件</th><th>分值</th><th>说明</th><th>时间</th></tr>
  ${(s.events || []).map(e => `<tr><td>${esc(e.username || '')}</td><td>${esc(e.kind)}</td><td>${e.points}</td><td>${esc(e.detail || '')}</td><td>${new Date(e.created_at).toLocaleString('zh-CN')}</td></tr>`).join('')}</table>`;
}
function fzRowsHtml(rows) {
  if (!rows.length) return '<div class="empty-tip">暂无冻结/高风险用户，天下太平</div>';
  return rows.map(u => `<div class="toolbar" style="align-items:flex-start;"><span style="flex:1;min-width:200px;"><b>${esc(u.username)}</b>（${esc(u.account)} · ID ${u.id}${u.role === 'owner' ? ' · 站长' : ''}）· 风险分 <b style="color:${u.risk_score >= 80 ? '#e60012' : u.risk_score >= 40 ? '#e6a23c' : '#333'};">${u.risk_score}</b>
    ${u.wallet_frozen ? '<br>🧊 钱包已冻结' + (u.wallet_frozen_reason ? '：' + esc(u.wallet_frozen_reason) : '') + (u.wallet_frozen_at ? '（' + new Date(u.wallet_frozen_at).toLocaleString('zh-CN') + '）' : '') : ''}
    ${u.loan_frozen ? '<br>⛔ 贷款逾期冻结中' : ''}${u.credit_score != null && u.credit_score < 350 ? '<br>⚠️ 信誉分 ' + u.credit_score + ' &lt;350，支出冻结中' : ''}</span>
    <span style="display:flex;gap:6px;flex-wrap:wrap;"><button class="ghost small" onclick="socClear(${u.id})">解封钱包</button><button class="ghost small" onclick="socClearAll(${u.id})">全部解封</button>${u.loan_frozen ? `<button class="ghost small" onclick="loanUnfreezeAdmin(${u.id})">解冻贷款</button>` : ''}</span></div>`).join('');
}
async function fzSearch() {
  const q = (document.getElementById('fzQ') || {}).value || '';
  const r = await afetch('/admin/api/wallet-frozen?q=' + encodeURIComponent(q.trim()));
  const el = document.getElementById('fzList');
  if (el) el.innerHTML = fzRowsHtml((r && r.users) || []);
}
async function socClear(uid) { await afetch('/admin/api/soc/clear-risk', { method: 'POST', body: { user_id: uid } }); toast('已解封并清除风险分'); tabSoc(); }
async function socClearAll(uid) { await afetch('/admin/api/soc/clear-risk', { method: 'POST', body: { user_id: uid, all: true } }); toast('已全部解封（钱包+贷款+信誉）'); tabSoc(); }
async function resetLoginPwAdmin(uid) {
  const np = await aPrompt('为该用户设置新的登录密码（至少 8 位，含字母和数字）\n说明：密码在数据库里是单向加密存储的，后台任何人（包括你）都看不到明文，忘了只能这样重置；重置后他旧设备会被强制下线。');
  if (!np) return;
  try { await afetch('/admin/api/users/' + uid + '/reset-login-password', { method: 'POST', body: { new_password: np } }); toast('登录密码已重置'); } catch (e) { toast(e.message); }
}

/* 生活管理页追加：商家入驻审核 */
const _tabLifeAdm2 = tabLifeAdm;
tabLifeAdm = async function () {
  await _tabLifeAdm2();
  const r = await afetch('/admin/api/shops/pending');
  const pend = Array.isArray(r) ? r : [];
  const box = document.createElement('div');
  box.innerHTML = `<h3 style="margin-top:18px;">商家入驻待审核</h3>` + (pend.length ? pend.map(s => `<div class="toolbar"><span><b>${esc(s.name)}</b>（${esc(s.owner_name || '')}）· ${s.kind} · ${safeJsonArr(s.items).length} 件商品</span><span><button class="ghost small" onclick="shopReviewAdm(${s.id}, true)">通过上架</button> <button class="ghost small" onclick="shopReviewAdm(${s.id}, false)">拒绝</button></span></div>`).join('') : '<div class="empty-tip">暂无待审核</div>');
  $('tabContent').appendChild(box);
};
async function shopReviewAdm(id, approve) { await afetch('/admin/api/shops/' + id + '/review', { method: 'POST', body: { approve } }); toast(approve ? '已上架' : '已拒绝'); tabLifeAdm(); }

/* 站长二次验证 TOTP（安全中心追加） */
(function () {
  const _sec = tabSecAdm;
  tabSecAdm = async function () {
    await _sec();
    try {
      const st = await afetch('/admin/api/totp/status');
      const box = document.createElement('div');
      box.className = 'card';
      box.innerHTML = '<h3>站长二次验证（TOTP）</h3>' +
        (st.enabled
          ? '<p>状态：<b style="color:#22c55e;">已开启</b>，后台登录需输入验证器动态口令。</p><div class="row"><input id="totpOffCode" placeholder="输入当前动态口令" maxlength="6" style="max-width:180px;"><button class="danger" onclick="totpDisable()">关闭二次验证</button></div>'
          : '<p>状态：未开启。开启后，后台登录除了密码还要输入手机验证器（Google Authenticator / 微软验证器等）的 6 位动态口令，站长号被盗也进不来。</p><button class="primary" onclick="totpSetup()">生成密钥并开启</button><div id="totpSetupBox"></div>');
      $('tabContent').appendChild(box);
    } catch {}
  };
  window.totpSetup = async () => {
    const d = await afetch('/admin/api/totp/setup', { method: 'POST', body: {} });
    $('totpSetupBox').innerHTML = '<p style="margin-top:10px;">用验证器 App 手动添加密钥（或扫二维码添加）：</p>' +
      '<p><code style="font-size:15px; letter-spacing:1px;">' + d.secret + '</code></p>' +
      '<canvas id="totpQrCanvas" width="150" height="150" style="border-radius:8px;"></canvas>' +
      '<div class="row" style="margin-top:8px;"><input id="totpOnCode" placeholder="输入验证器上的 6 位口令" maxlength="6" style="max-width:180px;"><button class="primary" onclick="totpEnable()">确认开启</button></div>';
    drawTotpQr(d.otpauth);
  };
  // (R1) TOTP 二维码本地绘制：otpauth 含 TOTP 密钥，绝不能再发给第三方在线生成服务
  window.drawTotpQr = (text) => {
    try {
      const cv = document.getElementById('totpQrCanvas'); if (!cv || typeof window.qrcode !== 'function') return;
      const qr = window.qrcode(0, 'M'); qr.addData(String(text)); qr.make();
      const n = qr.getModuleCount(); const cell = Math.max(1, Math.floor(150 / n)); const real = cell * n;
      cv.width = real; cv.height = real;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, real, real);
      ctx.fillStyle = '#111';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(c * cell, r * cell, cell, cell);
    } catch {}
  };
  window.totpEnable = async () => {
    await afetch('/admin/api/totp/enable', { method: 'POST', body: { code: $('totpOnCode').value.trim() } });
    aAlert('二次验证已开启，下次登录需要动态口令');
    tabSecAdm();
  };
  window.totpDisable = async () => {
    await afetch('/admin/api/totp/disable', { method: 'POST', body: { code: $('totpOffCode').value.trim() } });
    aAlert('二次验证已关闭');
    tabSecAdm();
  };
})();

/* 应用锁管理（f22） */
async function appLockAdmin(uid) {
  const d = await afetch('/admin/api/users/' + uid + '/app-lock');
  if (!d.enabled) { aAlert('该用户未开启应用锁'); return; }
  if (!await aConfirm('强制关闭该用户的应用锁？（用户忘记 PIN 时用）')) return;
  await afetch('/admin/api/users/' + uid + '/app-lock-off', { method: 'POST', body: {} });
  aAlert('已强制关闭应用锁');
}

/* 粘贴查库箱：按用户 ID 查粘贴记录 */
let pasteLogUid = 0;
async function clearPasteLogs(uid) {
  if (!(await aConfirm('清空该用户的全部粘贴记录？'))) return;
  await afetch('/admin/api/paste-logs?user_id=' + uid, { method: 'DELETE' });
  aAlert('已清空'); tabPasteLogs();
}
async function tabPasteLogs() {
  const page = pageState.paste || 1;
  const qs = pasteLogUid ? `?user_id=${pasteLogUid}&page=${page}&size=20` : `?page=${page}&size=20`;
  const d = await afetch('/admin/api/paste-logs' + qs);
  $('tabContent').innerHTML = `<h2>粘贴查库箱</h2>
    <p class="b-meta">用户粘贴到聊天/动态输入框的文本会记录在这里（安全审计，已在隐私政策中披露）。输入用户 ID 只看某个人，留空看全部最新。</p>
    <div class="row"><input id="pasteUid" type="number" placeholder="用户 ID" value="${pasteLogUid || ''}" style="max-width:160px;">
    <button class="primary" onclick="pasteLogUid=Number($('pasteUid').value||0); pageState.paste=1; tabPasteLogs();">搜索</button>
    ${pasteLogUid ? `<button class="danger" onclick="clearPasteLogs(${pasteLogUid})">清空该用户记录</button>` : ''}</div>
    <table><tr><th>用户</th><th>粘贴内容</th><th>场景</th><th>时间</th></tr>
    ${d.rows.map(r => `<tr><td>${esc(r.username || '')}（#${r.user_id}）</td><td class="content-cell">${esc(r.content)}</td><td>${esc(r.scene || '')}</td><td>${fmtT(r.created_at)}</td></tr>`).join('') || '<tr><td colspan="4">暂无记录</td></tr>'}
    </table>${pagerHtml('paste', d.total, 20)}`;
}

/* 文件查档（f25）：全站文件聚合，按用户/关键词/分类查，可预览、下载、删除 */
let archUid = 0, archQ = '', archCat = '';
const ARCH_CATS = [['', '全部分类'], ['doc', '文档'], ['pdf', 'PDF'], ['sheet', '表格'], ['slide', '演示'], ['image', '图片'], ['video', '视频'], ['audio', '音频'], ['other', '其他']];
const archSize = n => !n ? '-' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
window._archRows = [];
async function tabFilesArch() {
  const page = pageState.arch || 1;
  const qs = `?page=${page}&size=20&user_id=${archUid || ''}&q=${encodeURIComponent(archQ)}&cat=${encodeURIComponent(archCat)}`;
  const d = await afetch('/admin/api/files-archive' + qs);
  window._archRows = d.rows;
  $('tabContent').innerHTML = `<h2>文件查档</h2>
    <p class="b-meta">全站聊天附件与上传文件统一档案：可按发送/参与用户 ID、文件名关键词、分类查；预览支持图片/PDF/音视频直嵌与文本、Office 提取；删除会同步清磁盘文件（无其他引用时）并记审计日志。</p>
    <div class="row"><input id="archUidIn" type="number" placeholder="用户 ID（可空）" value="${archUid || ''}" style="max-width:140px;">
    <input id="archQIn" placeholder="文件名关键词" value="${esc(archQ)}" style="max-width:200px;">
    <select id="archCatIn">${ARCH_CATS.map(([v, n]) => `<option value="${v}" ${v === archCat ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <button class="primary" onclick="archUid=Number($('archUidIn').value||0); archQ=$('archQIn').value.trim(); archCat=$('archCatIn').value; pageState.arch=1; tabFilesArch();">搜索</button></div>
    <table><tr><th>文件</th><th>分类</th><th>大小</th><th>发送者</th><th>来源</th><th>时间</th><th>操作</th></tr>
    ${d.rows.map((r, i) => `<tr><td class="content-cell">${esc(r.name)}${r.msg_type === 'live' ? ' <span style="color:#ff5c8a;">LIVE</span>' : ''}</td><td>${esc(r.cat)}</td><td>${archSize(r.size)}</td><td>${esc(r.from_name)}（#${r.from_id}）</td><td>${esc(r.source)}</td><td>${fmtT(r.created_at)}</td>
      <td style="white-space:nowrap;"><button onclick="archPreview(${i})">预览</button> <button onclick="archDownload(${i})">下载</button> <button class="danger" onclick="archDelete(${i})">删除</button></td></tr>`).join('') || '<tr><td colspan="7">暂无文件</td></tr>'}
    </table>${pagerHtml('arch', d.total, 20)}
    <div id="archPv"></div>`;
}
async function archPreview(i) {
  const r = window._archRows[i]; if (!r) return;
  const box = $('archPv');
  const head = `<div class="card"><h3> ${esc(r.name)}</h3><p class="b-meta">${archSize(r.size)} · ${esc(r.source)} · ${esc(r.from_name)} · ${fmtT(r.created_at)}</p>`;
  if (r.cat === 'image') box.innerHTML = head + `<img src="${esc(r.url)}" style="max-width:100%; border-radius:10px;">${r.video_url ? `<p class="b-meta">实况动态部分：</p><video src="${esc(r.video_url)}" controls style="max-width:100%;"></video>` : ''}</div>`;
  else if (r.cat === 'video') box.innerHTML = head + `<video src="${esc(r.url)}" controls style="max-width:100%;"></video></div>`;
  else if (r.cat === 'audio') box.innerHTML = head + `<audio src="${esc(r.url)}" controls style="width:100%;"></audio></div>`;
  else if (r.cat === 'pdf') box.innerHTML = head + `<iframe src="${esc(r.url)}" style="width:100%; height:560px; border:none; background:#fff;"></iframe></div>`;
  else if (['docx', 'xlsx', 'pptx'].includes(r.ext) || ['txt', 'md', 'json', 'js', 'ts', 'css', 'csv', 'log', 'ini', 'yaml', 'yml'].includes(r.ext)) {
    box.innerHTML = head + '<p class="b-meta">提取中…</p></div>';
    try {
      const isOffice = ['docx', 'xlsx', 'pptx'].includes(r.ext);
      const d = await afetch('/admin/api/files-archive/' + (isOffice ? 'office' : 'text') + '?url=' + encodeURIComponent(r.url));
      box.innerHTML = head + (d.error ? `<p> ${esc(d.error)}</p>` : `<pre style="white-space:pre-wrap; word-break:break-word; text-align:left; max-height:480px; overflow:auto;">${esc(d.text || '（无文本）')}</pre>${isOffice ? '<p class="b-meta">文本预览，完整格式请下载</p>' : ''}${d.truncated ? '<p class="b-meta">内容已截断</p>' : ''}`) + '</div>';
    } catch (e) { box.innerHTML = head + `<p> ${esc(e.message)}</p></div>`; }
  } else box.innerHTML = head + '<p>该格式暂不支持在线预览，请下载后打开。</p></div>';
  box.scrollIntoView({ behavior: 'smooth' });
}
async function archDownload(i) {
  const r = window._archRows[i]; if (!r) return;
  try {
    const resp = await fetch('/admin/api/files-archive/download?url=' + encodeURIComponent(r.url), { headers: { Authorization: 'Bearer ' + atoken } });
    if (!resp.ok) throw new Error('下载失败');
    const blob = await resp.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = r.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch (e) { aAlert(e.message); }
}
async function archDelete(i) {
  const r = window._archRows[i]; if (!r) return;
  if (!await aConfirm('删除该文件记录？' + (r.kind !== 'upload' ? '（对应聊天消息也会删除）' : '') + '无其他引用时磁盘原文件一并删除，此操作记审计日志。')) return;
  const d = await afetch(`/admin/api/files-archive?kind=${r.kind}&id=${r.msg_id}`, { method: 'DELETE' });
  aAlert(d.fileRemoved ? '已删除记录与磁盘文件' : '已删除记录（文件仍被其他消息引用，未删磁盘）');
  tabFilesArch();
}

/* ---------- f27 直播管理 ---------- */
async function liveRatioAdmin(uid) {
  const cut = await aPrompt('该主播的礼物抽成比例 %（如 50；留空 = 清除单人覆盖、用全局）');
  if (cut === null) return;
  const wd = await aPrompt('该用户的提现手续费比例 %（如 30；留空 = 清除单人覆盖、用全局）');
  if (wd === null) return;
  const body = {
    cut_bp: cut.trim() === '' ? null : Math.round(Number(cut) * 100),
    withdraw_bp: wd.trim() === '' ? null : Math.round(Number(wd) * 100),
  };
  if ((body.cut_bp !== null && !(body.cut_bp >= 0 && body.cut_bp <= 10000)) || (body.withdraw_bp !== null && !(body.withdraw_bp >= 0 && body.withdraw_bp <= 10000))) return aAlert('比例需在 0–100%');
  const d = await afetch('/admin/api/users/' + uid + '/live-ratio', { method: 'POST', body });
  aAlert('已保存：抽成 ' + (d.cut_bp === null ? '用全局' : d.cut_bp / 100 + '%') + ' · 提现手续费 ' + (d.withdraw_bp === null ? '用全局' : d.withdraw_bp / 100 + '%'));
}
async function tabLiveAdm() {
  const [set, rooms, rank, txns, logs] = await Promise.all([
    afetch('/admin/api/live-settings'), afetch('/admin/api/live/rooms'),
    afetch('/admin/api/live/earnings-rank'), afetch('/admin/api/live/txns?size=20'),
    afetch('/admin/api/live/mod-logs?size=20'),
  ]);
  const s = set || {};
  $('tabContent').innerHTML = `<h3>直播管理（站长绝对权限）</h3>
  <div class="card"><h4>比例设置</h4>
    <div class="b-meta" style="line-height:2;">
      点券兑换：¥1 = <input id="lvRate" type="number" value="${s.points_rate}" style="width:70px;">点券 ·
      平台抽成：<input id="lvCut" type="number" value="${s.live_cut_bp / 100}" style="width:70px;"> % ·
      提现手续费：<input id="lvWd" type="number" value="${s.live_withdraw_bp / 100}" style="width:70px;"> %
      <button class="primary" onclick="saveLiveSettings()">保存</button>
    </div>
    <div class="b-meta">单人覆盖在「用户中心 → 详情 →  直播比例」里设；直播权限（开播/进房/发言/送礼）在用户中心的功能开关里逐项封禁。</div>
  </div>
  <div class="card"><h4>在播房间（${(rooms || []).length}）</h4>
    ${(rooms || []).map(r => `<div class="board-item" style="display:flex; justify-content:space-between; align-items:center;">
      <span><b>${esc(r.title)}</b><div class="b-meta">主播 ${esc(r.host_name)}（ID ${r.host_id}）· 在线 ${r.online} · 累计礼物 ¥${(r.gift_cents / 100).toFixed(2)}（${r.gift_count} 笔）· 开播 ${new Date(r.started_at || r.created_at).toLocaleString('zh-CN')}</div></span>
      <span><button onclick="liveAdmKick(${r.id})">踢人</button> <button class="danger" onclick="liveAdmClose(${r.id})">强行关播</button></span></div>`).join('') || '<div class="empty-tip">暂无在播房间</div>'}
  </div>
  <div class="card"><h4>主播收益排行</h4>
    ${(rank || []).map((r, i) => `<div class="board-item">${i + 1}. ${esc(r.username)}（ID ${r.user_id}）· 累计收益 ¥${(r.total_cents / 100).toFixed(2)} · 待提现 ¥${(r.balance_cents / 100).toFixed(2)}</div>`).join('') || '<div class="empty-tip">暂无收益</div>'}
  </div>
  <div class="card"><h4>礼物流水（最近 ${(txns.rows || []).length} / 共 ${txns.total || 0}）</h4>
    <div class="b-meta" style="margin-bottom:6px;">按用户 ID 查：<input id="lvTxnUid" type="number" style="width:110px;" placeholder="用户 ID"> <button onclick="liveAdmTxns()">查询</button></div>
    <div id="lvTxnBox">${(txns.rows || []).map(t => `<div class="board-item">${esc(t.from_name)} → ${esc(t.host_name)}：${esc(t.gift_name)} ×${t.count} · 价值 ¥${(t.value_cents / 100).toFixed(2)}（抽成 ¥${(t.cut_cents / 100).toFixed(2)}）· 房间 #${t.room_id} <span class="b-meta">${new Date(t.created_at).toLocaleString('zh-CN')}</span></div>`).join('') || '<div class="empty-tip">暂无流水</div>'}</div>
  </div>
  <div class="card"><h4>房管操作日志（最近 20）</h4>
    ${(logs.rows || []).map(l => `<div class="board-item">${esc(l.actor_name)}（房管/主播）对 ${esc(l.target_name || '-')} 执行 ${esc(l.action)} · 频道主播 ${esc(l.host_name)} · 房间 #${l.room_id || '-'} <span class="b-meta">${new Date(l.created_at).toLocaleString('zh-CN')}</span></div>`).join('') || '<div class="empty-tip">暂无记录</div>'}
  </div>`;
}
async function saveLiveSettings() {
  const body = {
    points_rate: Number($('lvRate').value),
    live_cut_bp: Math.round(Number($('lvCut').value) * 100),
    live_withdraw_bp: Math.round(Number($('lvWd').value) * 100),
  };
  await afetch('/admin/api/live-settings', { method: 'POST', body });
  aAlert('比例已保存'); tabLiveAdm();
}
async function liveAdmClose(roomId) {
  if (!await aConfirm('强行关闭这个直播间？主播和观众都会被断开。')) return;
  await afetch('/admin/api/live/rooms/' + roomId + '/close', { method: 'POST', body: {} });
  aAlert('已关播'); tabLiveAdm();
}
async function liveAdmKick(roomId) {
  const uid = await aPrompt('输入要踢出并拉黑（本场）的观众用户 ID');
  if (!uid) return;
  await afetch('/admin/api/live/rooms/' + roomId + '/kick', { method: 'POST', body: { user_id: Number(uid) } });
  aAlert('已踢出并拉黑本场'); tabLiveAdm();
}
async function liveAdmTxns() {
  const uid = $('lvTxnUid').value;
  const d = await afetch('/admin/api/live/txns?size=20' + (uid ? '&user_id=' + uid : ''));
  $('lvTxnBox').innerHTML = (d.rows || []).map(t => `<div class="board-item">${esc(t.from_name)} → ${esc(t.host_name)}：${esc(t.gift_name)} ×${t.count} · 价值 ¥${(t.value_cents / 100).toFixed(2)}（抽成 ¥${(t.cut_cents / 100).toFixed(2)}）· 房间 #${t.room_id} <span class="b-meta">${new Date(t.created_at).toLocaleString('zh-CN')}</span></div>`).join('') || '<div class="empty-tip">暂无流水</div>';
}

/* ---------- f28 快刷管理 ---------- */
const KQ_MODE_NAME = { boost: '加热', limit: '限流', push_to: '定向', offline: '下架' };
async function tabKuaishuai() {
  const [set, ads, ctrls] = await Promise.all([
    afetch('/admin/api/kuaishuai/settings'), afetch('/admin/api/kuaishuai/ads'), afetch('/admin/api/kuaishuai/controls'),
  ]);
  const s = set || {};
  $('tabContent').innerHTML = `<h3>快刷管理（推流 / 广告 / 画质 / 时长）</h3>
  <div class="card"><h4>批量上传（23 轮：官方号发快刷 / 批量入库歌曲）</h4>
    <div class="b-meta" style="margin-bottom:8px;">批量视频以官方号发布到快刷（无官方号时回退管理员账号，响应会标明）；逐个文件可配文案，单个失败不连累整批。批量歌曲入音乐库，可逐个改歌名/歌手。</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
      <input type="file" id="f44Videos" accept="video/*" multiple>
      <button class="primary" onclick="f44Upload('videos')">上传视频到快刷</button>
      <input type="file" id="f44Songs" accept="audio/*" multiple>
      <button class="primary" onclick="f44Upload('songs')">上传歌曲到音乐库</button>
    </div>
    <div id="f44Rows" style="margin-top:8px;"></div>
    <div id="f44Result" class="b-meta" style="margin-top:6px;"></div>
  </div>
  <div class="card"><h4>全局设置</h4>
    <div class="b-meta" style="line-height:2.2;">
      默认画质：<select id="kqDefQ"><option value="original" ${s.kq_quality_default !== 'low' ? 'selected' : ''}>原画</option><option value="low" ${s.kq_quality_default === 'low' ? 'selected' : ''}>流畅</option></select>
      · 每日刷视频上限：<input id="kqLimit" type="number" min="0" max="1440" value="${s.kq_daily_limit_min || 0}" style="width:80px;">分钟（0=不限）
      <button class="primary" onclick="kqSaveSettings()">保存</button>
    </div>
    <div class="b-meta">单用户画质封顶：用户 ID <input id="kqCapUid" type="number" style="width:100px;">上限
      <select id="kqCapVal"><option value="low">仅流畅</option><option value="original">可原画</option><option value="">不限制（清除）</option></select>
      <button onclick="kqSetCap()">设置</button> · 创作者权限（禁发作品/禁评论/关闭被关注/强制关注）在「用户中心」里操作。</div>
  </div>
  <div class="card"><h4>广告投放（刷视频时会按频率插入，带「广告」角标）</h4>
    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px;">
      <input id="kqAdTitle" placeholder="广告标题" style="flex:1; min-width:140px;">
      <input id="kqAdMedia" placeholder="视频地址 /uploads/video/xx.mp4" style="flex:1; min-width:180px;">
      <input id="kqAdCover" placeholder="封面图（可选）" style="width:150px;">
      <select id="kqAdType"><option value="shop">跳商城商品</option><option value="membership">跳会员页</option><option value="loan">跳贷款</option><option value="moment">跳动态</option><option value="url">跳链接</option></select>
      <input id="kqAdTarget" placeholder="目标（商品ID/动态ID/URL）" style="width:150px;">
      <input id="kqAdFreq" type="number" value="8" min="3" max="50" style="width:70px;" title="每 N 条插 1 条">
      <button class="primary" onclick="kqAddAd()">新增广告</button>
    </div>
    ${(ads || []).map(a => `<div class="board-item" style="display:flex; justify-content:space-between; align-items:center;">
      <span><b>${esc(a.title)}</b> <span class="b-meta">每 ${a.freq} 条插 1 · ${esc(a.link_type)} → ${esc(a.link_target || '-')} · ${a.enabled ? ' 启用' : ' 停用'}</span>
      <div class="b-meta">${esc(a.media_url || '')}</div></span>
      <span><button onclick="kqToggleAd(${a.id}, ${a.enabled ? 0 : 1})">${a.enabled ? '停用' : '启用'}</button> <button class="danger" onclick="kqDelAd(${a.id})">删除</button></span></div>`).join('') || '<div class="empty-tip">暂无广告</div>'}
  </div>
  <div class="card"><h4>推流控制（加热 ×5 / 限流 ×0.1 / 定向给某人 / 下架）</h4>
    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px;">
      <select id="kqCtlScope"><option value="work">作品</option><option value="author">作者</option></select>
      <input id="kqCtlTarget" type="number" placeholder="作品ID / 作者ID" style="width:130px;">
      <select id="kqCtlMode"><option value="boost">加热</option><option value="limit">限流</option><option value="push_to">定向推荐</option><option value="offline">下架</option></select>
      <input id="kqCtlPush" type="number" placeholder="定向给用户ID（定向时填）" style="width:170px;">
      <input id="kqCtlDays" type="number" placeholder="有效天数（0=永久）" style="width:130px;">
      <button class="primary" onclick="kqAddControl()">添加控制</button>
    </div>
    ${(ctrls || []).map(c => `<div class="board-item" style="display:flex; justify-content:space-between; align-items:center;">
      <span>${KQ_MODE_NAME[c.mode] || c.mode} · ${c.scope === 'author' ? '作者' : '作品'} #${c.target_id}（${esc(c.target_name || '')}）${c.mode === 'push_to' ? ' → 用户 #' + c.push_to_user : ''}${c.weight ? ' · 权重 ' + c.weight : ''}
      <span class="b-meta">${c.expires_at ? '到期 ' + new Date(c.expires_at).toLocaleString('zh-CN') : '永久'} · ${new Date(c.created_at).toLocaleString('zh-CN')}</span></span>
      <button class="danger" onclick="kqDelControl(${c.id})">撤销</button></div>`).join('') || '<div class="empty-tip">暂无推流控制</div>'}
  </div>
  <div class="card"><h4>作品管理（真实播放量）</h4>
    <div style="margin-bottom:8px;"><input id="kqWorkQ" placeholder="按关键词 / 作者名 / 作品ID / 作者ID 搜索" style="width:280px;"> <button class="primary" onclick="kqSearchWorks()">搜索</button></div>
    <div id="kqWorkBox"><div class="empty-tip">输入关键词搜索，或直接点搜索看最新作品</div></div>
  </div>
  <div class="card"><h4>推荐管理（算法只改排序，计数永远来自真实行为）</h4>
    <div id="kqRecBox"><div class="empty-tip">加载中…</div></div>
    <div style="margin-top:10px; display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
      <span class="b-meta">用户兴趣画像：</span>
      <input id="kqRecUid" type="number" placeholder="用户 ID" style="width:110px;">
      <button onclick="kqRecProfile()">查看画像</button>
    </div>
    <div id="kqRecProfileBox" style="margin-top:8px;"></div>
    <div class="b-meta" style="margin-top:8px;">置顶/下架在上方「作品管理」每条作品右侧操作： 置顶进推荐池、 下架出推荐池、↩ 恢复。</div>
  </div>`;
  kqSearchWorks();
  kqRecLoad();
}
async function kqRecLoad() {
  const box = $('kqRecBox'); if (!box) return;
  const d = await afetch('/admin/api/kuaishuai/rec-settings');
  if (!d || !d.defs) { box.innerHTML = '<div class="empty-tip">加载失败</div>'; return; }
  box.innerHTML = (d.ffmpeg === false ? '<div style="background:#fef2f2; border:1px solid #fecaca; color:#b91c1c; border-radius:10px; padding:10px 12px; margin-bottom:10px;"> <b>服务器未安装 ffmpeg</b>：视频转码已降级为原样直存（无 480p/720p 分级画质）。请在服务器执行 <code>apt-get install -y ffmpeg</code>后重启服务即可自动启用转码。</div>' : d.ffmpeg === true ? '<div class="b-meta" style="margin-bottom:8px;"> ffmpeg 已就绪：视频按发布者等级转码（普通 480p / VIP 720p 低码率 / SVIP 720p 高码率，全员硬顶 720p）</div>' : '')
    + d.defs.map(f => `<div style="display:flex; align-items:center; gap:8px; margin:6px 0;">
    <span style="width:190px; font-size:13px;">${esc(f.label)}</span>
    <input type="range" min="${f.min}" max="${f.max}" step="${f.max <= 1 ? 0.05 : 0.5}" value="${d.values[f.key]}" id="kqRec_${f.key}" data-xcarg1="${esc(f.key)}" oninput="document.getElementById('kqRecV_'+this.dataset.xcarg1).textContent=this.value" style="flex:1;">
    <b id="kqRecV_${f.key}" style="width:44px; text-align:right;">${d.values[f.key]}</b>
  </div>`).join('') + '<button class="primary" onclick="kqRecSave()" style="margin-top:6px;">保存权重（立即生效）</button>'
    + `<div style="margin-top:14px; border-top:1px solid rgba(20,30,60,.08); padding-top:10px;"><b>原画发布白名单</b><div class="b-meta">名单内的用户发布视频保留原始分辨率（不受 720p 硬顶限制），其余用户按等级转码。填用户 ID，逗号分隔。</div>
      <div style="display:flex; gap:6px; margin-top:6px;"><input id="kqOrigWl" placeholder="如：1, 25, 108" value="${(d.orig_whitelist || []).join(', ')}" style="flex:1;"><button class="ghost" onclick="kqOrigSave()">保存白名单</button></div></div>`
    + `<div style="margin-top:14px; border-top:1px solid rgba(20,30,60,.08); padding-top:10px;"><b>视频上传压缩</b><div class="b-meta">开启（默认）：用户上传视频走转码管线，最高 1080p（超过压到 1080p、以内保持），另出 720p/480p 分级档。关闭：新上传视频不转码、保存原文件。</div>
      <div style="display:flex; gap:6px; margin-top:6px; align-items:center;"><span id="kqVcState">${d.video_compress_on ? '当前：已开启' : '当前：已关闭'}</span><button class="ghost" onclick="kqVideoCompressSave(${d.video_compress_on ? 'false' : 'true'})">${d.video_compress_on ? '关闭压缩' : '开启压缩'}</button></div></div>`;
}
async function kqVideoCompressSave(on) {
  const d = await afetch('/admin/api/kuaishuai/video-compress', { method: 'POST', body: { on } });
  aAlert((d && d.msg) || '已保存');
  kqRecLoad();
}
async function kqOrigSave() {
  const ids = ($('kqOrigWl').value || '').split(/[,，\s]+/).map(Number).filter(x => x > 0);
  await afetch('/admin/api/kuaishuai/orig-whitelist', { method: 'POST', body: { ids } });
  aAlert('原画白名单已保存（' + ids.length + ' 人）');
}
async function kqRecSave() {
  const d = await afetch('/admin/api/kuaishuai/rec-settings');
  const body = {};
  (d.defs || []).forEach(f => { const el = $('kqRec_' + f.key); if (el) body[f.key] = Number(el.value); });
  await afetch('/admin/api/kuaishuai/rec-settings', { method: 'POST', body });
  aAlert('推荐权重已保存，feed 立即按新权重排序');
}
async function kqRecProfile() {
  const uid = Number($('kqRecUid').value || 0);
  const box = $('kqRecProfileBox');
  if (!uid) return aAlert('先填用户 ID');
  const d = await afetch('/admin/api/kuaishuai/rec-profile?uid=' + uid);
  if (!d || d.code) { box.innerHTML = '<div class="empty-tip">' + esc((d && d.msg) || '查询失败') + '</div>'; return; }
  const s = d.stats || {};
  box.innerHTML = `<div class="board-item"><b>${esc(d.username || '')}</b>（ID ${d.user_id}）的兴趣画像
    <div class="b-meta">注册兴趣：${(d.registered_interests || []).join('、') || '未填'}</div>
    <div class="b-meta">行为兴趣标签：${(d.top_tags || []).map(t => esc(t.tag) + '×' + t.score).join(' · ') || '暂无（冷启动按热度+注册兴趣推荐）'}</div>
    <div class="b-meta">偏好作者：${(d.top_authors || []).map(a => esc(a.username) + '×' + a.score).join(' · ') || '暂无'}</div>
    <div class="b-meta">行为统计：观看 ${s.watches || 0} · 完播 ${s.completes || 0} · 点赞 ${s.likes || 0} · 评论 ${s.comments || 0} · 分享 ${s.shares || 0} · 平均停留 ${(s.avg_watch_ms / 1000 || 0).toFixed(1)} 秒</div></div>`;
}
async function kqRecPin(workId, action) {
  let days = 0;
  if (action === 'pin') { const v = await aPrompt('置顶进推荐池几天？', '3'); if (v === null) return; days = Number(v) || 3; }
  await afetch('/admin/api/kuaishuai/rec-pin', { method: 'POST', body: { moment_id: workId, action, days } });
  aAlert('已执行：' + ({ pin: '置顶', unpin: '取消置顶', remove: '下架出推荐池', restore: '恢复进推荐池' }[action] || action));
  kqSearchWorks();
}
async function kqSaveSettings() {
  await afetch('/admin/api/kuaishuai/settings', { method: 'POST', body: { kq_quality_default: $('kqDefQ').value, kq_daily_limit_min: Number($('kqLimit').value || 0) } });
  aAlert('快刷设置已保存');
}
async function kqSetCap() {
  const uid = Number($('kqCapUid').value);
  if (!uid) return aAlert('先填用户 ID');
  await afetch('/admin/api/users/' + uid + '/kq-quality', { method: 'POST', body: { max: $('kqCapVal').value } });
  aAlert('已设置用户 #' + uid + ' 的画质上限');
}
async function kqAddAd() {
  const body = { title: $('kqAdTitle').value.trim(), media_url: $('kqAdMedia').value.trim(), cover_url: $('kqAdCover').value.trim(), link_type: $('kqAdType').value, link_target: $('kqAdTarget').value.trim(), freq: Number($('kqAdFreq').value || 8) };
  if (!body.title) return aAlert('广告标题不能为空');
  await afetch('/admin/api/kuaishuai/ads', { method: 'POST', body });
  tabKuaishuai();
}
async function kqToggleAd(id, enabled) { await afetch('/admin/api/kuaishuai/ads/' + id, { method: 'PUT', body: { enabled } }); tabKuaishuai(); }
async function kqDelAd(id) { if (!await aConfirm('删除这条广告？')) return; await afetch('/admin/api/kuaishuai/ads/' + id, { method: 'DELETE' }); tabKuaishuai(); }
async function kqAddControl() {
  const body = { scope: $('kqCtlScope').value, target_id: Number($('kqCtlTarget').value), mode: $('kqCtlMode').value, push_to_user: Number($('kqCtlPush').value || 0), days: Number($('kqCtlDays').value || 0) };
  if (!body.target_id) return aAlert('先填作品ID / 作者ID');
  if (body.mode === 'push_to' && !body.push_to_user) return aAlert('定向推荐要填目标用户 ID');
  await afetch('/admin/api/kuaishuai/controls', { method: 'POST', body });
  tabKuaishuai();
}
async function kqDelControl(id) { await afetch('/admin/api/kuaishuai/controls/' + id, { method: 'DELETE' }); tabKuaishuai(); }
async function kqSearchWorks() {
  const q = $('kqWorkQ') ? $('kqWorkQ').value.trim() : '';
  const d = await afetch('/admin/api/kuaishuai/works?q=' + encodeURIComponent(q));
  $('kqWorkBox').innerHTML = (d || []).map(w => `<div class="board-item" style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
    <span style="flex:1;"><b>#${w.id}</b> ${esc(String(w.content || '').slice(0, 40))}<div class="b-meta">作者 ${esc(w.username)}（ID ${w.user_id}）· ▶ ${w.plays} ·  ${w.likes} · ${new Date(w.created_at).toLocaleString('zh-CN')}${(w.controls || []).length ? ' · 当前：' + w.controls.map(c => KQ_MODE_NAME[c.mode] || c.mode).join('、') : ''}</div></span>
    <span style="white-space:nowrap;">
      <button onclick="kqWorkCtl(${w.id}, 'boost')">加热</button>
      <button onclick="kqWorkCtl(${w.id}, 'limit')">限流</button>
      <button onclick="kqWorkPush(${w.id})">定向</button>
      <button onclick="kqRecPin(${w.id}, 'pin')">置顶</button>
      <button onclick="kqRecPin(${w.id}, 'unpin')">取消置顶</button>
      <button class="danger" onclick="kqRecPin(${w.id}, 'remove')">下架</button>
      <button onclick="kqRecPin(${w.id}, 'restore')">↩ 恢复</button>
    </span></div>`).join('') || '<div class="empty-tip">没有找到视频作品</div>';
}
async function kqWorkCtl(workId, mode) {
  await afetch('/admin/api/kuaishuai/controls', { method: 'POST', body: { scope: 'work', target_id: workId, mode } });
  aAlert('已对作品 #' + workId + ' 执行：' + (KQ_MODE_NAME[mode] || mode));
  kqSearchWorks();
}
async function kqWorkPush(workId) {
  const uid = await aPrompt('把作品 #' + workId + ' 定向推荐给哪个用户？填用户 ID');
  if (!uid) return;
  await afetch('/admin/api/kuaishuai/controls', { method: 'POST', body: { scope: 'work', target_id: workId, mode: 'push_to', push_to_user: Number(uid) } });
  aAlert('已定向推荐');
  kqSearchWorks();
}
async function forceFollowAdmin(uid) {
  const s = await aPrompt('让用户 #' + uid + ' 强制关注哪些人？填用户 ID，多个用逗号隔开（真实建立关注关系，对方粉丝数会 +1）');
  if (!s) return;
  const targets = s.split(/[,，\s]+/).map(Number).filter(Boolean);
  if (!targets.length) return aAlert('没有有效的用户 ID');
  const d = await afetch('/admin/api/users/' + uid + '/force-follow', { method: 'POST', body: { targets } });
  aAlert('已安排：新增 ' + (d.added || 0) + ' 条关注');
}
async function forceFollowListAdmin(uid) {
  const d = await afetch('/admin/api/users/' + uid + '/force-follows');
  const rows = Array.isArray(d) ? d : [];
  if (rows.length) aShowText('后台安排的关注', rows.map(r => '→ ' + (r.target_name || '') + '（ID ' + r.target_id + '）' + (r.still_following ? '' : '［已取关］')).join('\n')); else aAlert('暂无后台安排的关注');
}

/* ---------- f29：彩票管理 / 存储水位 / 单用户存储配额 ---------- */
const fmtYuan29 = c => '¥' + (Number(c || 0) / 100).toFixed(2);
async function storageQuotaAdmin(uid) {
  const u = await afetch('/admin/api/users/' + uid);
  const cur = u.storage_quota_override;
  const mb = await aPrompt('该用户的存储配额（MB）' + (cur === null || cur === undefined ? '：当前用默认（按会员等级）' : '：当前单独设置为 ' + (cur / 1048576).toFixed(1) + ' MB') + '\n留空 = 清除单独设置、恢复默认', cur === null || cur === undefined ? '' : String(cur / 1048576));
  if (mb === null) return;
  const quota_bytes = mb.trim() === '' ? null : Math.round(Number(mb) * 1048576);
  if (quota_bytes !== null && !(quota_bytes >= 0)) return aAlert('数值不合法');
  await afetch('/admin/api/users/' + uid + '/storage-quota', { method: 'POST', body: { quota_bytes } });
  aAlert('已保存：' + (quota_bytes === null ? '恢复默认配额' : '配额 = ' + (quota_bytes / 1048576).toFixed(1) + ' MB'));
}

async function tabLottery() {
  const s = await afetch('/admin/api/lottery/config');
  const cfg = s;
  const st = await afetch('/admin/api/lottery/stats');
  const stats = st || {};
  const prizeInputs = (game) => [1, 2, 3, 4, 5].map(i =>
    `<label style="font-size:12.5px;">${i}等奖(分)<br><input id="lzP_${game}_${i}" type="number" min="0" value="${cfg.games[game].prizes[i]}" style="width:110px;"></label>`).join('');
  const drawRows = (stats.draws || []).map(d => `<tr><td>${d.id}</td><td>${{ daletou: '大乐透', shuangseqiu: '双色球' }[d.type] || d.type}</td><td>${d.period}</td><td style="font-size:12px;">${d.numbers_text || ''}</td><td>${d.auto ? '自动' : '手动'}</td><td>${fmtT(d.drawn_at)}</td></tr>`).join('');
  $('tabContent').innerHTML = `<h2>彩票管理（全站统一规则）</h2>
  <div class="cards">
    <div class="card"><b>${fmtYuan29(cfg.pool_cents)}</b><span>奖池余额</span></div>
    <div class="card"><b>${stats.today ? stats.today.tickets : 0}</b><span>今日卖票</span></div>
    <div class="card"><b>${fmtYuan29(stats.today ? stats.today.sales_cents : 0)}</b><span>今日销售额</span></div>
    <div class="card"><b>${stats.total ? stats.total.tickets : 0}</b><span>累计卖票</span></div>
    <div class="card"><b>${fmtYuan29(stats.paid_out_cents || 0)}</b><span>已派奖（毛奖金）</span></div>
    <div class="card"><b>${stats.unclaimed ? stats.unclaimed.count : 0} / ${fmtYuan29(stats.unclaimed ? stats.unclaimed.sum_cents : 0)}</b><span>待领奖（张/额）</span></div>
  </div>
  <div class="card">
    <h3>奖池注资 / 扣减</h3>
    <div class="row">
      <input id="lzPoolAmt" type="number" placeholder="金额（分，正=注资，负=扣减）" style="width:220px;">
      <button class="primary" onclick="lzPoolAdd29()">提交</button>
      <span class="muted">注资/扣减都会写入审计日志；奖池最低为 0。</span>
    </div>
  </div>
  <div class="card">
    <h3>基础配置</h3>
    <div class="row">
      <label style="display:inline-flex;align-items:center;gap:7px;"><input id="lzEnabled" type="checkbox" class="sw" ${cfg.enabled ? 'checked' : ''}>彩票总开关</label>
      <label>票价(分) <input id="lzPrice" type="number" min="1" value="${cfg.price_cents}" style="width:100px;"></label>
      <label>每日上限(张) <input id="lzDailyLimit" type="number" min="0" value="${cfg.daily_limit}" style="width:90px;"></label>
      <label>全站统一税率(基点,2000=20%，彩票/转账/拍卖共用) <input id="lzTaxBp" type="number" min="0" max="10000" value="${cfg.tax_bp}" style="width:110px;"></label>
    </div>
    <div class="row" style="margin-top:8px;">
      <label>奖池金额(分，直接设定) <input id="lzPoolCents" type="number" min="0" max="100000000" value="${cfg.pool_cents}" style="width:130px;"></label>
      <label>最高奖封顶(分，硬顶 ¥1,000,000) <input id="lzMaxPrize" type="number" min="100" max="100000000" value="${cfg.max_prize_cents}" style="width:130px;"></label>
      <label>中奖率提升(基点，1000=+10%，全站统一并在购票页公示) <input id="lzWinBoost" type="number" min="0" max="5000" value="${cfg.win_boost_bp}" style="width:110px;"></label>
    </div>
    <div class="row" style="margin-top:8px;">
      <label>彩票保证金余额上限(分,0=不限) <input id="lzMarginMax" type="number" min="0" value="${cfg.margin_max_cents || 0}" style="width:130px;"></label>
      <label>单次充值保证金上限(分,0=不限) <input id="lzMarginSingleMax" type="number" min="0" value="${cfg.margin_deposit_single_max_cents || 0}" style="width:130px;"></label>
      <span class="muted">保证金为独立科目（与股票保证金隔离）：充值验密、购票秒扣、中奖税后入保证金。当前保证金总余额 ${stats.margin ? fmtYuan29(stats.margin.total_balance_cents) : '—'} · 流水 ${stats.margin ? stats.margin.ledger_rows : 0} 条</span>
    </div>
    <p class="muted">中奖率是全站统一参数：对所有人同一套概率并在页面公示，系统不支持、也不会按单个用户调整中奖概率。</p>
    <h3 style="margin-top:14px;">大乐透式 <label style="font-weight:400;"><input id="lzOn_daletou" type="checkbox" class="sw" ${cfg.games.daletou.on ? 'checked' : ''}>开启</label></h3>
    <div class="row">${prizeInputs('daletou')}</div>
    <h3 style="margin-top:14px;">双色球式 <label style="font-weight:400;"><input id="lzOn_shuangseqiu" type="checkbox" class="sw" ${cfg.games.shuangseqiu.on ? 'checked' : ''}>开启</label></h3>
    <div class="row">${prizeInputs('shuangseqiu')}</div>
    <h3 style="margin-top:14px;">刮刮乐 <label style="font-weight:400;"><input id="lzOn_guaguale" type="checkbox" class="sw" ${cfg.games.guaguale.on ? 'checked' : ''}>开启</label></h3>
    <div class="row">${prizeInputs('guaguale')}</div>
    <p class="muted">刮刮乐概率（公示固定）：1等 0.01% · 2等 0.1% · 3等 1% · 4等 5% · 5等 15%，其余未中。会员加成（VIP +5% / SVIP +10%）与普通用户最高三等奖为固定明规则，不在此修改。</p>
    <div class="row"><button class="primary" onclick="lzSaveCfg29()">保存配置</button></div>
  </div>
  <div class="card">
    <h3>手动开奖（测试/补开；不填号码 = 真随机）</h3>
    <div class="row">
      <select id="lzDrawType"><option value="daletou">大乐透</option><option value="shuangseqiu">双色球</option></select>
      <input id="lzDrawNums" placeholder='可选 JSON，如 {"front":[1,2,3,4,5],"back":[1,2]}' style="width:330px;">
      <button class="primary" onclick="lzDraw29()">立即开奖</button>
    </div>
    <table><tr><th>ID</th><th>玩法</th><th>期号</th><th>开奖号码</th><th>方式</th><th>时间</th></tr>${drawRows || '<tr><td colspan="6" class="muted">暂无开奖记录</td></tr>'}</table>
  </div>
  <div class="card">
    <h3>彩票保证金流水查询（独立科目审计）</h3>
    <div class="row"><input id="lzMarginUid" type="number" placeholder="用户 ID（留空=全部）" style="width:170px;">
      <select id="lzMarginType"><option value="">全部类型</option><option value="deposit">充值</option><option value="withdraw">提回</option><option value="buy">秒购</option><option value="prize">中奖入账</option></select>
      <button onclick="lzMarginLedger29()">查询</button></div>
    <div id="lzMarginBox" style="margin-top:8px;"></div>
  </div>
  <div class="card">
    <h3>中奖记录查询</h3>
    <div class="row"><input id="lzWinUid" type="number" placeholder="用户 ID（留空=全部）" style="width:170px;"><button onclick="lzWins29()">查询</button></div>
    <div id="lzWinsBox" style="margin-top:8px;"></div>
  </div>`;
}
async function lzPoolAdd29() {
  const amount = Math.floor(Number($('lzPoolAmt').value));
  if (!amount) return aAlert('请填金额（分）');
  const d = await afetch('/admin/api/lottery/pool-add', { method: 'POST', body: { amount_cents: amount } });
  aAlert('完成，当前奖池：' + fmtYuan29(d.pool_cents));
  tabLottery();
}
async function lzSaveCfg29() {
  const prizes = g => { const o = {}; for (let i = 1; i <= 5; i++) o[i] = Math.max(0, Math.floor(Number($('lzP_' + g + '_' + i).value) || 0)); return o; };
  const body = {
    enabled: $('lzEnabled').checked ? 1 : 0,
    price_cents: Math.max(1, Math.floor(Number($('lzPrice').value) || 200)),
    daily_limit: Math.max(0, Math.floor(Number($('lzDailyLimit').value) || 0)),
    tax_bp: Math.max(0, Math.min(10000, Math.floor(Number($('lzTaxBp').value) || 0))),
    margin_max_cents: Math.max(0, Math.floor(Number($('lzMarginMax').value) || 0)),
    margin_deposit_single_max_cents: Math.max(0, Math.floor(Number($('lzMarginSingleMax').value) || 0)),
    pool_cents: Math.max(0, Math.min(100000000, Math.floor(Number($('lzPoolCents').value) || 0))),
    max_prize_cents: Math.max(100, Math.min(100000000, Math.floor(Number($('lzMaxPrize').value) || 100000000))),
    win_boost_bp: Math.max(0, Math.min(5000, Math.floor(Number($('lzWinBoost').value) || 0))),
    games: {
      daletou: { on: $('lzOn_daletou').checked ? 1 : 0, prizes: prizes('daletou') },
      shuangseqiu: { on: $('lzOn_shuangseqiu').checked ? 1 : 0, prizes: prizes('shuangseqiu') },
      guaguale: { on: $('lzOn_guaguale').checked ? 1 : 0, prizes: prizes('guaguale') },
    },
  };
  await afetch('/admin/api/lottery/config', { method: 'POST', body });
  aAlert('彩票配置已保存');
  tabLottery();
}
async function lzDraw29() {
  const type = $('lzDrawType').value;
  const raw = $('lzDrawNums').value.trim();
  let numbers;
  if (raw) { try { numbers = JSON.parse(raw); } catch { return aAlert('号码 JSON 格式不对'); } }
  const d = await afetch('/admin/api/lottery/draw', { method: 'POST', body: { type, numbers } });
  aAlert('开奖完成：' + d.period + ' 期 · 结算 ' + d.settled.tickets + ' 张 · 中奖 ' + d.settled.winners + ' 张 · 派奖 ' + fmtYuan29(d.settled.paid_cents));
  tabLottery();
}
async function lzWins29() {
  const uid = $('lzWinUid').value.trim();
  const d = await afetch('/admin/api/lottery/wins?size=20' + (uid ? '&user_id=' + encodeURIComponent(uid) : ''));
  const rows = (d.rows || []).map(t => `<tr><td>${t.id}</td><td>${t.user_id}${t.username ? '（' + t.username + '）' : ''}</td><td>${{ daletou: '大乐透', shuangseqiu: '双色球', guaguale: '刮刮乐' }[t.type] || t.type}</td><td>${t.period}</td><td>${t.tier} 等${t.capped ? '（按三等发放）' : ''}${t.reduced ? '（奖池折算）' : ''}</td><td>${fmtYuan29(t.prize_cents)}</td><td>${fmtYuan29(t.tax_cents || 0)}</td><td>${t.status === 'claimed' ? '已领' : '待领'}</td><td>${fmtT(t.created_at)}</td></tr>`).join('');
  $('lzWinsBox').innerHTML = `<p class="muted">共 ${d.total} 条</p><table><tr><th>票ID</th><th>用户</th><th>玩法</th><th>期号</th><th>奖级</th><th>奖金</th><th>税</th><th>状态</th><th>购票时间</th></tr>${rows || '<tr><td colspan="9" class="muted">无中奖记录</td></tr>'}</table>`;
}
async function lzMarginLedger29() {
  const uid = $('lzMarginUid').value.trim();
  const type = $('lzMarginType').value;
  const d = await afetch('/admin/api/lottery/margin-ledger?size=30' + (uid ? '&user_id=' + encodeURIComponent(uid) : '') + (type ? '&type=' + encodeURIComponent(type) : ''));
  const names = { deposit: '充值', withdraw: '提回', buy: '秒购', buy_wallet: '钱包直付', prize: '中奖入账' };
  const rows = (d.rows || []).map(r => `<tr><td>${r.id}</td><td>${r.user_id}（${esc(r.username || '')}）</td><td>${names[r.type] || r.type}</td><td>${fmtYuan29(r.amount_cents)}</td><td>${fmtYuan29(r.balance_after_cents)}</td><td style="font-size:12px;">${esc(r.note || '')}</td><td>${fmtT(r.created_at)}</td></tr>`).join('');
  $('lzMarginBox').innerHTML = `<p class="muted">共 ${d.total} 条</p><table><tr><th>ID</th><th>用户</th><th>类型</th><th>金额</th><th>余额后</th><th>备注</th><th>时间</th></tr>${rows || '<tr><td colspan="7" class="muted">无流水</td></tr>'}</table>`;
}

/* 运维保障中心追加：存储水位卡（f29） */
const _tabSystem29 = tabSystem;
tabSystem = async function () {
  await _tabSystem29();
  try {
    const d = await afetch('/admin/api/storage/overview');
    const o = d;
    const diskPct = o.disk && o.disk.total ? Math.round((1 - o.disk.free / o.disk.total) * 100) : 0;
    const dirPct = o.disk && o.disk.total ? Math.min(100, (o.uploads_dir_bytes / o.disk.total) * 100).toFixed(2) : '0';
    const top = (o.top_users || []).map(u => `<tr><td>${u.user_id}</td><td>${esc(u.username || '')}</td><td>${fmtBytes(u.used)}</td></tr>`).join('');
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `<h3>存储水位（40GB 盘规划）</h3>
      <p>uploads 目录实际占用 <b>${fmtBytes(o.uploads_dir_bytes)}</b>（${o.uploads_files} 个文件，占整盘 ${dirPct}%）· 上传台账累计 <b>${fmtBytes(o.total_used_bytes)}</b>
      ${o.disk ? `· 磁盘总量 ${fmtBytes(o.disk.total)}，剩余 ${fmtBytes(o.disk.free)}（已用 ${diskPct}%）` : ''}</p>
      <p class="muted">当前生效配额：普通 ${fmtBytes(o.quota_default.normal)} / VIP ${fmtBytes(o.quota_default.vip)} / SVIP ${fmtBytes(o.quota_default.svip)}；三档可在「站点设置 → 存储配额」调整，单用户可在「用户中心 → 存储配额」单独设置（优先于三档）。目录统计缓存 60 秒。</p>
      <table><tr><th>用户ID</th><th>账号</th><th>已用</th></tr>${top || '<tr><td colspan="3" class="muted">暂无上传记录</td></tr>'}</table>`;
    $('tabContent').appendChild(card);
  } catch (e) { /* 存储卡失败不影响系统页 */ }
};

/* ---------- 本轮新增：实时账户 / 热搜与资讯 / 认证管理 / 投放管理 ---------- */
const YM2 = c => '¥' + (Number(c || 0) / 100).toFixed(2);
async function tabAccounts() {
  const d = await afetch('/admin/api/platform/accounts');
  const rec = await afetch('/admin/api/platform/reconcile').catch(() => null);
  const accts = Array.isArray(d) ? d : (d.accounts || []);
  window._paAccts = accts;
  const cards = accts.map(a => `<div class="card" style="min-width:170px; flex:1;">
    <div class="b-meta">${esc(a.name)}</div>
    <div style="font-size:22px; font-weight:800;">${YM2(a.balance_cents)}</div>
    <div class="b-meta">共 ${a.entries} 笔流水 · 余额由流水汇总，不可改</div></div>`).join('');
  $('tabContent').innerHTML = `<h3>平台实时账户（分账 · 只追加 · 不可改不可删）</h3>
    <p class="muted">每一笔涉及平台收付的钱都同步记入对应账户，流水由数据库触发器保护：UPDATE / DELETE 会被直接拒绝，后台没有改账入口。余额 = 全部流水汇总。${rec ? `对账状态：${rec.ok ? ' 与钱包账本逐笔一致（共 ' + rec.total_entries + ' 笔）' : ' 发现 ' + (rec.mismatches || []).length + ' 笔不一致'}` : ''}</p>
    <div style="display:flex; gap:10px; flex-wrap:wrap;">${cards}</div>
    <div class="card"><h4>逐笔明细</h4>
      <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px;">
        <select id="paAcct"><option value="">全部账户</option>${accts.map(a => `<option value="${a.key}">${esc(a.name)}</option>`).join('')}</select>
        <input id="paUid" type="number" placeholder="用户ID" style="width:110px;">
        <input id="paFrom" type="date"><input id="paTo" type="date">
        <button class="primary" onclick="paLoad(1)">筛选</button>
        <button onclick="paExport()">导出 CSV</button>
      </div>
      <div id="paList"><div class="empty-tip">加载中…</div></div>
      <div id="paPager"></div>
    </div>`;
  paLoad(1);
}
window.paLoad = async (page) => {
  const q = new URLSearchParams({ page, size: 20 });
  const a = $('paAcct').value; if (a) q.set('account', a);
  const u = $('paUid').value; if (u) q.set('user', u);
  const f = $('paFrom').value; if (f) q.set('from', new Date(f).getTime());
  const t = $('paTo').value; if (t) q.set('to', new Date(t).getTime() + 86400000);
  const d = await afetch('/admin/api/platform/entries?' + q);
  const nameOf = k => { const a = (window._paAccts || []).find(x => x.key === k); return a ? a.name : k; };
  $('paList').innerHTML = `<table><tr><th>时间</th><th>账户</th><th>方向</th><th>金额</th><th>关联用户</th><th>买了什么 / 说明</th><th>关联单号</th></tr>
    ${(d.rows || []).map(e => `<tr><td>${fmtT(e.created_at)}</td><td>${esc(nameOf(e.account))}</td><td>${e.direction === 1 ? '入账' : '出账'}</td><td style="color:${e.direction === 1 ? '#c81e1e' : '#0a7d43'}; font-weight:700;">${e.direction === 1 ? '+' : '−'}${YM2(e.amount_cents)}</td><td>${e.user_id ? '#' + e.user_id + ' ' + esc(e.username || '') : '-'}</td><td>${esc(e.note || '')}</td><td>${esc(e.ref || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">暂无流水</td></tr>'}</table>`;
  const pages = Math.max(1, Math.ceil((d.total || 0) / 20));
  $('paPager').innerHTML = `<div class="pager"><button ${page <= 1 ? 'disabled' : ''} onclick="paLoad(${page - 1})">上一页</button><span>第 ${page} / ${pages} 页 · 共 ${d.total || 0} 笔</span><button ${page >= pages ? 'disabled' : ''} onclick="paLoad(${page + 1})">下一页</button></div>`;
};
window.paExport = async () => {
  const q = new URLSearchParams();
  const a = $('paAcct').value; if (a) q.set('account', a);
  const u = $('paUid').value; if (u) q.set('user', u);
  // (R1) 管理员 token 不再拼 URL：带 Authorization 头 fetch 后以 blob 下载
  try {
    const r = await fetch('/admin/api/platform/export?' + q, { headers: atoken ? { Authorization: 'Bearer ' + atoken } : {} });
    if (!r.ok) throw new Error('导出失败');
    const blob = await r.blob();
    const aEl = document.createElement('a');
    aEl.href = URL.createObjectURL(blob);
    aEl.download = 'platform-export.csv';
    document.body.appendChild(aEl); aEl.click(); aEl.remove();
    setTimeout(() => URL.revokeObjectURL(aEl.href), 5000);
  } catch (e) { aAlert(e.message || '导出失败'); }
};
async function tabHot() {
  const [hot, pins, news, boosts] = await Promise.all([
    afetch('/admin/api/hot/list'), afetch('/admin/api/hot/pins'), afetch('/admin/api/news-posts'), afetch('/admin/api/boosts').catch(() => []),
  ]);
  $('tabContent').innerHTML = `<h3>热搜与资讯运营</h3>
  <div class="card"><h4>自然热搜榜（站内真实行为计算 · 近 24 小时）</h4>
    <table><tr><th>排名</th><th>内容</th><th>类型</th><th>热度</th><th>查看人数</th><th>点击量</th><th>趋势</th><th>操作</th></tr>
    ${(hot || []).map(r => `<tr><td>${r.rank}</td><td>${esc(r.title || r.target_key)}</td><td>${esc(r.kind)}</td><td>${r.heat}</td><td>${r.viewers}</td><td>${r.clicks}</td><td>${r.trend === 'up' ? '↑升' : r.trend === 'down' ? '↓降' : r.is_new ? '新' : '—'}</td><td><button data-xcarg1="${esc(encodeURIComponent(r.kind || ''))}" data-xcarg2="${esc(encodeURIComponent(r.target_key || ''))}" data-xcarg3="${esc(encodeURIComponent(r.title || ''))}" onclick="hotPin(decodeURIComponent(this.dataset.xcarg1),decodeURIComponent(this.dataset.xcarg2),decodeURIComponent(this.dataset.xcarg3))">置顶</button></td></tr>`).join('') || '<tr><td colspan="8" class="muted">暂无数据（用户产生搜索/浏览行为后自动生成）</td></tr>'}</table>
    <p class="muted">置顶条目在用户端带「运营置顶」标记，与自然榜可区分；计数全部来自真实行为，后台不能改。</p></div>
  <div class="card"><h4>运营置顶</h4>
    ${(pins || []).map(p => `<div class="board-item" style="display:flex; justify-content:space-between;"><span><b>${esc(p.title || p.target_key)}</b> <span class="b-meta">${esc(p.kind)} · ${fmtT(p.created_at)}</span></span><button class="danger" onclick="hotUnpin(${p.id})">取消置顶</button></div>`).join('') || '<div class="empty-tip">暂无置顶</div>'}
    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:8px;">
      <select id="hpKind"><option value="stock">股票</option><option value="moment">动态</option><option value="dish">菜品</option><option value="news">资讯</option></select>
      <input id="hpKey" placeholder="目标键（股票 A:600519 / moment:12 / 菜品键）" style="flex:1; min-width:220px;">
      <input id="hpTitle" placeholder="显示标题" style="flex:1; min-width:160px;">
      <button class="primary" onclick="hotPinForm()">添加置顶</button></div></div>
  <div class="card"><h4>发布官方资讯（实时推送全站）</h4>
    <div style="display:flex; gap:6px; flex-wrap:wrap;">
      <select id="npKind"><option value="公告">公告</option><option value="官方活动">官方活动</option><option value="学院">学院</option></select>
      <input id="npTitle" placeholder="标题" style="flex:1; min-width:180px;">
      <input id="npBody" placeholder="正文（可选）" style="flex:2; min-width:220px;">
      <button class="primary" onclick="newsPublish()">发布</button></div>
    ${(news || []).map(n => `<div class="board-item" style="display:flex; justify-content:space-between;"><span><b>[${esc(n.kind)}] ${esc(n.title)}</b> <span class="b-meta">${fmtT(n.created_at)}</span><div class="b-meta">${esc(n.body || '')}</div></span><button class="danger" onclick="newsDel(${n.id})">删除</button></div>`).join('')}</div>
  <div class="card"><h4>投放管理（加热 / 商家推流 / 广告申请）</h4>
    <p class="muted">加热与推流只改变分发权重，不改变任何计数；费用已记入平台「流量推广」账户。商家广告申请在「快刷管理 → 广告投放」里启用/停用。</p>
    <table><tr><th>ID</th><th>类型</th><th>作品</th><th>付款人</th><th>费用</th><th>权重</th><th>到期</th><th>状态</th><th>操作</th></tr>
    ${(boosts || []).map(b => `<tr><td>${b.id}</td><td>${b.kind === 'merchant' ? '商家推流' : '用户加热'}</td><td>#${b.moment_id}</td><td>#${b.user_id} ${esc(b.username || '')}</td><td>${YM2(b.fee_cents)}</td><td>+${b.weight}</td><td>${fmtT(b.ends_at)}</td><td>${b.status}</td><td>${b.status === 'active' ? `<button class="danger" onclick="boostStop(${b.id})">停止并退余款</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">暂无投放单</td></tr>'}</table></div>`;
}
window.hotPin = async (kind, key, title) => { await afetch('/admin/api/hot/pin', { method: 'POST', body: { kind, target_key: key, title } }); toast('已置顶'); switchTab('hot'); };
window.hotPinForm = async () => { await afetch('/admin/api/hot/pin', { method: 'POST', body: { kind: $('hpKind').value, target_key: $('hpKey').value.trim(), title: $('hpTitle').value.trim() } }); toast('已置顶'); switchTab('hot'); };
window.hotUnpin = async (id) => { try { await afetch('/admin/api/hot/pin/' + id, { method: 'DELETE' }); toast('已取消置顶'); switchTab('hot'); } catch (e) { aAlert(e.message); } };
window.newsPublish = async () => { const t = $('npTitle').value.trim(); if (!t) return toast('标题必填'); await afetch('/admin/api/news-posts', { method: 'POST', body: { kind: $('npKind').value, title: t, body: $('npBody').value } }); toast('已发布并推送'); switchTab('hot'); };
window.newsDel = async (id) => { await afetch('/admin/api/news-posts/' + id, { method: 'DELETE' }); switchTab('hot'); };
window.boostStop = async (id) => { const r = await afetch('/admin/api/boosts/' + id + '/stop', { method: 'POST', body: {} }); toast('已停止，退回 ' + YM2(r.refund_cents || 0)); switchTab('hot'); };
async function tabCertify() {
  const [apps, officials] = await Promise.all([afetch('/admin/api/verifies'), afetch('/admin/api/officials')]);
  $('tabContent').innerHTML = `<h3>认证管理（商家认证 / 官方认证）</h3>
  <div class="card"><h4>商家认证申请</h4>
    ${(apps || []).map(a => `<div class="board-item"><b>${esc(a.shop_name)}</b> <span class="b-meta">店铺 #${a.shop_id} · 类目 ${esc(a.category || '-')} · ${esc(a.contact || '')} · 状态 ${a.status}${a.status === 'approved' ? ' · 到期 ' + fmtT(a.expires_at) : ''}</span>
      <div class="b-meta">门头：${a.storefront_url && /^(https?:\/\/|\/)/.test(a.storefront_url) ? `<a href="${esc(a.storefront_url)}" target="_blank" rel="noopener">查看</a>` : '未传'} · 资质：${a.license_url && /^(https?:\/\/|\/)/.test(a.license_url) ? `<a href="${esc(a.license_url)}" target="_blank" rel="noopener">查看</a>` : '未传'}${a.appeal ? ' · 申诉：' + esc(a.appeal) : ''}</div>
      <div style="margin-top:6px;">${a.status === 'pending' || a.status === 'appealed' ? `<button class="primary" onclick="verifyDecide(${a.id}, true)">通过</button> <button class="danger" onclick="verifyDecide(${a.id}, false)">驳回</button>` : ''}
      ${a.status === 'approved' ? `<button class="danger" onclick="verifyRevoke(${a.shop_id})">撤销认证</button>` : ''}</div></div>`).join('') || '<div class="empty-tip">暂无申请</div>'}</div>
  <div class="card"><h4>官方认证账号（站长授予）</h4>
    <div style="display:flex; gap:6px; margin-bottom:8px;"><input id="ofUid" type="number" placeholder="用户ID" style="width:130px;"><button class="primary" onclick="officialGrant(1)">授予官方认证</button><button onclick="officialGrant(0)">撤销</button></div>
    <div class="vrf-list37">
    ${(officials || []).map(o => `<div class="vrf-card37">
      <div class="vrf-row37"><b>${esc(o.username)}</b><span class="b-meta">用户 #${o.id}</span></div>
      <div class="vrf-row37"><span class="b-meta">作品 ${o.works} · 粉丝 ${o.followers} · 获赞 ${o.likes}</span></div>
      <div class="vrf-row37"><span class="b-meta">店铺</span><span>${o.shop_name ? esc(o.shop_name) + (o.shop_verified ? '（已认证）' : '') : '-'}</span></div>
    </div>`).join('') || '<div class="empty-tip">暂无官方账号</div>'}</div>
    <p class="muted">官方账号享有：官方徽章、公告/活动发布权、官方话题、旗舰店标识、搜索置顶、官方客服入口等（用户端「官方」页可查看全部官方账号）。</p></div>`;
}
window.verifyDecide = async (id, ok) => {
  let reason = '';
  if (!ok) { reason = await aPrompt('驳回原因（商家会看到）', ''); if (reason === null) return; }
  await afetch('/admin/api/verifies/' + id + '/decide', { method: 'POST', body: { ok, reason } });
  toast(ok ? '已通过认证' : '已驳回'); switchTab('certify');
};
window.verifyRevoke = async (shopId) => { if (!await aConfirm('撤销该商家的认证标？商家可申诉。')) return; await afetch('/admin/api/verifies/revoke', { method: 'POST', body: { shop_id: shopId } }); switchTab('certify'); };
window.officialGrant = async (on) => { const uid = Number($('ofUid').value); if (!uid) return toast('填用户ID'); await afetch('/admin/api/officials/' + uid, { method: 'POST', body: { on: !!on } }); toast(on ? '已授予官方认证' : '已撤销'); switchTab('certify'); };

/* ---------- (23) 安全管控中心：特征库/隔离区/策略/IP 名单/告警/审计 ---------- */
async function tabSecGuard() {
  const d = await afetch('/admin/api/security/dashboard');
  const pol = d.policies || {};
  const polRow = (key, name, desc) => '<div class="perm-row"><span>' + name + '<div class="b-meta">' + desc + '</div></span><input type="checkbox" class="sw" ' + (pol[key] ? 'checked' : '') + ' onchange="secGuardPolicy(\'' + key + '\', this.checked)"></div>';
  $('tabContent').innerHTML = `<h3>安全管控中心</h3>
    <div class="cards">
      <div class="card"><div class="b-meta">扫描引擎</div><div style="font-size:15px;font-weight:600;">${esc(d.engine_label)}</div></div>
      <div class="card"><div class="b-meta">特征库</div><div style="font-size:15px;font-weight:600;">${esc(d.signatures.version)} · ${d.signatures.count} 条</div></div>
      <div class="card"><div class="b-meta">隔离中文件</div><div style="font-size:15px;font-weight:600;">${d.quarantined_total}</div></div>
      <div class="card"><div class="b-meta">未处理告警（今日 ${d.alerts_today}）</div><div style="font-size:15px;font-weight:600;">${d.alerts_open}</div></div>
    </div>
    <div class="uc-sec">防护策略（每项都对应真实校验点）</div>
    ${polRow('upload_scan', '上传文件特征扫描', '对应 upload.js 落盘后扫描，命中特征移入隔离区')}
    ${polRow('ip_blacklist', 'IP 黑名单生效', '对应 /api 入口 ipGuard 中间件，名单内 IP 直接 403')}
    ${polRow('hash_blacklist', '哈希黑名单', '对应特征引擎 hash 类特征（自定义病毒库）')}
    ${polRow('alert_on_hit', '命中产生告警', '关掉只隔离不写告警列表')}
    <div class="uc-sec">自定义特征库（病毒库）</div>
    <div class="toolbar"><input id="sgName" placeholder="特征名"><select id="sgKind"><option value="pattern">内容模式(正则)</option><option value="magic">文件头(hex)</option><option value="hash">文件哈希(sha256)</option></select><input id="sgValue" placeholder="特征值" style="flex:1;min-width:200px;"><input id="sgNote" placeholder="备注"><button class="primary" onclick="secGuardSigAdd()">添加特征</button></div>
    <div id="sgSigs">加载中…</div>
    <div class="uc-sec">隔离区</div><div id="sgQuar">加载中…</div>
    <div class="uc-sec">IP 名单</div>
    <div class="toolbar"><input id="sgIp" placeholder="IP，如 1.2.3.4"><select id="sgIpKind"><option value="black">黑名单</option><option value="white">白名单(仅记录)</option></select><input id="sgIpNote" placeholder="备注"><button class="primary" onclick="secGuardIpAdd()">添加</button></div>
    <div id="sgIps">加载中…</div>
    <div class="uc-sec">越权行为检测（24）</div><div id="sgIdor">加载中…</div>
    <div class="uc-sec">安全告警</div><div id="sgAlerts">加载中…</div>
    <div class="uc-sec">安全审计日志（不可删）</div>
    <div class="toolbar"><button id="sgExport">导出 CSV</button></div>
    <div id="sgAudit">加载中…</div>`;
  $('sgExport').onclick = async () => {
    const r = await fetch('/admin/api/security/audit/export', { headers: { Authorization: 'Bearer ' + atoken } });
    const blob = await r.blob(); const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'sec-audit.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  secGuardLoadLists();
}
async function secGuardLoadLists() {
  const [sigs, quar, ips, alerts, audit] = await Promise.all([
    afetch('/admin/api/security/signatures'), afetch('/admin/api/security/quarantine'),
    afetch('/admin/api/security/ip-rules'), afetch('/admin/api/security/alerts'), afetch('/admin/api/security/audit')]);
  sec24LoadIdor();
  if ($('sgSigs')) $('sgSigs').innerHTML = '<table><tr><th>名称</th><th>类型</th><th>特征值</th><th>来源</th><th></th></tr>' + sigs.map(x => '<tr><td>' + esc(x.name) + '</td><td>' + x.kind + '</td><td style="max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(x.value) + '</td><td>' + (x.builtin ? '内置' : '自定义') + '</td><td>' + (x.builtin ? '' : '<button onclick="secGuardSigDel(' + x.id + ')">删除</button>') + '</td></tr>').join('') + '</table>';
  if ($('sgQuar')) $('sgQuar').innerHTML = '<table><tr><th>文件</th><th>用户</th><th>命中特征</th><th>哈希</th><th>状态</th><th>时间</th><th></th></tr>' + (quar.map(x => '<tr><td>' + esc(x.file_name) + '</td><td>' + esc(x.username || ('#' + x.user_id)) + '</td><td>' + esc(x.hit) + '</td><td>' + esc(String(x.sha256).slice(0, 12)) + '…</td><td>' + x.status + '</td><td style="white-space:nowrap;">' + new Date(x.created_at).toLocaleString('zh-CN') + '</td><td>' + (x.status === 'quarantined' ? '<button onclick="secGuardRelease(' + x.id + ')">放行</button> <button class="danger" onclick="secGuardQuarDel(' + x.id + ')">删除</button>' : esc(x.release_reason || '')) + '</td></tr>').join('') || '<tr><td colspan="7">隔离区为空</td></tr>') + '</table>';
  if ($('sgIps')) $('sgIps').innerHTML = ips.map(x => '<span style="margin:0 6px 6px 0;display:inline-block;background:var(--page);border:1px solid var(--line);border-radius:99px;padding:3px 10px;">' + (x.kind === 'black' ? '🚫 ' : '✓ ') + esc(x.ip) + ' <a href="javascript:void(0)" onclick="secGuardIpDel(' + x.id + ')">✕</a></span>').join('') || '<span class="b-meta">暂无名单</span>';
  if ($('sgAlerts')) $('sgAlerts').innerHTML = alerts.map(x => '<div class="perm-row"><span>' + esc(x.detail) + '<div class="b-meta">' + new Date(x.created_at).toLocaleString('zh-CN') + '</div></span>' + (x.handled ? '<span class="b-meta">已处理</span>' : '<button onclick="secGuardAlertHandle(' + x.id + ')">标记处理</button>') + '</div>').join('') || '<div class="b-meta">暂无告警</div>';
  if ($('sgAudit')) $('sgAudit').innerHTML = '<table><tr><th>时间</th><th>管理员</th><th>动作</th><th>详情</th></tr>' + audit.map(x => '<tr><td style="white-space:nowrap;">' + new Date(x.created_at).toLocaleString('zh-CN') + '</td><td>#' + x.admin_id + '</td><td>' + esc(x.action) + '</td><td>' + esc(x.detail) + '</td></tr>').join('') + '</table>';
}
async function secGuardPolicy(key, on) { await afetch('/admin/api/security/policies', { method: 'POST', body: { [key]: on } }); toast('策略已' + (on ? '开启' : '关闭')); }
async function secGuardSigAdd() {
  const body = { name: $('sgName').value.trim(), kind: $('sgKind').value, value: $('sgValue').value.trim(), note: $('sgNote').value.trim() };
  if (!body.name || !body.value) { aAlert('特征名与特征值必填'); return; }
  try { await afetch('/admin/api/security/signatures', { method: 'POST', body }); toast('特征已加入病毒库'); secGuardLoadLists(); } catch (e) { aAlert(e.message); }
}
async function secGuardSigDel(id) { if (!await aConfirm('删除这条自定义特征？')) return; await afetch('/admin/api/security/signatures/' + id, { method: 'DELETE' }); secGuardLoadLists(); }
async function secGuardRelease(id) {
  const reason = await aPrompt('放行理由（必填，会写入审计日志）');
  if (!reason) return;
  try { await afetch('/admin/api/security/quarantine/' + id + '/release', { method: 'POST', body: { reason } }); toast('已放行并恢复文件'); secGuardLoadLists(); } catch (e) { aAlert(e.message); }
}
async function secGuardQuarDel(id) { if (!await aConfirm('删除隔离文件？此操作不可恢复。', { danger: true })) return; await afetch('/admin/api/security/quarantine/' + id + '/delete', { method: 'POST', body: {} }); secGuardLoadLists(); }
async function secGuardIpAdd() {
  const ip = $('sgIp').value.trim(); if (!ip) { aAlert('请填写 IP'); return; }
  try { await afetch('/admin/api/security/ip-rules', { method: 'POST', body: { ip, kind: $('sgIpKind').value, note: $('sgIpNote').value.trim() } }); toast('已添加'); secGuardLoadLists(); } catch (e) { aAlert(e.message); }
}
async function secGuardIpDel(id) { await afetch('/admin/api/security/ip-rules/' + id, { method: 'DELETE' }); secGuardLoadLists(); }
async function secGuardAlertHandle(id) { await afetch('/admin/api/security/alerts/' + id + '/handle', { method: 'POST', body: {} }); secGuardLoadLists(); }

/* ---------- (23) 后台批量上传 UI（调 /api/f44/batch/*，multipart 直传） ---------- */
document.addEventListener('change', e => {
  if (e.target && (e.target.id === 'f44Videos' || e.target.id === 'f44Songs')) f44RenderRows();
});
function f44RenderRows() {
  const box = $('f44Rows'); if (!box) return;
  const v = ($('f44Videos') || {}).files || [], sg = ($('f44Songs') || {}).files || [];
  let h = '';
  [...v].forEach((f, i) => { h += '<div class="perm-row"><span>' + esc(f.name) + '</span><input data-f44cap="' + i + '" placeholder="视频文案（留空用文件名）" style="flex:1;max-width:340px;"></div>'; });
  [...sg].forEach((f, i) => { h += '<div class="perm-row"><span>' + esc(f.name) + '</span><span><input data-f44title="' + i + '" placeholder="歌名" style="width:150px;"> <input data-f44artist="' + i + '" placeholder="歌手" style="width:120px;"></span></div>'; });
  box.innerHTML = h;
}
async function f44Upload(kind) {
  const input = $(kind === 'videos' ? 'f44Videos' : 'f44Songs');
  const files = input && input.files;
  if (!files || !files.length) { aAlert('先选择文件'); return; }
  const fd = new FormData();
  [...files].forEach(f => fd.append('files', f));
  if (kind === 'videos') {
    const caps = [...files].map((f, i) => { const el = document.querySelector('[data-f44cap="' + i + '"]'); return { content: el && el.value.trim() ? el.value.trim() : f.name.replace(/\.[^.]+$/, '') }; });
    fd.append('captions', JSON.stringify(caps));
  } else {
    const metas = [...files].map((f, i) => { const t = document.querySelector('[data-f44title="' + i + '"]'); const a = document.querySelector('[data-f44artist="' + i + '"]'); return { title: t && t.value.trim() ? t.value.trim() : f.name.replace(/\.[^.]+$/, ''), artist: a ? a.value.trim() : '' }; });
    fd.append('metas', JSON.stringify(metas));
  }
  const out = $('f44Result'); if (out) out.textContent = '上传中…（逐个处理，请勿关页）';
  try {
    const r = await fetch('/api/f44/batch/' + kind, { method: 'POST', headers: { Authorization: 'Bearer ' + atoken }, body: fd });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.msg || '上传失败');
    const fails = (d.results || []).filter(x => !x.ok).map(x => x.name + '：' + (x.msg || '失败')).join('；');
    if (out) out.innerHTML = '完成：成功 ' + d.ok_count + '/' + d.total + (d.official_fallback ? '（无官方号，已用管理员账号发布）' : '') + (fails ? '<br>失败：' + esc(fails) : '');
    toast('批量上传完成 ' + d.ok_count + '/' + d.total);
  } catch (e) { if (out) out.textContent = e.message; }
}

/* ================= (24) 越权行为检测（安全管控中心内嵌区块） ================= */
async function sec24LoadIdor() {
  const box = $('sgIdor'); if (!box) return;
  try {
    const d = await afetch('/admin/api/sec24/idor/status');
    const c = d.config || {};
    box.innerHTML = `
    <div class="perm-row"><span>越权/枚举检测<div class="b-meta">资源接口被拒时计数；窗口内超阈值自动临时限制该账号（限流→多次触发进告警）</div></span><input type="checkbox" class="sw" ${c.enabled ? 'checked' : ''} onchange="sec24IdorSave()"></div>
    <div class="toolbar"><span class="b-meta">统计窗口（秒）</span><input id="idorWin" type="number" value="${c.window_sec}" style="width:90px"><span class="b-meta">触发次数</span><input id="idorMax" type="number" value="${c.max_denied}" style="width:80px"><span class="b-meta">限制时长（秒）</span><input id="idorBlk" type="number" value="${c.block_sec}" style="width:90px"><button onclick="sec24IdorSave()">保存</button><span class="b-meta">今日被拒 ${d.hits_today} 次</span></div>
    <div class="b-meta" style="margin:6px 0;">${esc(d.audited_endpoints_note || '')}</div>
    ${(d.active_blocks || []).length ? '<div style="margin:6px 0;">当前限制中：' + d.active_blocks.map(b => '<span style="margin:0 6px 6px 0;display:inline-block;background:var(--page);border:1px solid var(--line);border-radius:99px;padding:3px 10px;">' + esc(b.username || b.who) + ' 至 ' + new Date(b.until).toLocaleTimeString('zh-CN') + ' <a href="javascript:void(0)" data-xcarg1="' + esc(b.who) + '" onclick="sec24IdorUnblock(this.dataset.xcarg1)">解除</a></span>').join('') + '</div>' : ''}
    <table><tr><th>时间</th><th>账号</th><th>接口</th><th>资源</th><th>IP</th></tr>${(d.recent_hits || []).map(h => '<tr><td style="white-space:nowrap;">' + new Date(h.created_at).toLocaleString('zh-CN') + '</td><td>' + esc(h.username || ('#' + h.uid)) + '</td><td>' + esc(h.endpoint) + '</td><td>' + esc(h.resource) + '</td><td>' + esc(h.ip || '') + '</td></tr>').join('') || '<tr><td colspan="5">暂无越权记录</td></tr>'}</table>`;
  } catch (e) { box.innerHTML = '<div class="b-meta">加载失败：' + esc(e.message) + '</div>'; }
}
async function sec24IdorSave() {
  const box = $('sgIdor'); const sw = box && box.querySelector('.sw');
  const body = { enabled: sw ? sw.checked : true, window_sec: Number(($('idorWin') || {}).value) || 300, max_denied: Number(($('idorMax') || {}).value) || 12, block_sec: Number(($('idorBlk') || {}).value) || 600 };
  await afetch('/admin/api/sec24/idor/config', { method: 'POST', body }); toast('越权检测配置已保存'); sec24LoadIdor();
}
async function sec24IdorUnblock(who) { await afetch('/admin/api/sec24/idor/unblock', { method: 'POST', body: { who } }); toast('已解除限制'); sec24LoadIdor(); }

/* ================= (24) XSS & CSRF 防护 ================= */
async function tabSecXss() {
  const d = await afetch('/admin/api/sec24/xss/status');
  const c = d.config || {};
  $('tabContent').innerHTML = `<h3>XSS & CSRF 防护</h3>
    <div class="cards">
      <div class="card"><div class="b-meta">今日拦截（存储型）</div><div style="font-size:15px;font-weight:600;">${Object.values(d.stats_today || {}).reduce((a, b) => a + b, 0)} 条</div></div>
      <div class="card"><div class="b-meta">处置策略</div><div style="font-size:15px;font-weight:600;">${{ alert: '仅告警', block: '拦截', block_mute: '拦截+禁言' }[c.xss_action] || c.xss_action}</div></div>
      <div class="card"><div class="b-meta">CSRF 同源校验</div><div style="font-size:15px;font-weight:600;">常开（无关闭口）</div></div>
    </div>
    <div class="uc-sec">防护开关（每项对应真实校验点）</div>
    <div class="perm-row"><span>XSS 内容筛查<div class="b-meta">消息/群消息/动态/评论/留言/资料 入库前特征筛查，命中隔离不渲染</div></span><input type="checkbox" class="sw" id="xssOn" ${c.xss_enabled ? 'checked' : ''} onchange="secXssSave()"></div>
    <div class="perm-row"><span>蠕虫行为风控<div class="b-meta">群发频率 / 相同内容重复 / 批量加好友 三项阈值，接入发送与加好友链路</div></span><input type="checkbox" class="sw" id="wormOn" ${c.worm_enabled ? 'checked' : ''} onchange="secXssSave()"></div>
    <div class="toolbar"><span class="b-meta">命中处置</span><select id="xssAction"><option value="alert" ${c.xss_action === 'alert' ? 'selected' : ''}>仅告警放行</option><option value="block" ${c.xss_action === 'block' ? 'selected' : ''}>拦截</option><option value="block_mute" ${c.xss_action === 'block_mute' ? 'selected' : ''}>拦截+临时禁言</option></select>
    <span class="b-meta">窗口（秒）</span><input id="wormWin" type="number" value="${c.worm_window_sec}" style="width:80px">
    <span class="b-meta">消息上限</span><input id="wormMsgMax" type="number" value="${c.worm_msg_max}" style="width:70px">
    <span class="b-meta">同内容上限</span><input id="wormDupMax" type="number" value="${c.worm_dup_max}" style="width:70px">
    <span class="b-meta">加好友上限</span><input id="wormFrMax" type="number" value="${c.worm_friend_max}" style="width:70px">
    <button class="primary" onclick="secXssSave()">保存</button></div>
    <div class="uc-sec">XSS 特征库（与文件特征库同一张表，note=xss:* 的 pattern 类）</div>
    <div class="b-meta" style="margin-bottom:6px;">内置：${(d.builtin_patterns || []).join('、')}</div>
    <div class="toolbar"><input id="xssPatName" placeholder="特征名"><input id="xssPatVal" placeholder="正则，如 <\\s*svg" style="flex:1;min-width:220px;"><button class="primary" onclick="secXssPatAdd()">添加特征</button></div>
    <table><tr><th>名称</th><th>正则</th><th></th></tr>${(d.custom_patterns || []).map(p => '<tr><td>' + esc(p.name) + '</td><td>' + esc(p.pattern) + '</td><td><button onclick="secXssPatDel(' + p.id + ')">删除</button></td></tr>').join('') || '<tr><td colspan="3">暂无自定义特征</td></tr>'}</table>
    <div class="uc-sec">隔离内容（被拦下的危险内容，不会展示给任何人）</div>
    <table><tr><th>时间</th><th>用户</th><th>场景</th><th>命中</th><th>内容摘要</th><th>状态</th><th></th></tr>${(d.blocks || []).map(b => '<tr><td style="white-space:nowrap;">' + new Date(b.created_at).toLocaleString('zh-CN') + '</td><td>' + esc(b.username || ('#' + b.user_id)) + '</td><td>' + esc(b.scene) + '</td><td>' + esc(b.hit) + '</td><td style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(b.content) + '</td><td>' + (b.status === 'released' ? '已放行（仅标记）' : '已隔离') + '</td><td>' + (b.status !== 'released' ? '<button onclick="secXssRelease(' + b.id + ')">放行</button> <button class="danger" onclick="secXssBlockDel(' + b.id + ')">删除</button>' : esc(b.release_reason || '')) + '</td></tr>').join('') || '<tr><td colspan="7">暂无隔离内容</td></tr>'}</table>
    <div class="b-meta">说明：反射型 XSS 靠全站渲染层转义 + CSP 响应头防（见自查中心）；CSRF 靠同源校验中间件（Origin/Referer 与 Host 比对），状态变更接口已核对无 GET 改数据。</div>`;
}
async function secXssSave() {
  const body = { xss_enabled: $('xssOn').checked, worm_enabled: $('wormOn').checked, xss_action: $('xssAction').value, worm_window_sec: Number($('wormWin').value) || 60, worm_msg_max: Number($('wormMsgMax').value) || 40, worm_dup_max: Number($('wormDupMax').value) || 6, worm_friend_max: Number($('wormFrMax').value) || 10 };
  await afetch('/admin/api/sec24/xss/config', { method: 'POST', body }); toast('已保存'); switchTab('secxss');
}
async function secXssPatAdd() {
  const name = $('xssPatName').value.trim(), pattern = $('xssPatVal').value.trim();
  if (!name || !pattern) { aAlert('特征名与正则必填'); return; }
  try { await afetch('/admin/api/sec24/xss/patterns', { method: 'POST', body: { name, pattern } }); toast('特征已添加'); switchTab('secxss'); } catch (e) { aAlert(e.message); }
}
async function secXssPatDel(id) { if (!await aConfirm('删除这条 XSS 特征？')) return; await afetch('/admin/api/sec24/xss/patterns/' + id, { method: 'DELETE' }); switchTab('secxss'); }
async function secXssRelease(id) {
  const reason = await aPrompt('放行理由（必填，写入审计；注意：放行仅作审计标记，被拦内容不会自动发布）');
  if (!reason) return;
  try { await afetch('/admin/api/sec24/xss/blocks/' + id + '/release', { method: 'POST', body: { reason } }); toast('已标记放行'); switchTab('secxss'); } catch (e) { aAlert(e.message); }
}
async function secXssBlockDel(id) { if (!await aConfirm('删除这条隔离记录？', { danger: true })) return; await afetch('/admin/api/sec24/xss/blocks/' + id, { method: 'DELETE' }); switchTab('secxss'); }

/* ================= (24) DDoS 流量防护 ================= */
async function tabSecDdos() {
  const [d, m] = await Promise.all([afetch('/admin/api/sec24/ddos/status'), afetch('/admin/api/sec24/ddos/maintenance')]);
  const c = d.config || {};
  $('tabContent').innerHTML = `<h3>DDoS 流量防护（应用层）</h3>
    <div class="b-meta" style="margin-bottom:10px;">${esc(d.note || '')}</div>
    <div class="cards">
      <div class="card"><div class="b-meta">CPU 负载（1/5/15 分钟）</div><div style="font-size:15px;font-weight:600;">${(d.cpu_load || []).map(x => x.toFixed(2)).join(' / ')}（${d.cpu_cores} 核）</div></div>
      <div class="card"><div class="b-meta">内存占用</div><div style="font-size:15px;font-weight:600;">${d.mem_used_pct}%（进程 ${d.proc_mem_mb}MB）</div></div>
      <div class="card"><div class="b-meta">WebSocket 在线</div><div style="font-size:15px;font-weight:600;">${d.ws_online === null ? '未知' : d.ws_online}</div></div>
      <div class="card"><div class="b-meta">今日拦截 / 验证码标记 / IP 黑名单</div><div style="font-size:15px;font-weight:600;">${d.blocks_today} / ${d.captcha_flags_active} / ${d.ip_rules_active}</div></div>
    </div>
    <div class="uc-sec">分级限流（每分钟 / IP；VIP 乘倍数）</div>
    <div class="toolbar"><span class="b-meta">登录</span><input id="rlLogin" type="number" value="${c.rl_login_max}" style="width:70px">
    <span class="b-meta">上传</span><input id="rlUpload" type="number" value="${c.rl_upload_max}" style="width:70px">
    <span class="b-meta">支付</span><input id="rlPay" type="number" value="${c.rl_pay_max}" style="width:70px">
    <span class="b-meta">扫码解析</span><input id="rlScan" type="number" value="${c.rl_scan_max}" style="width:70px">
    <span class="b-meta">VIP 倍数</span><input id="rlVipMult" type="number" value="${c.rl_vip_mult}" style="width:60px">
    <span class="b-meta">单账号 WS 上限</span><input id="wsMax" type="number" value="${c.ws_max_per_account}" style="width:60px">
    <button class="primary" onclick="secDdosSave()">保存</button></div>
    <div class="b-meta">全局还有 600 次/分钟/IP 的总闸（server.js）；超分级限流会置「人机验证」标记，敏感接口（登录/支付/发码）必须先过站内图形验证码。</div>
    <div class="uc-sec">过载降级</div>
    <div class="perm-row"><span>自动降级<div class="b-meta">CPU/内存超阈值时自动关闭勾选的非核心功能，保聊天与支付</div></span><input type="checkbox" class="sw" id="dgOn" ${c.degrade_on ? 'checked' : ''}></div>
    <div class="toolbar"><span class="b-meta">CPU 阈值 %</span><input id="dgCpu" type="number" value="${c.degrade_cpu_pct}" style="width:70px">
    <span class="b-meta">内存阈值 %</span><input id="dgMem" type="number" value="${c.degrade_mem_pct}" style="width:70px">
    <span class="b-meta">降级项（逗号分隔：moments 动态 / wall 留言墙 / stats 统计类）</span><input id="dgItems" value="${esc(c.degrade_items)}" style="flex:1;min-width:180px;">
    <button onclick="secDdosSave()">保存</button><span class="b-meta">当前降级中：${(c.degraded_now || []).join('、') || '无'}</span></div>
    <div class="uc-sec">一键维护模式</div>
    <div class="perm-row"><span>维护模式<div class="b-meta">开启后普通用户 API 全部 503；管理员与下方白名单 IP 不受影响</div></span><input type="checkbox" class="sw" id="mtOn" ${m.on ? 'checked' : ''} onchange="secMaintSave()"></div>
    <div class="toolbar"><span class="b-meta">白名单 IP（逗号分隔）</span><input id="mtIps" value="${esc(m.ips || '')}" style="flex:1;min-width:220px;"><button onclick="secMaintSave()">保存白名单</button></div>`;
}
async function secDdosSave() {
  const body = { rl_login_max: Number($('rlLogin').value) || 30, rl_upload_max: Number($('rlUpload').value) || 60, rl_pay_max: Number($('rlPay').value) || 30, rl_scan_max: Number($('rlScan').value) || 60, rl_vip_mult: Number($('rlVipMult').value) || 2, ws_max_per_account: Number($('wsMax').value) || 5, degrade_on: $('dgOn').checked, degrade_cpu_pct: Number($('dgCpu').value) || 85, degrade_mem_pct: Number($('dgMem').value) || 88, degrade_items: $('dgItems').value };
  await afetch('/admin/api/sec24/ddos/config', { method: 'POST', body }); toast('已保存'); switchTab('secddos');
}
async function secMaintSave() {
  await afetch('/admin/api/sec24/ddos/maintenance', { method: 'POST', body: { on: $('mtOn').checked, ips: $('mtIps').value } });
  toast('维护模式已' + ($('mtOn').checked ? '开启' : '关闭'));
}

/* ================= (24) 敏感文件与目录防护 ================= */
async function tabSecLeak() {
  const d = await afetch('/admin/api/sec24/leak/status');
  const c = d.config || {};
  $('tabContent').innerHTML = `<h3>敏感文件与目录防护</h3>
    <div class="cards"><div class="card"><div class="b-meta">今日拦截</div><div style="font-size:15px;font-weight:600;">${d.blocks_today} 次</div></div>
    <div class="card"><div class="b-meta">巡检未处理</div><div style="font-size:15px;font-weight:600;">${(d.inspections || []).filter(x => x.status === 'open').length} 项</div></div></div>
    <div class="perm-row"><span>敏感路径拦截<div class="b-meta">后缀/爆破路径/路径穿越一律 403；扫描工具 UA 直接拦截；404 爆破自动验证→拉黑</div></span><input type="checkbox" class="sw" id="lkOn" ${c.enabled ? 'checked' : ''} onchange="secLeakSave()"></div>
    <div class="toolbar"><span class="b-meta">404 爆破阈值</span><input id="lkMax" type="number" value="${c.scan404_max}" style="width:70px"><span class="b-meta">窗口（秒）</span><input id="lkWin" type="number" value="${c.scan404_window_sec}" style="width:70px"><button onclick="secLeakSave()">保存阈值</button></div>
    <div class="uc-sec">黑名单（逗号分隔，保存即生效）</div>
    <div class="toolbar"><span class="b-meta">后缀</span><input id="lkSuffix" value="${esc(c.suffixes)}" style="flex:1;min-width:260px;"></div>
    <div class="toolbar"><span class="b-meta">路径</span><input id="lkPaths" value="${esc(c.paths)}" style="flex:1;min-width:260px;"><button class="primary" onclick="secLeakSave()">保存黑名单</button></div>
    <div class="b-meta">${esc(d.defaults_note || '')} 目录列表已关闭（静态服务 index:false），统一 404/403 不暴露版本与真实路径，Server/X-Powered-By 已隐藏。</div>
    <div class="uc-sec">敏感文件巡检（启动后自动首检 + 每 6 小时一轮）</div>
    <div class="toolbar"><button class="primary" onclick="secLeakInspect()">立即巡检</button></div>
    <table><tr><th>发现时间</th><th>路径</th><th>类型</th><th>说明</th><th>状态</th><th></th></tr>${(d.inspections || []).map(x => '<tr><td style="white-space:nowrap;">' + new Date(x.found_at).toLocaleString('zh-CN') + '</td><td>' + esc(x.path) + '</td><td>' + esc(x.kind) + '</td><td>' + esc(x.detail) + '</td><td>' + (x.status === 'ignored' ? '已忽略：' + esc(x.note || '') : '待处理') + '</td><td>' + (x.status === 'open' ? '<button onclick="secLeakIgnore(' + x.id + ')">标记忽略</button>' : '') + '</td></tr>').join('') || '<tr><td colspan="6">暂无巡检结果</td></tr>'}</table>`;
}
async function secLeakSave() {
  const body = { enabled: $('lkOn').checked, scan404_max: Number(($('lkMax') || {}).value) || 20, scan404_window_sec: Number(($('lkWin') || {}).value) || 60, suffixes: ($('lkSuffix') || {}).value, paths: ($('lkPaths') || {}).value };
  await afetch('/admin/api/sec24/leak/config', { method: 'POST', body }); toast('已保存'); switchTab('secleak');
}
async function secLeakInspect() { const r = await afetch('/admin/api/sec24/leak/inspect', { method: 'POST', body: {} }); toast('巡检完成：扫描 ' + r.scanned + ' 个文件，新检出 ' + r.added + ' 项'); switchTab('secleak'); }
async function secLeakIgnore(id) {
  const note = await aPrompt('忽略备注（必填，留痕）');
  if (!note) return;
  await afetch('/admin/api/sec24/leak/ignore', { method: 'POST', body: { id, note } }); toast('已标记忽略'); switchTab('secleak');
}

/* ================= (24) 安全自查中心 ================= */
async function tabSecCheck() {
  const list = await afetch('/admin/api/sec24/selfcheck/list');
  const rules = await afetch('/admin/api/sec24/sca/rules');
  const latest37 = await afetch('/admin/api/sec24/selfcheck/latest').catch(() => null);
  const latestHtml = latest37 && latest37.latest ? `<div class="card" style="padding:12px 14px; margin-bottom:12px;"><b>最近一次自查</b>：${new Date(latest37.latest.created_at).toLocaleString('zh-CN')} · 得分 ${latest37.latest.score} · ${esc(latest37.latest.summary || '')}<div class="b-meta" style="margin-top:4px;">系统每日自动跑一次轻量自查（结果存表）；也可点下方「立即检查」手动触发。</div></div>` : '<div class="card" style="padding:12px 14px; margin-bottom:12px;">尚无自查记录（每日自动自查或点「立即检查」后生成）。</div>';
  $('tabContent').innerHTML = `<h3>安全自查中心（只查本站自身）</h3>
    <div class="b-meta" style="margin-bottom:10px;">全部为对本站自身的防御性自查：端口/资产基线、组件漏洞（离线规则库）、Web 规则自测、暴力破解看板、业务逻辑越权自检（隔离测试账号）、服务器基线。不提供任何对外扫描/攻击能力；无线/逆向/提权类只列防护建议条目。</div>
    <div class="b-meta" style="margin-bottom:10px;">病毒查杀口径：当前为<b>特征引擎查杀（未安装 ClamAV）</b>——上传文件走签名特征扫描与隔离，不具备商业杀毒引擎的实时查杀能力，请勿对外宣称「实时杀毒已开启」。</div>
    ${latestHtml}
    <div class="toolbar"><button class="primary" id="scRunBtn" onclick="secCheckRun()">立即检查（每分钟限一次）</button></div>
    <div id="scResult"></div>
    <div class="uc-sec">历史报告</div>
    <table><tr><th>时间</th><th>得分</th><th>摘要</th><th></th></tr>${(list || []).map(r => '<tr><td style="white-space:nowrap;">' + new Date(r.created_at).toLocaleString('zh-CN') + '</td><td>' + r.score + '</td><td>' + esc(r.summary) + '</td><td><button onclick="secCheckView(' + r.id + ')">查看</button> <button onclick="secCheckExport(' + r.id + ')">导出</button></td></tr>').join('') || '<tr><td colspan="4">暂无报告</td></tr>'}</table>
    <div class="uc-sec">组件漏洞（SCA）离线规则库</div>
    <div class="toolbar"><input id="scaName" placeholder="组件名，如 ws"><input id="scaBelow" placeholder="高危版本下限，如 8.17.1"><select id="scaSev"><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select><input id="scaFix" placeholder="修复建议" style="flex:1;min-width:180px;"><button class="primary" onclick="secScaAdd()">添加规则</button></div>
    <table><tr><th>组件</th><th>低于版本</th><th>等级</th><th>说明</th><th>修复</th><th></th></tr>${(rules || []).map(r => '<tr><td>' + esc(r.name) + '</td><td>' + esc(r.bad_below) + '</td><td>' + esc(r.severity) + '</td><td>' + esc(r.note || '') + '</td><td>' + esc(r.fix || '') + '</td><td><button onclick="secScaDel(' + r.id + ')">删除</button></td></tr>').join('')}</table>`;
}
function secCheckRender(r) {
  const sev = { high: '🔴 高', medium: '🟠 中', low: '🟡 低', info: 'ℹ️ 提示' };
  const handled = r.handled || {};
  const hBtn = (action, label) => handled[action]
    ? '<span class="b-meta">已处理（' + new Date(handled[action].at).toLocaleString('zh-CN') + '，' + esc(handled[action].detail || '') + '）</span>'
    : '<button class="ghost small" data-xcarg1="' + esc(action) + '" onclick="secHandle37(this.dataset.xcarg1)">一键处理</button>';
  return '<div class="uc-sec">自查结果（得分 ' + r.score + '）</div><div class="b-meta" style="margin-bottom:8px;">' + esc(r.summary) + '</div>' +
    (r.findings || []).map(f => '<div class="perm-row"><span>' + (sev[f.severity] || f.severity) + ' · ' + esc(f.item) + '<div class="b-meta">' + esc(f.detail) + (f.fix ? '<br>修复建议：' + esc(f.fix) : '') + '</div></span><span class="b-meta">' + (f.type === 'advice' ? '建议条目（人工处理，无自动手段）' : '真实检测') + '</span></div>').join('') +
    '<div class="uc-sec">一键处理（仅限有真实处理动作的项，其余项按条目内的人工指引处理）</div>' +
    '<div class="perm-row"><span>清理隔离区过期文件（>30 天）<div class="b-meta">删除隔离区内超过 30 天的隔离文件并回写状态</div></span>' + hBtn('quarantine_expired') + '</div>' +
    '<div class="perm-row"><span>关闭过期扫码/登录令牌<div class="b-meta">删除已过期的扫码会话与人脸票据/挑战</div></span>' + hBtn('scan_tokens_close') + '</div>' +
    '<div class="perm-row"><span>强制下线异常会话<div class="b-meta">近 24h 有未处理登录告警的账号 bump token_version 强制重新登录，并标记告警已处理</div></span>' + hBtn('alert_sessions_logout') + '</div>' +
    (r.id ? '<div style="margin-top:10px;"><button class="ghost" onclick="secAiSummary37(' + r.id + ')">生成 AI 风险总结（仅基于自查结构化结果）</button><div id="scAiSum" class="b-meta" style="margin-top:6px;"></div></div>' : '');
}
async function secHandle37(action) {
  try {
    const d = await afetch('/admin/api/sec24/selfcheck/handle', { method: 'POST', body: { action } });
    toast('已处理：' + (d.detail || ''));
    const latest = await afetch('/admin/api/sec24/selfcheck/latest').catch(() => null);
    if (latest && latest.latest) { $('scResult').innerHTML = secCheckRender({ ...latest.latest, findings: latest.latest.findings || [], handled: latest.handled || {} }); }
  } catch (e) { aAlert(e.message); }
}
async function secAiSummary37(id) {
  const el = $('scAiSum'); if (el) el.textContent = '生成中…';
  try {
    const d = await afetch('/admin/api/sec24/selfcheck/' + id + '/ai-summary', { method: 'POST', body: {} });
    if (el) el.textContent = d.ai_summary ? 'AI 风险总结：' + d.ai_summary : (d.note || 'AI 未配置，无 AI 总结');
  } catch (e) { if (el) el.textContent = e.message; }
}
async function secCheckRun() {
  const btn = $('scRunBtn'); if (btn) { btn.disabled = true; btn.textContent = '自查中…'; }
  try { const r = await afetch('/admin/api/sec24/selfcheck/run', { method: 'POST', body: {} }); $('scResult').innerHTML = secCheckRender(r); toast('自查完成，得分 ' + r.score); }
  catch (e) { aAlert(e.message); }
  if (btn) { btn.disabled = false; btn.textContent = '开始自查（每分钟限一次）'; }
}
async function secCheckView(id) { const r = await afetch('/admin/api/sec24/selfcheck/' + id); $('scResult').innerHTML = secCheckRender(r); window.scrollTo({ top: 0, behavior: 'smooth' }); }
async function secCheckExport(id) {
  const r = await fetch('/admin/api/sec24/selfcheck/' + id + '/export', { headers: { Authorization: 'Bearer ' + atoken } });
  const blob = await r.blob(); const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'selfcheck-' + id + '.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function secScaAdd() {
  const body = { name: $('scaName').value.trim(), bad_below: $('scaBelow').value.trim(), severity: $('scaSev').value, fix: $('scaFix').value.trim() };
  if (!body.name || !body.bad_below) { aAlert('组件名与版本下限必填'); return; }
  await afetch('/admin/api/sec24/sca/rules', { method: 'POST', body }); toast('规则已添加'); switchTab('seccheck');
}
async function secScaDel(id) { if (!await aConfirm('删除这条 SCA 规则？')) return; await afetch('/admin/api/sec24/sca/rules/' + id, { method: 'DELETE' }); switchTab('seccheck'); }

/* ================= (24) 二维码与扫码支付管理 ================= */
async function tabQrPay() {
  const d = await afetch('/admin/api/qrpay/dashboard');
  const c = d.config || {};
  $('tabContent').innerHTML = `<h3>二维码与扫码支付管理</h3>
    <div class="cards">
      <div class="card"><div class="b-meta">今日扫码</div><div style="font-size:15px;font-weight:600;">${d.scans_today} 次</div></div>
      <div class="card"><div class="b-meta">今日成功订单</div><div style="font-size:15px;font-weight:600;">${d.orders_today} 笔 · ¥${(d.amount_today / 100).toFixed(2)}</div></div>
      <div class="card"><div class="b-meta">待审核退款</div><div style="font-size:15px;font-weight:600;">${d.refunds_pending} 笔</div></div>
      <div class="card"><div class="b-meta">今日异常扫码</div><div style="font-size:15px;font-weight:600;">${d.blocked_today} 次</div></div>
    </div>
    <div class="uc-sec">总开关与风控</div>
    <div class="perm-row"><span>二维码功能<div class="b-meta">关闭后生成/解析/扫码登录全部停用（支付记录查询不受影响）</div></span><input type="checkbox" class="sw" id="qrOn" ${d.enabled ? 'checked' : ''} onchange="qrPaySave()"></div>
    <div class="perm-row"><span>扫码支付<div class="b-meta">关闭后收款码付款与付款码扣款停用</div></span><input type="checkbox" class="sw" id="qrPayOn" ${d.pay_enabled ? 'checked' : ''} onchange="qrPaySave()"></div>
    <div class="perm-row"><span>动态付款码<div class="b-meta">关闭后用户无法生成付款码</div></span><input type="checkbox" class="sw" id="qrPcOn" ${d.paycode_enabled ? 'checked' : ''} onchange="qrPaySave()"></div>
    <div class="toolbar"><span class="b-meta">商户手续费（万分比，真实计入订单）</span><input id="qrFee" type="number" value="${c.merchant_fee_bp}" style="width:80px">
    <span class="b-meta">单笔限额（分）</span><input id="qrSingleMax" type="number" value="${c.single_max_cents}" style="width:110px">
    <span class="b-meta">付款码有效期（秒）</span><input id="qrPcTtl" type="number" value="${c.paycode_ttl_sec}" style="width:70px">
    <span class="b-meta">扫码频率（次/分钟）</span><input id="qrScanRate" type="number" value="${c.scan_rate_max}" style="width:70px">
    <button class="primary" onclick="qrPaySave()">保存</button></div>
    <div class="uc-sec">退款审核</div><div id="qrRefunds">加载中…</div>
    <div class="uc-sec">订单流水</div><div id="qrOrders">加载中…</div>
    <div class="uc-sec">扫码审计日志</div><div id="qrScans">加载中…</div>
    <div class="uc-sec">扫码功能禁用名单（风控）</div>
    <div class="toolbar"><input id="qrBanUid" type="number" placeholder="用户 ID" style="width:110px;"><input id="qrBanReason" placeholder="禁用原因" style="flex:1;min-width:160px;"><button class="primary" onclick="qrBanAdd()">禁用该用户扫码/收付款</button></div>
    <div id="qrBans">加载中…</div>
    <div class="uc-sec">二维码管理（37·签名码）</div>
    <div id="qr37Cfg">加载中…</div>
    <div class="uc-sec">签名码记录（生成/被扫/状态）</div><div id="qr37Records">加载中…</div>
    <div class="uc-sec">扫码日志（37）</div><div id="qr37Scans">加载中…</div>`;
  qrPayLoadLists();
  loadQr37Admin();
}
async function loadQr37Admin() {
  try {
    const cfg = await afetch('/admin/api/qrpay/qr37/config');
    const c = cfg || {};
    if ($('qr37Cfg')) $('qr37Cfg').innerHTML = `
      <div class="perm-row"><span>好友码有效期<div class="b-meta">永久 / 7 天 / 24 小时</div></span>
        <select id="qr37Ttl"><option value="permanent" ${c.friend_ttl === 'permanent' ? 'selected' : ''}>永久</option><option value="7d" ${c.friend_ttl === '7d' ? 'selected' : ''}>7 天</option><option value="24h" ${c.friend_ttl === '24h' ? 'selected' : ''}>24 小时</option></select></div>
      <div class="perm-row"><span>收款码有效期（小时）<div class="b-meta">默认 24，范围 1–720</div></span><input id="qr37RecvH" type="number" value="${c.receive_ttl_h || 24}" style="width:90px;"></div>
      <div class="perm-row"><span>二维码添加总开关<div class="b-meta">关闭后好友码不可生成、扫码添加被拒</div></span><input type="checkbox" class="sw" id="qr37AddOn" ${c.add_on ? 'checked' : ''}></div>
      <div class="perm-row"><span>异常扫码告警阈值<div class="b-meta">同一 IP 10 分钟内无效扫码达到此数触发风控告警</div></span><input id="qr37AlertTh" type="number" value="${c.alert_threshold || 10}" style="width:90px;"></div>
      <div style="margin-top:8px;"><button class="primary" onclick="saveQr37Cfg()">保存二维码配置</button></div>`;
    const d = await afetch('/admin/api/qrpay/qr37/records');
    const recs = (d && d.records) || [], scans = (d && d.scans) || [];
    const TN = { addfriend: '好友码', payreceive: '收款码' };
    if ($('qr37Records')) $('qr37Records').innerHTML = '<table><tr><th>生成时间</th><th>用户</th><th>类型</th><th>金额</th><th>是否被扫</th><th>扫码时间</th><th>状态</th><th></th></tr>' +
      (recs.map(r => `<tr><td style="white-space:nowrap;">${new Date(r.created_at).toLocaleString('zh-CN')}</td><td>${esc(r.username || ('#' + r.user_id))}</td><td>${TN[r.type] || r.type}</td><td>${r.amount_cents ? '¥' + (r.amount_cents / 100).toFixed(2) : '—'}</td><td>${r.scanned_at ? '是' : '否'}</td><td>${r.scanned_at ? new Date(r.scanned_at).toLocaleString('zh-CN') : '—'}</td><td>${r.status === 'active' ? (r.expires_at && r.expires_at < Date.now() ? '已过期' : '有效') : '已作废'}</td><td>${r.status === 'active' ? `<button data-xcarg1="${esc(r.jti)}" onclick="revokeQr37(this.dataset.xcarg1)">作废</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8">暂无签名码记录</td></tr>') + '</table>';
    if ($('qr37Scans')) $('qr37Scans').innerHTML = '<table><tr><th>时间</th><th>扫码人</th><th>结果</th><th>IP</th></tr>' +
      (scans.map(x => `<tr><td style="white-space:nowrap;">${new Date(x.created_at).toLocaleString('zh-CN')}</td><td>${esc(x.scanner_name || ('#' + x.scanner_id))}</td><td>${esc(x.result)}</td><td>${esc(x.ip || '')}</td></tr>`).join('') || '<tr><td colspan="4">暂无扫码日志</td></tr>') + '</table>';
  } catch (e) { if ($('qr37Cfg')) $('qr37Cfg').innerHTML = '<div class="err-card">二维码管理加载失败：' + esc(e.message || String(e)) + '</div>'; }
}
async function saveQr37Cfg() {
  await afetch('/admin/api/qrpay/qr37/config', { method: 'POST', body: { friend_ttl: $('qr37Ttl').value, receive_ttl_h: Number($('qr37RecvH').value) || 24, add_on: $('qr37AddOn').checked, alert_threshold: Number($('qr37AlertTh').value) || 10 } });
  toast('二维码配置已保存');
}
async function revokeQr37(jti) {
  if (!await aConfirm('作废这个二维码？作废后扫码会被拦截。', { danger: true, okText: '作废' })) return;
  await afetch('/admin/api/qrpay/qr37/revoke', { method: 'POST', body: { jti } });
  toast('已作废'); loadQr37Admin();
}
async function qrPayLoadLists() {
  const [orders, refunds, scans, bans] = await Promise.all([
    afetch('/admin/api/qrpay/orders'), afetch('/admin/api/qrpay/refunds'), afetch('/admin/api/qrpay/scan-logs'), afetch('/admin/api/qrpay/bans')]);
  const ST = { success: '成功', pending: '待支付', failed: '失败', refunded: '已退款', closed_timeout: '超时关闭' };
  if ($('qrOrders')) $('qrOrders').innerHTML = '<table><tr><th>时间</th><th>订单号</th><th>付款方</th><th>收款方</th><th>金额</th><th>手续费</th><th>状态</th></tr>' + (orders.map(o => '<tr><td style="white-space:nowrap;">' + new Date(o.created_at).toLocaleString('zh-CN') + '</td><td>' + esc(o.order_no) + '</td><td>' + esc(o.pay_name || ('#' + o.pay_uid)) + '</td><td>' + esc(o.receive_name || ('#' + o.receive_uid)) + '</td><td>¥' + (o.amount_cents / 100).toFixed(2) + '</td><td>¥' + ((o.fee_cents || 0) / 100).toFixed(2) + '</td><td>' + (ST[o.status] || o.status) + '</td></tr>').join('') || '<tr><td colspan="7">暂无订单</td></tr>') + '</table>';
  if ($('qrRefunds')) $('qrRefunds').innerHTML = '<table><tr><th>时间</th><th>订单号</th><th>申请人</th><th>退款额</th><th>原因</th><th>状态</th><th></th></tr>' + (refunds.map(r => '<tr><td style="white-space:nowrap;">' + new Date(r.created_at).toLocaleString('zh-CN') + '</td><td>' + esc(r.order_no) + '</td><td>#' + r.apply_uid + '</td><td>¥' + (r.amount_cents / 100).toFixed(2) + '</td><td>' + esc(r.reason || '') + '</td><td>' + ({ pending: '待审核', done: '已退款', rejected: '已驳回' }[r.status] || r.status) + '</td><td>' + (r.status === 'pending' ? '<button onclick="qrRefundHandle(' + r.id + ', true)">通过并退款</button> <button class="danger" onclick="qrRefundHandle(' + r.id + ', false)">驳回</button>' : '') + '</td></tr>').join('') || '<tr><td colspan="7">暂无退款申请</td></tr>') + '</table>';
  if ($('qrScans')) $('qrScans').innerHTML = '<table><tr><th>时间</th><th>用户</th><th>码</th><th>结果</th><th>IP</th></tr>' + (scans.map(x => '<tr><td style="white-space:nowrap;">' + new Date(x.created_at).toLocaleString('zh-CN') + '</td><td>#' + x.uid + '</td><td>' + esc(String(x.code_key).slice(0, 18)) + '</td><td>' + esc(x.result) + '</td><td>' + esc(x.ip || '') + '</td></tr>').join('') || '<tr><td colspan="5">暂无记录</td></tr>') + '</table>';
  if ($('qrBans')) $('qrBans').innerHTML = (bans.map(b => '<span style="margin:0 6px 6px 0;display:inline-block;background:var(--page);border:1px solid var(--line);border-radius:99px;padding:3px 10px;">🚫 ' + esc(b.username || ('#' + b.user_id)) + '（' + esc(b.reason || '风控') + '）<a href="javascript:void(0)" onclick="qrBanDel(' + b.user_id + ')">✕</a></span>').join('')) || '<span class="b-meta">暂无禁用</span>';
}
async function qrPaySave() {
  const body = { enabled: $('qrOn').checked, pay_enabled: $('qrPayOn').checked, paycode_enabled: $('qrPcOn').checked, merchant_fee_bp: Number($('qrFee').value) || 0, single_max_cents: Number($('qrSingleMax').value) || 0, paycode_ttl_sec: Number($('qrPcTtl').value) || 60, scan_rate_max: Number($('qrScanRate').value) || 30 };
  await afetch('/admin/api/qrpay/config', { method: 'POST', body }); toast('已保存');
}
async function qrRefundHandle(id, approve) {
  if (approve && !await aConfirm('确认通过并执行退款？将从收款方钱包扣回并原路退给付款方。')) return;
  if (!approve && !await aConfirm('驳回这条退款申请？')) return;
  try { await afetch('/admin/api/qrpay/refunds/' + id + '/handle', { method: 'POST', body: { approve } }); toast('已处理'); qrPayLoadLists(); } catch (e) { aAlert(e.message); }
}
async function qrBanAdd() {
  const uid = Number($('qrBanUid').value) || 0; if (!uid) { aAlert('填用户 ID'); return; }
  await afetch('/admin/api/qrpay/bans', { method: 'POST', body: { user_id: uid, reason: $('qrBanReason').value.trim() } }); toast('已禁用'); qrPayLoadLists();
}
async function qrBanDel(uid) { await afetch('/admin/api/qrpay/bans/' + uid, { method: 'DELETE' }); qrPayLoadLists(); }

/* ================= (24) 邮箱管理 ================= */
async function tabEmailAdm() {
  const d = await afetch('/admin/api/email/dashboard');
  const c = d.config || {};
  $('tabContent').innerHTML = `<h3>邮箱管理</h3>
    <div class="cards">
      <div class="card"><div class="b-meta">SMTP 状态</div><div style="font-size:15px;font-weight:600;">${d.configured ? '已配置' : '未配置（验证码走待发队列）'}</div></div>
      <div class="card"><div class="b-meta">待发队列</div><div style="font-size:15px;font-weight:600;">${d.queue.pending} 待发 · ${d.queue.sent} 已发 · ${d.queue.failed} 失败</div></div>
      <div class="card"><div class="b-meta">当前服务商</div><div style="font-size:15px;font-weight:600;">${esc(d.provider||'smtp')}</div></div>
      <div class="card"><div class="b-meta">本月邮件</div><div style="font-size:15px;font-weight:600;">${(d.monthly||{}).used||0} / ${(d.monthly||{}).cap||0}</div></div>
    </div>
    <div class="uc-sec">邮箱验证码登录（5.0.164）</div>
    <div class="toolbar">
      <label class="b-meta">服务商</label><select id="emProvider"><option value="resend" ${(d.provider==='resend')?'selected':''}>Resend（免费）</option><option value="smtp" ${(d.provider!=='resend')?'selected':''}>SMTP</option></select>
      <input id="emResendKey" type="password" placeholder="${(d.resend&&d.resend.key_set)?'Resend API Key 已保存（留空=不改）':'Resend API Key（re_...）'}">
      <input id="emResendFrom" placeholder="Resend 发件人，如 noreply@example.com" value="${esc((d.resend||{}).from||'')}">
      <label class="b-meta">月额度</label><input id="emMonthlyCap" type="number" value="${(d.monthly||{}).cap||3000}" style="width:90px;">
    </div>
    <div class="toolbar">
      <label class="b-meta"><input type="checkbox" class="sw" id="emLoginEnabled" ${(d.auth&&d.auth.enabled)?'checked':''}> 邮箱验证码登录</label>
      <label class="b-meta"><input type="checkbox" class="sw" id="emAutoRegister" ${(d.auth&&d.auth.autoRegister)?'checked':''}> 未注册邮箱自动注册</label>
      <label class="b-meta">有效期(分)</label><input id="emTtl" type="number" value="${(d.auth||{}).ttlMin||10}" style="width:64px;">
      <label class="b-meta">同邮箱间隔(秒)</label><input id="emRateSec" type="number" value="${(d.auth||{}).perEmailSec||60}" style="width:64px;">
      <label class="b-meta">邮箱/时</label><input id="emRateHour" type="number" value="${(d.auth||{}).perEmailHour||5}" style="width:56px;">
      <label class="b-meta">邮箱/天</label><input id="emRateDay" type="number" value="${(d.auth||{}).perEmailDay||10}" style="width:56px;">
      <label class="b-meta">IP/天</label><input id="emRateIp" type="number" value="${(d.auth||{}).perIpDay||20}" style="width:56px;">
      <label class="b-meta">错几次作废</label><input id="emMaxAtt" type="number" value="${(d.auth||{}).maxAttempts||5}" style="width:56px;">
    </div>
    <div class="uc-sec">发件人名称 / 头像 / 验证码邮件模板</div>
    <div class="toolbar"><img id="emAvatarImg" src="${esc((d.sender||{}).avatar||'')}" style="width:48px;height:48px;border-radius:12px;object-fit:cover;border:1px solid var(--line);">
    <input id="emSenderName" placeholder="发件人名称，如 小聊 XiaoChat" value="${esc((d.sender||{}).name||'')}" style="min-width:180px;">
    <input id="emSenderAvatar" placeholder="头像 URL（https://...）" value="${esc((d.sender||{}).avatar||'')}" style="min-width:260px;flex:1;" oninput="document.getElementById('emAvatarImg').src=this.value">
    <label class="b-meta">上传头像 <input id="emAvatarFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onchange="emailAvatarPick(this)"></label></div>
    <div class="b-meta">说明：发件人名称会显示在收件箱发件人处；头像显示在邮件正文品牌头。收件箱列表旁的品牌头像由 BIMI 决定，需域名 DMARC 强制策略+商标证书（VMC/CMC），Resend 本身不能直接设置，未配置 BIMI 时 QQ/163 等可能不显示列表头像，这是如实限制。</div>
    <div class="toolbar"><input id="emTplSubject" placeholder="主题模板 {label}{code}{minutes}{site}{username}" value="${esc((d.template||{}).subject||'')}" style="min-width:320px;flex:1;"></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:10px;">
      <label class="b-meta">纯文本正文模板（变量 {code} {minutes} {label} {site} {username} {sender} {avatar}）<textarea id="emTplBody" rows="12" style="width:100%;">${esc((d.template||{}).text||(d.template||{}).body||'')}</textarea></label>
      <label class="b-meta">HTML 正文模板（同变量，移动端适配）<textarea id="emTplHtml" rows="12" style="width:100%;">${esc((d.template||{}).html||'')}</textarea></label>
    </div>
    <div class="toolbar"><button onclick="emailTplPreview()">预览模板</button><button onclick="emailTplReset()">恢复正规默认模板</button>
    <button class="primary" onclick="email163Save()">保存邮箱登录设置</button><span class="b-meta" id="emTplResult"></span></div>
    <div id="emTplPreview" style="display:none;border:1px solid var(--line);border-radius:14px;overflow:hidden;margin:8px 0;"><div class="b-meta" id="emTplPreviewSubject" style="padding:10px 14px;"></div><iframe id="emTplFrame" sandbox="" style="width:100%;height:620px;border:0;background:#f3f5f7;"></iframe><pre id="emTplText" style="white-space:pre-wrap;padding:12px 14px;margin:0;"></pre></div>
    <div class="b-meta">Resend 免费版需先在 Resend 后台验证发信域名（SPF/DKIM 解析），发件人须为已验证域名下地址；密钥加密存储不回显。未配置时前台如实提示，不假装发送。</div>
    <div class="uc-sec">最近登录记录 / 强制下线</div>
    <div class="toolbar"><input id="emForceUid" type="number" placeholder="用户 ID" style="width:110px;"><button onclick="emailForceLogout()">强制下线全部设备</button><span class="b-meta" id="emForceResult"></span></div>
    <table><tr><th>时间</th><th>用户</th><th>IP</th><th>设备</th></tr>${(d.login_logs||[]).map(l=>'<tr><td style="white-space:nowrap;">'+new Date(l.created_at).toLocaleString('zh-CN')+'</td><td>#'+l.user_id+' '+esc(l.username||l.account||'')+'</td><td>'+esc(l.ip||'')+'</td><td>'+esc(String(l.ua||'').slice(0,60))+'</td></tr>').join('')||'<tr><td colspan="4">暂无登录记录</td></tr>'}</table>
    <div class="uc-sec">SMTP 配置（授权码加密存储，保存后永不回显明文）</div>
    <div class="toolbar"><label class="b-meta">服务商预设</label><select id="emPreset" onchange="emailPreset35(this.value)">
      <option value="">选择服务商（自动填主机/端口/加密）</option>
      <option value="qq">QQ 邮箱</option><option value="163">163 邮箱</option>
      <option value="aliyun">阿里云邮件推送</option><option value="tencent">腾讯云邮件推送</option>
      <option value="sendgrid">SendGrid</option><option value="custom">自定义</option></select>
      <span class="b-meta" id="emPresetSteps"></span></div>
    <div class="toolbar"><input id="emHost" placeholder="SMTP 主机，如 smtp.qq.com" value="${esc(c.host || '')}"><input id="emPort" type="number" value="${c.port || 465}" style="width:80px;"><input id="emUser" placeholder="发信账号" value="${esc(c.user || '')}"><input id="emPass" type="password" placeholder="${c.pass_set ? '授权码已保存（留空=不改）' : '填授权码或 SMTP 密码（非邮箱登录密码）'}"><input id="emFrom" placeholder="发件人邮箱" value="${esc(c.from || '')}"><input id="emFromName" placeholder="发件人名称" value="${esc(c.from_name || '')}" style="width:130px;"><label class="b-meta" style="display:inline-flex;align-items:center;gap:6px;"><input type="checkbox" class="sw" id="emSecure" ${c.secure ? 'checked' : ''}> SSL</label><button class="primary" onclick="emailCfgSave()">保存配置</button></div>
    <div class="toolbar"><input id="emTestTo" placeholder="测试收件人（留空=管理员绑定邮箱）" style="min-width:230px;"><button onclick="emailTestSend35(this)">发送测试邮件</button><span class="b-meta" id="emTestResult"></span></div>
    <div class="uc-sec">待发/发送队列（未配置 SMTP 时验证码在这里，供站长测试或转达）</div>
    <div class="toolbar"><button onclick="emailRetry()">重试发送待发队列</button></div>
    <table><tr><th>时间</th><th>收件人</th><th>主题</th><th>验证码</th><th>类型</th><th>状态</th><th>错误</th></tr>${(d.recent_queue || []).map(q => '<tr><td style="white-space:nowrap;">' + new Date(q.created_at).toLocaleString('zh-CN') + '</td><td>' + esc(q.to_email) + '</td><td>' + esc(q.subject) + '</td><td>' + (q.code ? '<b>' + q.code + '</b>' : '') + '</td><td>' + esc(q.kind || '') + '</td><td>' + q.status + '</td><td>' + esc(q.error || '') + '</td></tr>').join('') || '<tr><td colspan="7">队列为空</td></tr>'}</table>
    <div class="b-meta">未配置 SMTP 时，验证码类邮件会停在待发队列并在上表「验证码」列显示，站长可转达给用户测试；配置 SMTP 后点「重试发送」即可真实投递。限流策略：同邮箱 1 分钟 1 条、同账号 5 分钟 3 条。</div>
    <div class="uc-sec">临时邮箱域名黑名单</div>
    <div class="toolbar"><input id="emDom" placeholder="新增域名，如 mailinator.com"><button onclick="emailDomAdd()">添加</button></div>
    <div>${(d.disposable_domains || []).map(x => '<span style="margin:0 6px 6px 0;display:inline-block;background:var(--page);border:1px solid var(--line);border-radius:99px;padding:3px 10px;">' + esc(x) + ' <a href="javascript:void(0)" data-xcarg1="' + esc(x) + '" onclick="emailDomDel(this.dataset.xcarg1)">✕</a></span>').join('')}</div>
    <div class="uc-sec">邮箱操作日志</div>
    <div class="toolbar"><select id="emLogType"><option value="">全部</option><option value="bind">绑定</option><option value="change">换绑</option><option value="unbind">解绑</option><option value="reset">找回密码</option><option value="send_code_bind">发码·绑定</option><option value="send_code_reset">发码·找回</option><option value="register">邮箱注册</option><option value="login_code">验证码登录</option><option value="login_password">邮箱密码登录</option><option value="send_code_login">发码·登录</option></select><button onclick="emailLogsLoad()">筛选</button><button onclick="emailLogExport()">导出 CSV</button></div>
    <div id="emLogs">加载中…</div>`;
  emailLogsLoad();
}
async function emailCfgSave() {
  const body = { host: $('emHost').value.trim(), port: Number($('emPort').value) || 465, user: $('emUser').value.trim(), from: $('emFrom').value.trim(), from_name: $('emFromName').value.trim(), secure: $('emSecure').checked };
  const pw = $('emPass').value; if (pw) body.pass = pw;
  const r = await afetch('/admin/api/email/config', { method: 'POST', body });
  toast(r.configured ? '已保存，SMTP 已生效' : '已保存（SMTP 仍未完整配置）'); switchTab('emailadm');
}
async function email163Save() {
  const body = { provider: $('emProvider').value, resend_from: $('emResendFrom').value.trim(),
    monthly_cap: Number($('emMonthlyCap').value) || 0,
    email_login_enabled: $('emLoginEnabled').checked, email_auto_register: $('emAutoRegister').checked,
    email_code_ttl_min: Number($('emTtl').value) || 10, email_rate_email_sec: Number($('emRateSec').value) || 0,
    email_rate_email_hour: Number($('emRateHour').value) || 5, email_rate_email_day: Number($('emRateDay').value) || 10,
    email_rate_ip_day: Number($('emRateIp').value) || 20, email_code_max_attempts: Number($('emMaxAtt').value) || 5,
    template_subject: $('emTplSubject').value, template_body: $('emTplBody').value, template_html: $('emTplHtml').value, sender_name: $('emSenderName').value.trim(), sender_avatar: $('emSenderAvatar').value.trim() };
  if(window._emAvatarData) body.sender_avatar_data=window._emAvatarData;
  const k = $('emResendKey').value.trim(); if (k) body.resend_key = k;
  const r = await afetch('/admin/api/email/config', { method: 'POST', body });
  toast(r.configured ? '已保存，邮件服务已生效' : '已保存（邮件服务仍未完整配置）'); switchTab('emailadm');
}
function emailAvatarPick(inp){const f=inp.files&&inp.files[0];if(!f)return;if(f.size>300000){toast('头像请小于300KB');return;}const r=new FileReader();r.onload=()=>{window._emAvatarData=r.result;document.getElementById('emAvatarImg').src=r.result;$('emTplResult').textContent='头像已选择，点保存后生效';};r.readAsDataURL(f);}
async function emailTplPreview(){const r=await afetch('/admin/api/email/template-preview',{method:'POST',body:{template_subject:$('emTplSubject').value,template_body:$('emTplBody').value,template_html:$('emTplHtml').value,sender_name:$('emSenderName').value,sender_avatar:$('emSenderAvatar').value,username:'用户'}});
 $('emTplPreview').style.display='block';$('emTplPreviewSubject').textContent='主题：'+r.subject;$('emTplFrame').srcdoc=r.html;$('emTplText').textContent=r.text;}
async function emailTplReset(){if(!confirm('恢复正规默认模板？当前自定义主题/正文将被清空'))return;await afetch('/admin/api/email/config',{method:'POST',body:{template_reset:true}});toast('已恢复默认模板');switchTab('emailadm');}
async function emailForceLogout() {
  const uid = Number($('emForceUid').value || 0);
  if (!uid) { toast('先填用户 ID'); return; }
  if (!confirm('确定强制下线用户 #' + uid + ' 的全部设备？')) return;
  const r = await afetch('/admin/api/email/force-logout', { method: 'POST', body: { uid } });
  $('emForceResult').textContent = r.msg || '已下线'; toast(r.msg || '已强制下线');
}
async function emailRetry() { const r = await afetch('/admin/api/email/retry', { method: 'POST', body: {} }); toast('重发完成：成功 ' + (r.sent || 0) + '，失败 ' + (r.failed || 0)); switchTab('emailadm'); }
/* (35·C) 服务商预设：自动填 host/port/加密 + 开通步骤小字；密码框填授权码或 SMTP 密码（非邮箱登录密码） */
const EMAIL_PRESETS35 = {
  qq: { host: 'smtp.qq.com', port: 465, secure: true, steps: '开通步骤：登录 QQ 邮箱网页端 → 设置 → 账户 → 开启 POP3/SMTP 服务 → 生成「授权码」，把授权码填进密码框（不是 QQ 密码）。' },
  163: { host: 'smtp.163.com', port: 465, secure: true, steps: '开通步骤：登录 163 邮箱网页端 → 设置 → POP3/SMTP/IMAP → 开启 SMTP 服务 → 设置「客户端授权密码」，把授权密码填进密码框（不是邮箱登录密码）。' },
  aliyun: { host: 'smtpdm.aliyun.com', port: 465, secure: true, steps: '开通步骤：阿里云控制台 → 邮件推送 → 发信域名（完成 SPF/DKIM 解析）→ 发信地址 → 为发信地址设置 SMTP 密码，把该密码填进密码框；发信账号填发信地址。' },
  tencent: { host: 'smtp.qcloudmail.com', port: 465, secure: true, steps: '开通步骤：腾讯云控制台 → 邮件推送 → 发信域名（完成 DNS 验证）→ 发信地址 → 设置 SMTP 密码，把该密码填进密码框；发信账号填发信地址。' },
  sendgrid: { host: 'smtp.sendgrid.net', port: 587, secure: false, steps: '开通步骤：SendGrid 控制台 → Settings → API Keys 创建 Key；发信账号固定填 apikey，密码框填 API Key；发件人邮箱须是已验证的 Sender。' },
  custom: { host: '', port: 465, secure: true, steps: '自定义：按你的邮件服务商文档填写主机/端口；465 一般开 SSL，587 一般关 SSL（STARTTLS）。密码填服务商给的授权码或 SMTP 密码。' },
};
function emailPreset35(key) {
  const p = EMAIL_PRESETS35[key]; const steps = $('emPresetSteps');
  if (!p) { if (steps) steps.textContent = ''; return; }
  if (p.host) $('emHost').value = p.host;
  $('emPort').value = p.port; $('emSecure').checked = !!p.secure;
  if (steps) steps.textContent = p.steps;
}
async function emailTestSend35(btn) {
  const out = $('emTestResult');
  btn.disabled = true; if (out) out.textContent = '发送中…（先确保已点「保存配置」）';
  const r = await afetch('/admin/api/email/test', { method: 'POST', body: { to: $('emTestTo').value.trim() } });
  btn.disabled = false;
  if (out) out.textContent = r.sent ? ('测试邮件已发送到 ' + (r.to || '') + '，请去收件箱确认') : ('发送失败：' + (r.error || '未知错误'));
  toast(r.sent ? '测试邮件已发送' : '测试邮件发送失败，详见页面提示');
}
async function emailDomAdd() { const v = $('emDom').value.trim(); if (!v) return; await afetch('/admin/api/email/domains', { method: 'POST', body: { domain: v } }); toast('已添加'); switchTab('emailadm'); }
async function emailDomDel(d) { await afetch('/admin/api/email/domains', { method: 'POST', body: { domain: d, remove: true } }); switchTab('emailadm'); }
async function emailLogsLoad() {
  const t = ($('emLogType') || {}).value || '';
  const rows = await afetch('/admin/api/email/logs' + (t ? '?type=' + encodeURIComponent(t) : ''));
  if ($('emLogs')) $('emLogs').innerHTML = '<table><tr><th>时间</th><th>用户</th><th>操作</th><th>邮箱（脱敏）</th><th>结果</th><th>IP</th></tr>' + (rows.map(r => '<tr><td style="white-space:nowrap;">' + new Date(r.created_at).toLocaleString('zh-CN') + '</td><td>#' + r.uid + '</td><td>' + esc(r.op_type || '') + '</td><td>' + esc(r.email_masked || '') + '</td><td>' + esc(r.detail || '') + '</td><td>' + esc(r.ip || '') + '</td></tr>').join('') || '<tr><td colspan="6">暂无日志</td></tr>') + '</table>';
}
async function emailLogExport() {
  const t = ($('emLogType') || {}).value || '';
  const r = await fetch('/admin/api/email/export' + (t ? '?type=' + encodeURIComponent(t) : ''), { headers: { Authorization: 'Bearer ' + atoken } });
  const blob = await r.blob(); const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'email-log.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ================= (37·J2) 后台自定义选择器 pickAdm37 =================
   背景：原生 <select> 在手机端弹出系统大列表（字号巨大、与后台设计语言完全脱节，见用户截图）。
   做法与前台 pick32 同思路的 admin 版：原 select 保留在 DOM（value/change 契约不变，
   既有表单读取与 onchange 全部照常），仅隐藏其外观，代之以同设计语言按钮 + 玻璃底部弹层
   （线性单选圆点、后台字号）。#adminView 内所有单选 select 自动接管（含邀请码类型、AI 配置、
   安全特征类型、IP 名单类型、SCA 等级等主要表单）；多选 select 不动。 */
function pickSheet37(title, options, current) {
  return new Promise(resolve => {
    const mask = document.createElement('div');
    mask.className = 'pick37-mask';
    mask.innerHTML = `<div class="pick37-sheet"><div class="pick37-title">${esc(title || '请选择')}</div>${options.map((o, i) => `<button type="button" class="pick37-opt ${String(o.value) === String(current) ? 'on' : ''}" data-i="${i}"><span class="dot"></span><span>${esc(o.label)}</span></button>`).join('')}</div>`;
    document.body.appendChild(mask);
    const close = v => { mask.remove(); resolve(v); };
    mask.addEventListener('click', e => { if (e.target === mask) close(null); });
    mask.querySelectorAll('.pick37-opt').forEach(b => b.onclick = () => close(options[Number(b.dataset.i)].value));
  });
}
window.pickAdm37 = pickSheet37;
function enhanceSelects37() {
  document.querySelectorAll('#adminView select:not([data-pick37done])').forEach(sel => {
    sel.setAttribute('data-pick37done', '1');
    if (sel.multiple || sel.size > 1 || sel.__xc1287btn) return;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'pick37-btn';
    const sync = () => { const o = sel.options[sel.selectedIndex]; btn.innerHTML = '<span>' + esc(o ? o.textContent : '') + '</span><span style="color:var(--sub);">⌄</span>'; };
    sync();
    btn.onclick = async () => {
      const opts = [...sel.options].map(o => ({ value: o.value, label: o.textContent }));
      const v = await pickSheet37(sel.getAttribute('data-pick-title') || '请选择', opts, sel.value);
      if (v === null || String(v) === String(sel.value)) return;
      sel.value = v; sync();
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    };
    sel.style.display = 'none';
    sel.after(btn);
  });
}
try {
  const _mo37 = new MutationObserver(() => enhanceSelects37());
  _mo37.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', enhanceSelects37);
  enhanceSelects37();
} catch {}

/* ---------- (R-update) 版本管理：上传 APK / 设为最新 / 删除 ---------- */
async function tabAppVersions() {
  const rows = await afetch('/admin/api/app-versions');
  const fmtMB = n => (n / 1048576).toFixed(2) + ' MB';
  const cur = { user: (rows || []).find(r => r.app === 'user' && r.is_active), admin: (rows || []).find(r => r.app === 'admin' && r.is_active) };
  const curLine = a => cur[a] ? ('v' + esc(cur[a].version_name) + '（code ' + cur[a].version_code + '）') : '尚未发布';
  $('tabContent').innerHTML = `<h2 style="margin-bottom:14px;">版本管理</h2>
    <div style="border:1px solid #e5e7eb; border-radius:12px; padding:16px; margin-bottom:18px; background:var(--card,#fff);">
      <h3 style="margin:0 0 8px;">上传新版本 APK</h3>
      <div style="color:#94a3b8; font-size:13px; line-height:1.8;">当前线上最新版：用户端 <b>${curLine('user')}</b> · 后台端 <b>${curLine('admin')}</b><br>
      上传后点「设为最新」才会推送给用户；用户在 App 里点版本号检查更新即可直接下载安装。<b>切记：所有版本必须用同一个签名密钥、同一个包名发布</b>，否则用户无法覆盖安装、还会被迫重新登录。</div>
      <div class="toolbar" style="margin-top:10px;"><span style="color:#94a3b8;">应用</span>
        <select id="avApp"><option value="user">用户端 App</option><option value="admin">后台端 App</option></select>
        <span style="color:#94a3b8;">version_code（填数字，如 ${Math.max(0,...(rows||[]).map(r=>r.version_code||0))+1}）</span><input id="avCode" type="number" min="1" step="1" value="${Math.max(0,...(rows||[]).map(r=>r.version_code||0))+1}" style="width:170px;">
        <span style="color:#94a3b8;">version_name（填版本号，如 5.0.25）</span><input id="avName" placeholder="如 5.0.25" style="width:120px;"></div>
      <div style="color:#b45309; font-size:13px;">注意：version_code 填纯数字且必须比当前最新版大，version_name 填带点的版本号，两格不要填反。</div>
      <div class="toolbar"><label style="display:flex; gap:7px; align-items:center;"><input type="checkbox" class="sw" id="avForce">强制更新（用户不更新无法继续用）</label></div>
      <div style="margin:8px 0;"><div style="color:#94a3b8; font-size:13px; margin-bottom:5px;">更新说明（展示给用户）</div>
        <textarea id="avLog" rows="4" style="width:100%; box-sizing:border-box; font-size:13.5px; line-height:1.7; padding:10px; border:1px solid #d9dee6; border-radius:8px;" placeholder="例：修复登录页排版；新增班级课程表"></textarea></div>
      <div class="toolbar"><input type="file" id="avFile" accept=".apk,application/vnd.android.package-archive" style="width:auto;">
        <button class="primary" id="avUpload">上传 APK</button><span class="msg" id="avMsg"></span></div>
    </div>
    <div style="border:1px solid #e5e7eb; border-radius:12px; padding:16px;">
      <h3 style="margin:0 0 10px;">已发布版本</h3>
      <div id="avList">${(rows || []).length ? '' : '<div class="muted">暂无版本，先上传一个 APK</div>'}</div>
    </div>`;
  const list = $('avList');
  if (rows && rows.length) {
    list.innerHTML = rows.map(r => `<div style="display:flex; align-items:center; gap:10px; padding:9px 0; border-bottom:1px dashed #e5e7eb; font-size:13.5px; flex-wrap:wrap;">
      <b>${r.app === 'admin' ? '后台端' : '用户端'}</b>
      <span>v${esc(r.version_name)}（code ${r.version_code}）</span>
      ${r.is_active ? '<span style="background:#2F3440; color:#fff; border-radius:6px; padding:1px 8px; font-size:12px;">线上最新</span>' : ''}
      ${r.force_update ? '<span style="background:#E54D42; color:#fff; border-radius:6px; padding:1px 8px; font-size:12px;">强制更新</span>' : ''}
      <span style="color:#94a3b8;">${fmtMB(r.file_size)} · ${fmtT(r.created_at)} · 下载 ${r.download_count} 次</span>
      <span style="color:#94a3b8; font-size:12px;" title="${esc(r.sha256)}">SHA256 ${esc(String(r.sha256).slice(0, 12))}…</span>
      <span style="flex:1"></span>
      ${r.is_active ? '' : '<button class="ghost small" onclick="avActivate(' + r.id + ')">设为最新</button>'}
      <button class="ghost small" onclick="avDelete(${r.id})">删除</button>
      ${r.changelog ? '<div style="flex-basis:100%; color:#64748b; font-size:12.5px; white-space:pre-wrap;">' + esc(r.changelog) + '</div>' : ''}
    </div>`).join('');
  }
  window.avActivate = async (id) => {
    await afetch('/admin/api/app-versions/' + id + '/activate', { method: 'POST', body: {} });
    toast('已设为线上最新版');
    switchTab('appversions');
  };
  window.avDelete = async (id) => {
    if (!await aConfirm('确认删除这个版本？安装包文件会一并删除。', { danger: true, okText: '删除' })) return;
    await afetch('/admin/api/app-versions/' + id, { method: 'DELETE' });
    toast('已删除');
    switchTab('appversions');
  };
  $('avUpload').onclick = async () => {
    const f = $('avFile').files && $('avFile').files[0];
    if (!f) { $('avMsg').textContent = '先选择 APK 文件'; return; }
    const code = Math.floor(Number($('avCode').value));
    const name = $('avName').value.trim();
    if (!code || code < 1) { $('avMsg').textContent = 'version_code 须为正整数（填纯数字）'; return; }
    if (!name) { $('avMsg').textContent = 'version_name 必填（填带点的版本号，如 5.0.25）'; return; }
    if (!/^\d+\.\d+\.\d+$/.test(name)) { $('avMsg').textContent = 'version_name 格式不对，应是带点的版本号（如 5.0.25），不要填纯数字'; return; }
    const curMax = Math.max(0, ...(rows || []).filter(r => r.app === $('avApp').value).map(r => r.version_code || 0));
    if (code <= curMax) { $('avMsg').textContent = 'version_code 必须比当前最新版大（当前 ' + curMax + '，请填 ' + (curMax + 1) + ' 或更大）'; return; }
    if (code < 100 && /^5\./.test(name)) { $('avMsg').textContent = 'version_code 看起来填小了：5.0.x 系列 code 应为三位数（如 178），请核对不要只填个位数'; return; }
    const fd = new FormData();
    fd.append('file', f);
    fd.append('app', $('avApp').value);
    fd.append('version_code', String(code));
    fd.append('version_name', name);
    fd.append('changelog', $('avLog').value);
    fd.append('force_update', $('avForce').checked ? '1' : '0');
    const upBtn = $('avUpload');
    if (upBtn.disabled) return; /* 防连点：重复上传同一 APK */
    upBtn.disabled = true; upBtn.textContent = '上传中…';
    $('avMsg').textContent = '上传中…（大文件请勿关页）';
    try {
      const r = await fetch('/admin/api/app-versions/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + atoken }, body: fd });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || (d.code !== undefined && d.code !== 0)) throw new Error(d.msg || '上传失败');
      $('avMsg').textContent = '上传成功，点列表里「设为最新」即可推送';
      toast('APK 上传成功');
      switchTab('appversions');
    } catch (e) { $('avMsg').textContent = '上传失败：' + e.message; }
    finally { const b = $('avUpload'); if (b) { b.disabled = false; b.textContent = '上传 APK'; } }
  };
}

/* ---------- (R-retention) 留存与活跃面板 ---------- */
async function tabRetention() {
  const d = await afetch('/admin/api/retention/stats');
  const metric = (lbl, num, sub) => `<div class="metric"><div class="m-lbl"><span>${lbl}</span></div><div class="m-num">${num}</div><div class="m-sub">${sub || ''}</div></div>`;
  const pct = v => v === null || v === undefined ? '—' : v + '%';
  const featTable = rows => `<table><thead><tr><th>功能</th><th class="n">使用人数</th><th class="n">占活跃用户</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.label)}</td><td class="n">${r.users}</td><td class="n">${pct(r.rate)}</td></tr>`).join('')}</tbody></table>`;
  $('tabContent').innerHTML = `<h2 style="margin-bottom:16px;">留存与活跃</h2>
  <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(180px,1fr)); gap:16px; margin-bottom:16px;">
    ${metric('日活 DAU', d.dau, '今日活跃用户')}
    ${metric('周活 WAU', d.wau, '近 7 天活跃用户')}
    ${metric('月活 MAU', d.mau, '近 30 天活跃用户')}
    ${metric('日活率', pct(d.dauRate), 'DAU / 总用户 ' + d.totalUsers)}
    ${metric('今日新增', d.newToday, '近 7 天新增 ' + d.new7)}
    ${metric('流失用户', d.churned, '14 天未活跃')}
    ${metric('今日签到', d.checkinToday, '签到率 ' + pct(d.checkinRate))}
    ${metric('今日任务领奖人数', d.taskDoneUsers, '完成并领取每日/每周任务')}
  </div>
  <div class="card" style="margin-bottom:16px;"><h3 style="margin-bottom:10px;">注册批次留存（cohort：第 N 天当天仍活跃占比）</h3>
    <table><thead><tr><th>口径</th><th class="n">批次人数</th><th class="n">留存人数</th><th class="n">留存率</th></tr></thead>
    <tbody>${d.cohorts.map(c => `<tr><td>${c.days === 1 ? '次日留存' : c.days + ' 日留存'}（${c.days} 天前注册）</td><td class="n">${c.cohort}</td><td class="n">${c.retained}</td><td class="n">${pct(c.rate)}</td></tr>`).join('')}</tbody></table>
    <div class="empty-tip" style="text-align:left;">活跃口径：daily_activity 打点（任意已登录接口调用记当日活跃）∪ 登录日志；功能上线前的历史以登录日志回填，次日留存需积累一天数据后才有值。</div>
  </div>
  <div class="card" style="margin-bottom:16px;"><h3 style="margin-bottom:10px;">近 14 天 DAU / 新增趋势</h3>${lineChart(d.trend.map(r => ({ day: r.day, cnt: r.dau })))}
    <div class="empty-tip" style="text-align:left;">新增：${d.trend.map(r => esc(r.day.slice(5)) + ' +' + r.newUsers).join(' · ')}</div>
  </div>
  <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr)); gap:16px; margin-bottom:16px;">
    <div class="card"><h3 style="margin-bottom:10px;">功能使用率（近 7 天）</h3>${featTable(d.features7)}</div>
    <div class="card"><h3 style="margin-bottom:10px;">功能使用率（近 30 天）</h3>${featTable(d.features30)}</div>
  </div>
  <div class="card"><h3 style="margin-bottom:10px;">留存配置</h3>
    <div style="display:flex; flex-direction:column; gap:10px; max-width:560px;">
      <label>系统开关 <select id="retCfgEnabled"><option value="1" ${d.config.enabled ? 'selected' : ''}>开启</option><option value="0" ${d.config.enabled ? '' : 'selected'}>关闭（不发新奖励）</option></select></label>
      <label>金币日上限（分，默认 500=¥5） <input id="retCfgCoinCap" type="number" min="0" value="${d.config.coinDailyCap}"></label>
      <label>今日话题标签 <input id="retCfgTopicTag" value="${esc(d.config.topic.tag)}"></label>
      <label>今日话题文案 <input id="retCfgTopic" value="${esc(d.config.topic.text)}" style="width:100%;"></label>
      <div><button class="primary" id="retCfgSave">保存配置</button> <span class="preview" style="color:var(--sub);">保存走配置中心留版本，可在站点设置里回滚。</span></div>
    </div>
  </div>`;
  $('retCfgSave').onclick = async () => {
    try {
      const posts = [
        ['retention_enabled', $('retCfgEnabled').value],
        ['retention_daily_coin_cap_cents', $('retCfgCoinCap').value],
        ['retention_topic_tag', $('retCfgTopicTag').value],
        ['retention_topic', $('retCfgTopic').value],
      ];
      for (const [key, value] of posts) await afetch('/admin/api/retention/config', { method: 'POST', body: { key, value } });
      toast('已保存'); switchTab('retention');
    } catch (e) { toast(e.message || '保存失败'); }
  };
}

/* (v1.12.1) 性能概览 · 加速引擎：全站真实性能数据 + 用户端开关默认值 */
async function tabPerfAdm() {
  const d = await afetch('/admin/api/perf/overview');
  const ms = v => v == null ? '暂无数据' : v + ' ms';
  const metric = (lbl, num, sub) => `<div class="metric"><div class="m-lbl"><span>${lbl}</span></div><div class="m-num">${num}</div><div class="m-sub">${sub || ''}</div></div>`;
  const sw = (k, lbl, sub) => `<div style="display:flex;align-items:center;gap:12px;padding:12px 2px;border-bottom:1px solid var(--border,#e3e6ec)">
    <div style="flex:1"><b>${lbl}</b><div style="color:var(--sub);font-size:12.5px;margin-top:2px">${sub}</div></div>
    <input type="checkbox" class="sw" data-perf-def="${k}" ${d.defaults[k] ? 'checked' : ''} aria-label="${lbl}"></div>`;
  $('tabContent').innerHTML = `<h2 style="margin-bottom:6px;">性能概览 · 加速引擎</h2>
    <p style="color:var(--sub);font-size:13px;margin:0 0 16px">数据来自用户手机真实采样（近 ${d.windowDays} 天 ${d.samples} 条 · ${d.users} 位用户）与服务端接口实测；没有采样时显示暂无数据，不编数。</p>
    <div class="metrics">
      ${metric('用户网络延迟（平均）', ms(d.latencyAvgMs), '中位 ' + ms(d.latencyP50Ms) + ' · 95 分位 ' + ms(d.latencyP95Ms))}
      ${metric('App 启动用时（平均）', d.startupAvgMs == null ? '暂无数据' : (d.startupAvgMs / 1000).toFixed(2) + ' 秒', '用户端实测上报')}
      ${metric('本地秒开占比（平均）', d.cacheHitRateAvg == null ? '暂无数据' : Math.round(d.cacheHitRateAvg * 100) + '%', '秒开 ' + d.cacheHits + ' 次 · 联网取 ' + d.cacheMiss + ' 次')}
      ${metric('省下的流量（估算）', fmtBytes(d.savedBytes), '按命中×缓存平均大小估算')}
    </div>
    <div class="metrics">
      ${metric('服务端接口耗时中位', ms(d.apiWindow.p50Ms), '最近 ' + d.apiWindow.count + ' 个接口请求实测')}
      ${metric('服务端接口耗时 95 分位', ms(d.apiWindow.p95Ms), '越低越好')}
      ${metric('采样版本分布', d.versions.length ? d.versions.map(v => esc(v.v) + '×' + v.c).join(' · ') : '暂无数据', '近 7 天上报版本')}
      ${metric('事件循环延迟 p95', d.eventLoop && d.eventLoop.available ? d.eventLoop.p95Ms + ' ms' : '暂无数据', d.eventLoop && d.eventLoop.available ? '中位 ' + d.eventLoop.p50Ms + ' ms · 最大 ' + d.eventLoop.maxMs + ' ms，越高说明服务端越堵' : '')}
    </div>
    <div class="chart-card"><h3>最慢接口（服务端实测，最近窗口）</h3>
    ${d.slowestApis.length ? `<table style="width:100%;font-size:13px;border-collapse:collapse"><tr style="text-align:left;color:var(--sub)"><th style="padding:6px">接口</th><th>次数</th><th>平均</th><th>p95</th><th>最慢</th><th>5xx</th></tr>
      ${d.slowestApis.map(x => `<tr style="border-top:1px solid var(--border,#e3e6ec)"><td style="padding:6px">${esc(x.path)}</td><td>${x.count}</td><td>${x.avgMs} ms</td><td>${x.p95Ms == null ? '-' : x.p95Ms + ' ms'}</td><td>${x.maxMs} ms</td><td>${x.errors}</td></tr>`).join('')}</table>`
      : '<div class="empty-tip">暂无接口计时数据（重启后开始累计）</div>'}
    </div>
    <div class="chart-card"><h3>用户端加速引擎开关默认值</h3>
      <p style="color:var(--sub);font-size:12.5px;margin:0 0 6px">用户没在自己手机上改过时，采用这里的默认值；改过以用户自己的为准。</p>
      ${sw('prefetch', '智能预取', '空闲提前备好常用页面数据')}
      ${sw('localCache', '本地缓存', '页面数据存手机，打开先显示')}
      ${sw('saveData', '省流量模式', '停预取、图片按需加载')}
      ${sw('smoothAnim', '流畅优先', '关动画与毛玻璃特效')}
      ${sw('autoClean', '自动清理缓存', '清超过 7 天的过期缓存')}
    </div>`;
  document.querySelectorAll('[data-perf-def]').forEach(inp => {
    inp.onchange = async () => {
      try {
        await afetch('/admin/api/perf/defaults', { method: 'POST', body: { [inp.dataset.perfDef]: inp.checked ? 1 : 0 } });
        toast('已保存默认值'); switchTab('perfadm');
      } catch (e) { toast(e.message || '保存失败'); }
    };
  });
}

/* (156) 修改信誉分：设新分或加减分 + 原因 */
async function creditScoreAdmin156(uid, cur) {
  const val = await aPrompt('修改信誉分（当前 ' + cur + ' 分）：填新分 0-1000，或填 +50 / -50 表示加减', String(cur));
  if (val === null || String(val).trim() === '') return;
  const reason = await aPrompt('修改原因（必填，写审计）', '');
  if (!reason) return toast('请填写原因');
  const t = String(val).trim();
  const body = /^[+-]/.test(t) ? { delta: Number(t), reason } : { score: Number(t), reason };
  if (!Number.isFinite(body.delta != null ? body.delta : body.score)) return toast('信誉分必须是数字');
  if (!await aConfirm('确认修改信誉分？当前 ' + cur + ' 分，' + (body.delta != null ? ('加减 ' + body.delta + ' 分') : ('设为 ' + body.score + ' 分')) + '，保存立即生效。')) return;
  const d = await afetch('/admin/api/users/' + uid + '/credit-score', { method: 'POST', body });
  toast('信誉分 ' + d.before + ' → ' + d.credit_score + '，贷款额度 ¥' + ((d.credit_limit_cents || 0) / 100).toFixed(2));
  openUcDetail(uid);
}

/* 5.0.170 云盘管理：容量后台可配 */
async function tabCloud170Adm(){
 const d=await afetch('/admin/api/cloud170/config');
 $('tabContent').innerHTML=`<h3>☁️ 云盘管理</h3><div class="cards"><div class="card"><div class="b-meta">全站已用</div><div style="font-size:18px;font-weight:700">${(d.total_used/1048576).toFixed(1)} MB</div></div><div class="card"><div class="b-meta">文件数</div><div style="font-size:18px;font-weight:700">${d.total_files}</div></div></div>
 <div class="toolbar"><label class="b-meta"><input type="checkbox" class="sw" id="cloud170Enabled" ${d.enabled?'checked':''}> 开启云盘</label>
 <label class="b-meta">每用户容量 MB</label><input id="cloud170Quota" type="number" value="${d.quotaMb}">
 <label class="b-meta">单文件上限 MB</label><input id="cloud170Max" type="number" value="${d.maxFileMb}">
 <button class="primary" onclick="cloud170Save()">保存并立即生效</button></div>
 <p class="b-meta">支持所有格式、文件夹批量、分片断点续传、预览、分享链接；不做人为限速，实际速度取决于服务器带宽和用户网络。</p>`;
}
async function cloud170Save(){await afetch('/admin/api/cloud170/config',{method:'POST',body:{enabled:$('cloud170Enabled').checked,quota_mb:Number($('cloud170Quota').value),max_file_mb:Number($('cloud170Max').value)}});toast('云盘配置已保存并立即生效');switchTab('cloud170adm');}
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
