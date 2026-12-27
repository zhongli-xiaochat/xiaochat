/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (28) 后台前端 + 管理员人脸核验（⑨）+ 后台扫脸登录
* 与 admin.js 的页签体系并行：自带导航按钮与渲染（admin.js 只绑定它解析时已存在的按钮）。
* 高危接口的人脸门走 fetch 拦截：命中 FACE_REQUIRED 时拉起管理员扫脸，拿到一次性 ticket 后自动重试原请求。 */
'use strict';
(() => {
const $f = id => document.getElementById(id);
const escF = s => String(s?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const waitF = ms => new Promise(r => setTimeout(r, ms));
const ACTION_TXT = { blink: '请眨眨眼', turn: '请缓慢向左转头，再回正', nod: '请轻轻点一下头', mouth: '请张开嘴巴'};
const SWITCHES = [['face_master_on', '平台总开关'], ['face_login_on', '扫脸登录'], ['face_recover_on', '人脸找回'], ['face_pay_on', '扫脸支付'], ['face_guard_on', '敏感操作核验'], ['face_stock_on', '股票风控人脸'], ['face_trade_on', '大额交易人脸（关=全站密码直付）'], ['face_game_on', '相似度小游戏'], ['face_admin_on', '管理员人脸核验'], ['face_fraud_on', '风控防盗（仅提醒，不拦密码登录）']];

/* ---------- 管理员扫脸采集（调用用户侧 /api/face 接口，管理员 token 即用户 JWT） ---------- */
async function adminFaceCapture(purpose) {
const tok = localStorage.getItem('xc_admin_token') || '';
const chRes = await fetch('/api/face/challenge', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok}, body: JSON.stringify({ purpose})});
const ch = await chRes.json().catch(() => ({}));
if (!chRes.ok) throw new Error(ch.msg || '无法发起人脸核验');
const mask = document.createElement('div');
mask.style.cssText = 'position:fixed;inset:0;background:rgba(15,18,26,.55);backdrop-filter:blur(10px);z-index:3000;display:flex;align-items:center;justify-content:center';
mask.innerHTML = `<div style="background:#fff;border-radius:20px;padding:22px;width:320px;text-align:center">
<div style="font-size:16px;font-weight:700">管理员人脸核验</div>
<div style="width:200px;height:200px;border-radius:50%;overflow:hidden;margin:14px auto;border:3px solid rgba(0,113,227,.5);background:#101319"><video id="afcVideo" playsinline muted style="width:100%;height:100%;object-fit:cover;transform:scaleX(-1)"></video></div>
<div id="afcStatus" style="font-size:14px;font-weight:600;color:#0071e3;min-height:20px">正在打开摄像头…</div>
<button id="afcCancel" style="margin-top:12px;padding:9px 22px;border:none;border-radius:10px;background:rgba(120,130,150,.14);font-size:14px;cursor:pointer">取消</button></div>`;
document.body.appendChild(mask);
let stream = null, cancelled = false;
$f('afcCancel').onclick = () => { cancelled = true;};
const cleanup = () => { if (stream) { try { stream.getTracks().forEach(t => t.stop());} catch {}} mask.remove();};
try {
stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'user' }, width: { ideal: 480 }, height: { ideal: 640 }, advanced: [{ zoom: 1 }] }, audio: false } /* (v1.16.1) 默认 1 倍 */);
const v = $f('afcVideo'); v.srcObject = stream; await v.play().catch(() => {});
const snap = () => { const c = document.createElement('canvas'); c.width = 480; c.height = 640; const x = c.getContext('2d'); const vw = v.videoWidth || 480, vh = v.videoHeight || 640; const sc = Math.max(480 / vw, 640 / vh); x.drawImage(v, (480 - vw * sc) / 2, (640 - vh * sc) / 2, vw * sc, vh * sc); return c.toDataURL('image/jpeg', 0.72);};
const st = t => { const el = $f('afcStatus'); if (el) el.textContent = t;};
st('请正视镜头'); await waitF(650); if (cancelled) { cleanup(); return null;}
const f0 = snap();
st(ACTION_TXT[ch.action] || '请按提示做动作'); await waitF(1150); if (cancelled) { cleanup(); return null;}
const f1 = snap(); await waitF(1150); if (cancelled) { cleanup(); return null;}
const f2 = snap();
st('正在核验…');
const vr = await fetch('/api/face/verify', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok}, body: JSON.stringify({ purpose, challenge_id: ch.challenge_id, frames: [f0, f1, f2]})});
const vd = await vr.json().catch(() => ({}));
cleanup();
if (!vr.ok) throw new Error(vd.msg || '核验失败');
return vd.ticket;
} catch (e) { cleanup(); throw e;}
}
window.adminFaceVerify28 = async () => {
const t = await adminFaceCapture('admin');
if (t) { sessionStorage.setItem('xc_admin_face_ticket', t); sessionStorage.setItem('xc_admin_face_ticket_at', String(Date.now()));}
return t;
};

/* ---------- 高危接口 fetch 拦截：带 ticket + FACE_REQUIRED 自动核验重试 ---------- */
const GATED = [
{ m: 'GET', re: /^\/admin\/api\/(users\/export\.csv|export\/|platform\/export)/},
{ m: 'POST', re: /^\/admin\/api\/stock27\/control/},
{ m: 'PUT', re: /^\/admin\/api\/loc25\/policy/},
];
const _fetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
const url = typeof input === 'string'? input: (input && input.url) || '';
const method = ((init && init.method) || (typeof input!== 'string' && input && input.method) || 'GET').toUpperCase();
const path = url.replace(/^https?:\/\/[^/]+/, '');
const gated = GATED.some(g => g.m === method && g.re.test(path));
if (!gated) return _fetch(input, init);
const withTicket = t => {
const headers = new Headers((init && init.headers) || (typeof input!== 'string' && input && input.headers) || {});
if (t) headers.set('x-face-ticket', t);
return _fetch(input, {...(init || {}), headers});
};
let ticket = sessionStorage.getItem('xc_admin_face_ticket') || '';
let resp = await withTicket(ticket);
if (resp.status === 403) {
const clone = resp.clone();
const d = await clone.json().catch(() => ({}));
if (d && d.code === 'FACE_REQUIRED') {
try {
const t2 = await window.adminFaceVerify28();
if (t2) { sessionStorage.removeItem('xc_admin_face_ticket'); resp = await withTicket(t2);}
} catch (e) { /* 核验失败：把原始 403 响应交回调用方展示 */}
}
}
return resp;
};

/* ---------- 密码二次确认小弹窗（改全局参数/清模板/一键全关用） ---------- */
function pwConfirm28(title) {
return new Promise(resolve => {
const mask = document.createElement('div');
mask.style.cssText = 'position:fixed;inset:0;background:rgba(15,18,26,.45);z-index:2900;display:flex;align-items:center;justify-content:center';
mask.innerHTML = `<div style="background:#fff;border-radius:18px;padding:20px;width:300px">
<div style="font-weight:700;font-size:15px">${escF(title)}</div>
<div style="font-size:12.5px;color:#6e6e73;margin:6px 0 10px">此操作影响全局，需再次输入你的管理员登录密码确认，并会写入审计日志。</div>
<input id="pwOk28" type="password" placeholder="管理员登录密码" style="width:100%;padding:10px;border:1px solid #ddd;border-radius:10px;box-sizing:border-box">
<div style="display:flex;gap:8px;margin-top:14px;justify-content:flex-end">
<button id="pwNo28" style="padding:8px 16px;border:none;border-radius:9px;background:rgba(120,130,150,.14);cursor:pointer">取消</button>
<button id="pwYes28" style="padding:8px 16px;border:none;border-radius:9px;background:#0071e3;color:#fff;cursor:pointer">确认</button></div></div>`;
document.body.appendChild(mask);
$f('pwNo28').onclick = () => { mask.remove(); resolve(null);};
$f('pwYes28').onclick = () => { const v = $f('pwOk28').value; mask.remove(); resolve(v);};
});
}

/* ---------- 页签渲染 ---------- */
let faceState28 = null;
async function renderFaceAdm28() {
const c = $f('tabContent'); if (!c) return;
document.querySelectorAll('.side button[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === 'faceadm'));
const crumb = document.querySelector('.crumb'); if (crumb) crumb.textContent = '安全 / 人脸管控 · 高危核验';
c.innerHTML = '<div class="card">加载中…</div>';
let d;
try { d = await afetch('/admin/api/face/dashboard');} catch (e) { c.innerHTML = '<div class="card">' + escF(e.message) + '</div>'; return;}
faceState28 = d;
const s = d.settings;
const swRow = ([k, label]) => `<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid rgba(0,0,0,.05)"><span style="flex:1">${label}</span><input type="checkbox" class="sw" data-fsw="${k}" ${s[k] === '1'? 'checked': ''} aria-label="${label}"></div>`;
c.innerHTML = `
<div class="card"><h3>人脸管控中心 · 高危核验</h3>
<div style="font-size:13px;color:#6e6e73;line-height:1.7">
人脸服务（face-svc）：<b style="color:${d.svc.available? '#26b46e': '#e60012'}">${d.svc.available? '在线': '离线（已自动降级为密码验证）'}</b>
· 架构：${escF(d.svc.mode)} · 当前并发 ${d.svc.inflight?? '-'} / 上限 ${d.svc.max_conc?? '-'}<br>
模板加密密钥来源：${d.enc_key_source === 'env'? '独立环境变量 FACE_ENC_KEY': '<b style="color:#e60012">由 JWT_SECRET 派生（建议单独配置 FACE_ENC_KEY）</b>'}<br>
已录入模板 ${d.stats.templates} 个 · 今日人脸日志 ${d.stats.logs_today} 条 · 今日异常 ${d.stats.fails_today} 条。
说明：特征提取/活体/比对在 face-svc 进程内完成；日常扫脸核验图像只在服务器内存中短暂处理、不保存；只有你主动使用「四姿态录入」并明确同意时，正面/抬头/左转/右转四张照片才会保存在服务器隔离目录及备份目录（高权限管理员可查看/下载/删除且记录审计，站长可关闭保存原图），你可随时在「人脸设置」删除照片、备份与特征。任何接口都不提供特征查看/导出。
</div>
<div style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap;align-items:center">
<button class="primary" id="fAdminVerify1234" style="font-size:15px;padding:12px 22px;border-radius:12px">高危核验（立即扫脸）</button>
<span id="fAdminVerifyMsg1234" style="font-size:13px;color:#6e6e73">批量导出 / 股票控盘 / 关闭定位上报等高危操作需先点此扫脸核验；修改用户资金已免人脸，站长直接改。</span>
</div>
<div style="margin-top:10px"><button class="ghost" id="fKill28" style="color:#e60012">一键关闭全部人脸功能</button></div>
</div>
<div class="card"><h3>服务自检（37·生产诊断）</h3>
<div style="font-size:13px;color:#6e6e73;line-height:1.7">从主应用视角逐项实测 face-svc：连通性 / 签名一致性 / 模型就绪 / 模板表 / 加密密钥。线上不可用先看这里的原因码。</div>
<div style="margin-top:8px"><button class="primary" id="fSelfCheck37">开始自检</button><span id="fSelfMsg37" style="margin-left:8px;font-size:12.5px;color:#6e6e73"></span></div>
<div id="fSelfOut37" style="margin-top:10px"></div>
</div>
<div class="card"><h3>模板存储状态（云端自检）</h3>
<div style="font-size:13px;color:#6e6e73;line-height:1.7">
${d.storage ? `存储位置：<b>${escF(d.storage.location)}</b><br>
加密算法：<b>${escF(d.storage.cipher)}</b> · 模板版本：${escF(d.storage.template_version)} · 已录入用户：<b>${d.storage.templates}</b> 人<br>
四姿态原图存储：<b>${d.storage.photo_stored ? '是（已存 ' + (d.storage.photo_count || 0) + ' 张，隔离目录+备份）' : '否（当前无已存原图）'}</b>（日常扫脸图像不保存；仅四姿态录入同意后保存，管理员查看/下载/删除记审计）<br>
密钥来源：${d.storage.enc_key_source === 'env' ? '独立环境变量 FACE_ENC_KEY（状态正常）' : '<b style="color:#e60012">由 JWT_SECRET 派生（告警：建议单独配置 FACE_ENC_KEY）</b>'}<br>
本机不保存人脸模板、无法在本机修改；用户可在「人脸设置」一键删除全部模板，删除即全功能失效。` : '存储状态不可用'}
</div>
</div>
<div class="card"><h3>玩法开关与参数（站长保存需密码确认）</h3>
${SWITCHES.map(swRow).join('')}
<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:12px;font-size:13px">
<label>比对阈值（1:1，欧氏距离≤）<input id="fp_threshold" type="number" step="0.05" min="0.3" max="1" value="${escF(s.face_threshold)}" style="width:100%"></label>
<label>多帧投票达标比例（默认 0.5，过半帧对上即放行）<input id="fp_vote" type="number" step="0.1" min="0.1" max="1" value="${escF(s.face_vote_ratio || 0.5)}" style="width:100%"></label>
<label>单帧强通过线（默认 0.5，任一帧≤此距离直接放行）<input id="fp_strong" type="number" step="0.05" min="0.3" max="1" value="${escF(s.face_strong_threshold || 0.5)}" style="width:100%"></label>
<label>找回严阈值（1:N）<input id="fp_recover" type="number" step="0.05" min="0.3" max="1" value="${escF(s.face_recover_threshold)}" style="width:100%"></label>
<label>活体等级<select id="fp_live" style="width:100%"><option value="loose" ${s.face_liveness_level === 'loose'? 'selected': ''}>宽松</option><option value="standard" ${s.face_liveness_level === 'standard'? 'selected': ''}>标准</option><option value="strict" ${s.face_liveness_level === 'strict'? 'selected': ''}>严格</option></select></label>
<label>人脸连续失败封禁次数（默认 50）<input id="fp_retry" type="number" min="1" max="500" value="${escF(s.face_retry_max)}" style="width:100%"></label>
<label>人脸封禁时长·分钟（默认 1，只封人脸不封密码登录）<input id="fp_lockmin" type="number" min="1" max="1440" value="${escF(s.face_lock_minutes || 1)}" style="width:100%"></label>
<label>股票人脸门杠杆倍数<input id="fp_lev" type="number" min="1" value="${escF(s.face_stock_lev)}" style="width:100%"></label>
</div>
<div style="margin-top:12px"><button class="primary" id="fSave28">保存开关与参数</button></div>
</div>
<div class="card"><h3>风控事件</h3><div id="fEvents28">加载中…</div></div>
<div class="card"><h3>用户人脸管理（仅开关状态）</h3>
<div style="display:flex;gap:8px;margin-bottom:8px"><input id="fUserQ28" placeholder="搜索账号/昵称" style="flex:1"><button class="ghost" id="fUserGo28">搜索</button></div>
<div id="fUsers28">加载中…</div></div>
<div class="card"><h3>审计日志（不可删除）</h3>
<div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap"><input id="fLogUid28" placeholder="用户ID" style="width:110px"><input id="fLogType28" placeholder="操作类型" style="width:150px"><button class="ghost" id="fLogGo28">筛选</button><button class="ghost" id="fLogCsv28">导出 CSV</button></div>
<div id="fLogs28">加载中…</div></div>`;
const _fsc37 = $f('fSelfCheck37');
if (_fsc37) _fsc37.onclick = async () => {
  const out = $f('fSelfOut37'), msg = $f('fSelfMsg37');
  if (msg) msg.textContent = '自检中…';
  try {
    const d = await afetch('/api/face/admin/selfcheck');
    if (msg) msg.textContent = d.all_ok ? '全部通过' : '有失败项，看下方原因码';
    if (out) out.innerHTML = (d.checks || []).map(ch => `<div style="display:flex; gap:8px; padding:7px 0; border-bottom:1px solid rgba(0,0,0,.05); font-size:13px;"><span style="flex:none; color:${ch.ok ? '#26b46e' : '#e60012'}; font-weight:700;">${ch.ok ? '通过' : '失败'}</span><span style="flex:1;"><b>${escF(ch.label)}</b><div style="color:#6e6e73;">${escF(ch.detail)}</div></span><span style="flex:none; font-size:11.5px; color:#8a8a8e;">${escF(ch.code)}</span></div>`).join('');
  } catch (e) { if (msg) msg.textContent = '自检请求失败：' + e.message; }
};
const _fv1234 = $f('fAdminVerify1234');
if (_fv1234) _fv1234.onclick = async () => {
  const m = $f('fAdminVerifyMsg1234');
  try { const t = await window.adminFaceVerify28(); if (m) m.textContent = t ? '核验通过：一次性票据已就绪，现在可直接做高危操作。' : '已取消核验。'; if (t) alert28ok('高危核验通过'); }
  catch (e) { if (m) m.textContent = '核验失败：' + e.message; alert28err(e.message); }
};
$f('fKill28').onclick = async () => {
const pw = await pwConfirm28('一键关闭全部人脸功能'); if (!pw) return;
try { await afetch('/admin/api/face/kill-all', { method: 'POST', body: { admin_password: pw}}); alert28ok('已关闭全部人脸功能'); renderFaceAdm28();} catch (e) { alert28err(e.message);}
};
$f('fSave28').onclick = async () => {
const settings = {};
document.querySelectorAll('[data-fsw]').forEach(el => { settings[el.dataset.fsw] = el.checked? '1': '0';});
settings.face_threshold = $f('fp_threshold').value; settings.face_vote_ratio = $f('fp_vote').value; settings.face_strong_threshold = $f('fp_strong').value; settings.face_recover_threshold = $f('fp_recover').value;
settings.face_liveness_level = $f('fp_live').value; settings.face_retry_max = $f('fp_retry').value; settings.face_lock_minutes = $f('fp_lockmin').value;
settings.face_stock_lev = $f('fp_lev').value;
const pw = await pwConfirm28('保存人脸全局参数'); if (!pw) return;
try { await afetch('/admin/api/face/settings', { method: 'POST', body: { admin_password: pw, settings}}); alert28ok('已保存'); renderFaceAdm28();} catch (e) { alert28err(e.message);}
};
loadEvents28(); loadUsers28(''); loadLogs28();
$f('fUserGo28').onclick = () => loadUsers28($f('fUserQ28').value.trim());
$f('fLogGo28').onclick = () => loadLogs28();
$f('fLogCsv28').onclick = async () => {
const r = await _fetch('/admin/api/face/logs/export.csv', { headers: { Authorization: 'Bearer ' + (localStorage.getItem('xc_admin_token') || '')}});
const blob = await r.blob(); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'face-logs.csv'; a.click();
};
}
function alert28ok(m) { if (typeof toast === 'function') toast(m); else if (typeof aAlert === 'function') aAlert(m); }
function alert28err(m) { if (typeof toast === 'function') toast(m); else if (typeof aAlert === 'function') aAlert(m); }
async function loadEvents28() {
const box = $f('fEvents28'); if (!box) return;
try {
const d = await afetch('/admin/api/face/events?page=1');
box.innerHTML = d.list.length? d.list.map(r => `<div style="display:flex;gap:8px;align-items:center;padding:7px 0;border-bottom:1px solid rgba(0,0,0,.05);font-size:13px">
<span style="flex:1">${escF(r.account || ('#' + r.user_id))} · ${escF(r.op_type)} · <b>${escF(r.result)}</b> · ${new Date(r.created_at).toLocaleString('zh-CN')}</span>
<button class="ghost" data-disface="${r.user_id}">关闭其全部人脸能力</button></div>`).join(''): '<div style="color:#9aa0a8;font-size:13px">暂无风控事件</div>';
box.querySelectorAll('[data-disface]').forEach(b => b.onclick = async () => {
if (typeof aConfirm === 'function' && !await aConfirm('关闭该账号全部人脸能力（删除模板）？', { danger: true, okText: '关闭' })) return;
try { await afetch('/admin/api/face/users/' + b.dataset.disface + '/disable-face', { method: 'POST', body: {}}); alert28ok('已关闭'); loadEvents28();} catch (e) { alert28err(e.message);}
});
} catch (e) { box.innerHTML = escF(e.message);}
}
async function loadUsers28(q) {
const box = $f('fUsers28'); if (!box) return;
try {
const d = await afetch('/admin/api/face/users?q=' + encodeURIComponent(q || ''));
box.innerHTML = d.list.length? d.list.map(r => `<div style="display:flex;gap:8px;align-items:center;padding:7px 0;border-bottom:1px solid rgba(0,0,0,.05);font-size:13px">
<span style="flex:1">${escF(r.account)}（${escF(r.username)}）· 登录 ${r.enable_login? '开': '关'} · 支付 ${r.enable_pay? '开': '关'} · 核验 ${r.enable_guard? '开': '关'} · ${escF(r.status)}</span>
<button class="ghost" data-clearface="${r.user_id}">协助清空模板</button></div>`).join(''): '<div style="color:#9aa0a8;font-size:13px">暂无已录入用户</div>';
box.querySelectorAll('[data-clearface]').forEach(b => b.onclick = async () => {
const pw = await pwConfirm28('协助清空该用户的人脸模板'); if (!pw) return;
try { await afetch('/admin/api/face/users/' + b.dataset.clearface + '/clear-template', { method: 'POST', body: { admin_password: pw}}); alert28ok('已清空'); loadUsers28(q);} catch (e) { alert28err(e.message);}
});
} catch (e) { box.innerHTML = escF(e.message);}
}
async function loadLogs28() {
const box = $f('fLogs28'); if (!box) return;
const uid = ($f('fLogUid28') || {}).value || '', tp = ($f('fLogType28') || {}).value || '';
try {
const d = await afetch('/admin/api/face/logs?page=1' + (uid? '&uid=' + encodeURIComponent(uid): '') + (tp? '&op_type=' + encodeURIComponent(tp): ''));
box.innerHTML = d.list.length? d.list.map(r => `<div style="padding:6px 0;border-bottom:1px solid rgba(0,0,0,.05);font-size:12.5px">${new Date(r.created_at).toLocaleString('zh-CN')} · ${escF(r.account || ('#' + r.user_id))} · ${escF(r.op_type)} · ${escF(r.result)} · ${escF(r.ip || '')}</div>`).join(''): '<div style="color:#9aa0a8;font-size:13px">暂无日志</div>';
} catch (e) { box.innerHTML = escF(e.message);}
}

/* ---------- 导航按钮 + 后台扫脸登录 ---------- */
function injectNav28() {
const nav = document.querySelector('.side'); if (!nav || $f('navFace28')) return;
const anchor = nav.querySelector('button[data-tab="secguard"]');
const b = document.createElement('button');
b.id = 'navFace28'; b.dataset.tab = 'faceadm';
b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="10" r="3.2"/><path d="M5.5 20c.8-3 3.4-4.6 6.5-4.6s5.7 1.6 6.5 4.6"/><path d="M4 5.5C5 4 6.5 3 8 2.6M20 5.5C19 4 17.5 3 16 2.6"/></svg>人脸管控 · 高危核验';
if (anchor && anchor.nextSibling) nav.insertBefore(b, anchor.nextSibling); else nav.appendChild(b);
b.onclick = () => openFaceAdm28();
/* (v1.16.2) 注入时序与菜单下发竞态：按服务端可见清单补显隐，站长恒显 */
try {
  const owner28 = window.isOwnerAdmin && window.isOwnerAdmin();
  if (!owner28 && Array.isArray(window.__myMenus37) && window.__myMenus37.indexOf('faceadm') < 0) b.style.display = 'none';
} catch (e) {}
}
function injectLogin28() {
const card = document.querySelector('.login-card'); if (!card || $f('admFaceLogin28')) return;
const b = document.createElement('button');
b.id = 'admFaceLogin28'; b.className = 'ghost'; b.textContent = '扫脸登录（管理员）'; b.style.cssText = 'width:100%;margin-top:8px';
const msg = $f('admMsg'); card.insertBefore(b, msg || null);
b.onclick = async () => {
const account = ($f('admAccount').value || '').trim();
if (!account) { $f('admMsg').textContent = '请先填写管理员账号'; return;}
try {
const chRes = await _fetch('/api/face/challenge/public', { method: 'POST', headers: { 'Content-Type': 'application/json'}, body: JSON.stringify({ purpose: 'login', account})});
const ch = await chRes.json().catch(() => ({}));
if (!chRes.ok) throw new Error(ch.msg || '无法发起扫脸登录');
// 复用采集：临时借道 adminFaceCapture 的界面逻辑不可行（它走已登录 challenge），这里内联简版
const ticket = await publicCapture28(ch);
if (!ticket) return;
const lr = await _fetch('/api/face/login', { method: 'POST', headers: { 'Content-Type': 'application/json'}, body: JSON.stringify({ account, challenge_id: ch.challenge_id, frames: ticket})});
const ld = await lr.json().catch(() => ({}));
if (!lr.ok) throw new Error(ld.msg || '扫脸登录失败');
localStorage.setItem('xc_admin_token', ld.token);
if (window.Island && Island.reconnect) Island.reconnect(); // (36·A) 扫脸登录换 token 后重建实时流
try { atoken = ld.token;} catch {}
const me = await afetch('/admin/api/auth/me');
try { adminMe = me;} catch {}
if (me.role!== 'owner' && me.role!== 'admin') { $f('admMsg').textContent = '该账号不是管理员'; return;}
if (typeof setTopUser === 'function') setTopUser(me);
const w = $f('whoami'); if (w) w.textContent = me.username + '（' + (me.role === 'owner'? '超级管理员': '管理员') + '）';
showAdmin(); if (typeof applyPermVisibility === 'function') applyPermVisibility(); switchTab('dashboard');
} catch (e) { $f('admMsg').textContent = e.message;}
};
}
async function publicCapture28(ch) {
const mask = document.createElement('div');
mask.style.cssText = 'position:fixed;inset:0;background:rgba(15,18,26,.55);backdrop-filter:blur(10px);z-index:3000;display:flex;align-items:center;justify-content:center';
mask.innerHTML = `<div style="background:#fff;border-radius:20px;padding:22px;width:320px;text-align:center">
<div style="font-size:16px;font-weight:700">扫脸登录</div>
<div style="width:200px;height:200px;border-radius:50%;overflow:hidden;margin:14px auto;border:3px solid rgba(0,113,227,.5);background:#101319"><video id="pfcVideo" playsinline muted style="width:100%;height:100%;object-fit:cover;transform:scaleX(-1)"></video></div>
<div id="pfcStatus" style="font-size:14px;font-weight:600;color:#0071e3;min-height:20px">正在打开摄像头…</div>
<button id="pfcCancel" style="margin-top:12px;padding:9px 22px;border:none;border-radius:10px;background:rgba(120,130,150,.14);font-size:14px;cursor:pointer">取消</button></div>`;
document.body.appendChild(mask);
let stream = null, cancelled = false;
$f('pfcCancel').onclick = () => { cancelled = true;};
const cleanup = () => { if (stream) { try { stream.getTracks().forEach(t => t.stop());} catch {}} mask.remove();};
try {
stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'user' }, width: { ideal: 480 }, height: { ideal: 640 }, advanced: [{ zoom: 1 }] }, audio: false } /* (v1.16.1) 默认 1 倍 */);
const v = $f('pfcVideo'); v.srcObject = stream; await v.play().catch(() => {});
const snap = () => { const c = document.createElement('canvas'); c.width = 480; c.height = 640; const x = c.getContext('2d'); const vw = v.videoWidth || 480, vh = v.videoHeight || 640; const sc = Math.max(480 / vw, 640 / vh); x.drawImage(v, (480 - vw * sc) / 2, (640 - vh * sc) / 2, vw * sc, vh * sc); return c.toDataURL('image/jpeg', 0.72);};
const st = t => { const el = $f('pfcStatus'); if (el) el.textContent = t;};
st('请正视镜头'); await waitF(650); if (cancelled) { cleanup(); return null;}
const f0 = snap();
st(ACTION_TXT[ch.action] || '请按提示做动作'); await waitF(1150); if (cancelled) { cleanup(); return null;}
const f1 = snap(); await waitF(1150); if (cancelled) { cleanup(); return null;}
const f2 = snap(); cleanup();
return [f0, f1, f2];
} catch (e) { cleanup(); throw e;}
}

/* (v1.16.2) 统一入口：直点/switchTab 深链都走权限守卫，无 security 给权限不足页 */
function openFaceAdm28() {
  try {
    const owner28 = window.isOwnerAdmin && window.isOwnerAdmin();
    if (!owner28 && Array.isArray(window.__myMenus37) && window.__myMenus37.indexOf('faceadm') < 0) {
      document.querySelectorAll('.side button[data-tab]').forEach(x => x.classList.toggle('active', x.dataset.tab === 'faceadm'));
      if (typeof window.deniedPage37 === 'function') return window.deniedPage37('faceadm');
    }
  } catch (e) {}
  return renderFaceAdm28();
}
window.tabFaceAdm28 = openFaceAdm28;
/* (v1.23.4) 高危核验入口显眼可找：后台顶栏常驻「高危核验」按钮，一点直达人脸管控页顶部扫脸 */
function injectTopVerify1234() {
  const bar = document.querySelector('.topbar'); if (!bar || $f('topAdminVerify1234')) return;
  const b = document.createElement('button');
  b.id = 'topAdminVerify1234'; b.className = 'primary'; b.textContent = '高危核验';
  b.title = '管理员高危操作扫脸核验（批量导出/股票控盘/关闭定位上报）；改用户资金免人脸';
  b.style.cssText = 'flex:none;padding:8px 16px;border-radius:999px;font-size:13.5px;font-weight:700;white-space:nowrap';
  const sp = bar.querySelector('.sp');
  if (sp && sp.nextSibling) bar.insertBefore(b, sp.nextSibling); else bar.appendChild(b);
  b.onclick = () => { openFaceAdm28(); setTimeout(() => { const v = $f('fAdminVerify1234'); if (v) { v.scrollIntoView({ block: 'center' }); v.focus(); } }, 600); };
}
document.addEventListener('DOMContentLoaded', () => { injectNav28(); injectLogin28(); injectTopVerify1234();});
setTimeout(() => { injectNav28(); injectLogin28(); injectTopVerify1234();}, 1200);
})();
