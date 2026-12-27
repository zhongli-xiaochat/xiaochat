/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* f31 后台：悬浮球 + 悬浮小窗（20）+ 后台岛（新举报/高风险/大额 顶部药丸提醒）。
   数据走 /admin/api/f31/dashboard 聚合与既有后台接口；样式与后台一致（深蓝灰），不用 Hello Kitty。
   布局存本机 localStorage；第 20 窗可重置布局与管理用户端悬浮/岛全局开关。 */
(function () {
  'use strict';
  const css = `
  /* FAB：全站第 3 处玻璃（48px，规格材质）；小窗/菜单为扁平实色浮层，不用 backdrop-filter */
  .af-ball{position:fixed;right:16px;bottom:96px;z-index:910;width:48px;height:48px;border-radius:50%;
    background:rgba(255,255,255,.72);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);
    border:1px solid rgba(255,255,255,.42);color:#1d1d1f;
    box-shadow:inset 0 1px 0 rgba(255,255,255,.55), inset 0 -1px 0 rgba(0,0,0,.06), 0 1px 2px rgba(16,18,24,.05), 0 8px 24px rgba(16,18,24,.06);
    display:none;align-items:center;justify-content:center;cursor:pointer;user-select:none;touch-action:none}
  .af-menu{position:fixed;z-index:915;width:216px;max-height:64vh;overflow:auto;background:#fff;border:1px solid #e8e8ed;border-radius:10px;
    box-shadow:0 12px 32px rgba(0,0,0,.14);padding:8px}
  .af-menu button{display:flex;width:100%;gap:8px;align-items:center;padding:8px 10px;border:0;background:transparent;font-size:13px;border-radius:8px;cursor:pointer;text-align:left;color:#1d1d1f;font-family:inherit}
  .af-menu button:hover{background:#fafafb}
  .af-menu .af-mh{font-size:12px;color:#8e8e93;padding:4px 10px}
  .af-win{position:fixed;z-index:900;width:320px;max-width:94vw;background:#fff;color:#1d1d1f;border:1px solid #e8e8ed;border-radius:10px;
    box-shadow:0 12px 32px rgba(0,0,0,.14);overflow:hidden;display:flex;flex-direction:column;font-family:-apple-system,"PingFang SC",sans-serif}
  .af-win-h{display:flex;align-items:center;gap:6px;padding:8px 12px;background:#f5f6f8;border-bottom:1px solid #f0f1f4;color:#1d1d1f;font-size:13px;font-weight:600;cursor:move;touch-action:none;user-select:none}
  .af-win-h .af-t{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .af-win-h button{border:1px solid #e8e8ed;background:#fff;color:#6e6e73;width:24px;height:24px;border-radius:6px;cursor:pointer;font-size:12px;line-height:1}
  .af-win-b{padding:12px;font-size:13px;max-height:48vh;overflow:auto}
  .af-win-b input[type=text],.af-win-b textarea{width:100%;box-sizing:border-box;padding:7px 9px;border:1px solid #d9d9de;border-radius:8px;font-size:13px;font-family:inherit}
  .af-win-b button.act{background:#0071e3;color:#fff;border:0;padding:6px 12px;border-radius:8px;cursor:pointer;font-size:12.5px;font-family:inherit}
  .af-win-b button.gh{background:#fff;border:1px solid #d9d9de;padding:5px 10px;border-radius:8px;cursor:pointer;font-size:12.5px;font-family:inherit;color:#1d1d1f}
  .af-row{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid #f0f1f4;align-items:center}
  .af-row:last-child{border-bottom:0}
  .af-muted{color:#6e6e73;font-size:12px}
  .af-badge{background:#ff3b30;color:#fff;border-radius:999px;padding:0 7px;font-size:11.5px}
  .af-island{position:fixed;left:50%;top:56px;transform:translateX(-50%) translateY(-8px);z-index:920;background:#fff;color:#1d1d1f;
    border:1px solid #e8e8ed;border-radius:8px;padding:0 14px;height:36px;display:flex;gap:8px;align-items:center;font-size:13px;
    box-shadow:0 8px 24px rgba(16,18,24,.10);
    opacity:0;pointer-events:none;cursor:pointer;transition:opacity .22s cubic-bezier(.2,.9,.3,1), transform .22s cubic-bezier(.2,.9,.3,1);max-width:92vw;white-space:nowrap;overflow:hidden}
  .af-island.show{opacity:1;pointer-events:auto;transform:translateX(-50%) translateY(0)}
  @media (prefers-color-scheme: dark){
    .af-ball{background:rgba(28,30,36,.68);-webkit-backdrop-filter:blur(24px) saturate(160%);backdrop-filter:blur(24px) saturate(160%);border-color:rgba(255,255,255,.12);color:#f2f2f7}
    .af-menu,.af-win,.af-island{background:#1c1e23;color:#f2f2f7;border-color:#2a2d34}
    .af-win-h{background:#22242a;border-color:#26282e;color:#f2f2f7}
    .af-muted{color:#a1a1a6}
    .af-row{border-color:#26282e}
  }
  `;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const Y = c => '¥' + (Number(c || 0) / 100).toFixed(2);
  const wins = new Map();
  let D = null, zTop = 900, ball = null, menuEl = null, inited = false;

  const WINS = [
    ['online', '实时在线人数'], ['todos', '待办汇总'], ['soc', 'SOC 风险告警'],
    ['bigtx', '大额交易流'], ['newusers', '新注册用户'], ['system', '系统状态'],
    ['storage', '存储水位'], ['pools', '金池水位'], ['subsidy', '转账补贴统计'],
    ['lives', '在播直播监控'], ['lottery', '彩票待开奖'], ['announce', '快捷发公告'],
    ['lookup', '快捷查用户'], ['logs', '操作日志流'], ['maint', '维护模式开关'],
    ['admins', '管理员在线'], ['blacklist', '黑名单快捷添加'], ['backup', '一键备份'],
    ['clock', '开奖时钟'], ['floatcfg', '悬浮与岛全局管理'],
  ];
  async function loadDash() { D = await afetch('/admin/api/f31/dashboard').catch(() => D); return D; }

  function persist() {
    try { localStorage.setItem('xcaf_open', JSON.stringify([...wins.entries()].map(([id, w]) => ({ id, x: w.el.offsetLeft, y: w.el.offsetTop })))); } catch {}
  }
  function drag(handle, el, onEnd) {
    handle.addEventListener('pointerdown', e => {
      if (e.target.closest('button,input,textarea,select,a')) return;
      const sx = e.clientX - el.offsetLeft, sy = e.clientY - el.offsetTop;
      const mv = ev => { el.style.left = Math.max(0, Math.min(innerWidth - 60, ev.clientX - sx)) + 'px'; el.style.top = Math.max(0, Math.min(innerHeight - 40, ev.clientY - sy)) + 'px'; };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); if (onEnd) onEnd(); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    });
  }
  function openWin(id) {
    if (wins.has(id)) { const w = wins.get(id); w.el.style.zIndex = ++zTop; RENDER[id] && RENDER[id](w.body); return; }
    const meta = WINS.find(w => w[0] === id);
    const el = document.createElement('div'); el.className = 'af-win';
    const idx = wins.size % 6;
    el.style.left = Math.max(6, innerWidth - 350 - idx * 16) + 'px'; el.style.top = (76 + idx * 24) + 'px';
    el.innerHTML = `<div class="af-win-h"><span class="af-t">${meta ? meta[1] : id}</span><button data-a="r" title="刷新">⟳</button><button data-a="x" title="关闭">✕</button></div><div class="af-win-b">加载中…</div>`;
    document.body.appendChild(el);
    const w = { el, body: el.querySelector('.af-win-b') };
    wins.set(id, w);
    drag(el.querySelector('.af-win-h'), el, persist);
    el.addEventListener('pointerdown', () => { el.style.zIndex = ++zTop; }, true);
    el.querySelector('[data-a=x]').onclick = () => { el.remove(); wins.delete(id); persist(); };
    el.querySelector('[data-a=r]').onclick = async () => { await loadDash(); RENDER[id] && RENDER[id](w.body); };
    loadDash().then(() => RENDER[id] && RENDER[id](w.body));
    persist();
  }
  function jumpTab(tab) { try { switchTab(tab); } catch {} }

  /* ---------------- 后台岛 ---------------- */
  const islandEl = document.createElement('div'); islandEl.className = 'af-island'; document.body.appendChild(islandEl);
  let islandBusy = false; const iq = [];
  function island(html, onClick, ms) {
    iq.push({ html, onClick, ms }); nextIsland();
  }
  function nextIsland() {
    if (islandBusy) return;
    const it = iq.shift(); if (!it) return;
    islandBusy = true;
    islandEl.innerHTML = it.html; islandEl.classList.add('show');
    islandEl.onclick = () => { islandEl.classList.remove('show'); islandBusy = false; setTimeout(nextIsland, 240); if (it.onClick) it.onClick(); };
    setTimeout(() => { if (islandBusy) { islandEl.classList.remove('show'); islandBusy = false; setTimeout(nextIsland, 240); } }, it.ms || 4200);
  }
  let lastRiskId = -1, lastBigId = -1, lastReportCount = -1;
  function islandWatch() {
    if (!D) return;
    const ev = D.soc.events[0];
    if (ev) {
      if (lastRiskId >= 0 && ev.id > lastRiskId && ev.points >= 15) island(` <b>高风险事件</b>&nbsp;${esc(ev.username || ('用户' + ev.user_id))} · ${esc(ev.kind)} +${ev.points} 分`, () => openWin('soc'));
      lastRiskId = Math.max(lastRiskId, ev.id);
    }
    const bt = D.big_txns[0];
    if (bt) {
      if (lastBigId >= 0 && bt.id > lastBigId) island(` <b>大额转账</b>&nbsp;${esc(bt.from_name || '')} → ${esc(bt.to_name || '')} · ${Y(bt.amount_cents)}`, () => openWin('bigtx'));
      lastBigId = Math.max(lastBigId, bt.id);
    }
    if (lastReportCount >= 0 && D.todos.reports > lastReportCount) island(` <b>新举报</b>&nbsp;待处理 ${D.todos.reports} 条`, () => jumpTab('reports'));
    lastReportCount = D.todos.reports;
  }

  /* ---------------- 20 窗渲染 ---------------- */
  const R = {};
  R.online = b => { b.innerHTML = `<div style="text-align:center;"><div style="font-size:30px;font-weight:800;">${D.online}</div><div class="af-muted">当前在线用户（实时）</div></div>
    <div class="af-row"><span>管理员在线</span><b>${D.admins.filter(a => a.online).length} / ${D.admins.length}</b></div>
    <div class="af-row"><span>今日新增用户</span><b>${D.new_users.filter(u => new Date(u.created_at).toDateString() === new Date().toDateString()).length}</b></div>`; };
  R.todos = b => { const t = D.todos; const sum = t.reports + t.shops + t.verify + t.dual;
    b.innerHTML = `<div class="af-row"><span>待处理举报</span><span>${t.reports ? `<span class="af-badge">${t.reports}</span>` : '0'} <button class="gh" data-j="reports">去处理</button></span></div>
    <div class="af-row"><span>商家待审核</span><b>${t.shops}</b></div>
    <div class="af-row"><span>认证待审核</span><span>${t.verify} <button class="gh" data-j="verify">去处理</button></span></div>
    <div class="af-row"><span>双人复核待批</span><b>${t.dual}</b></div>
    <div class="af-muted" style="margin-top:6px;">合计待办 ${sum} 件</div>`;
    b.querySelectorAll('[data-j]').forEach(x => x.onclick = () => jumpTab(x.dataset.j)); };
  R.soc = b => { b.innerHTML = `<div class="af-row"><span>高风险用户（≥80 分）</span><span class="af-badge">${D.soc.high_users}</span></div>` +
    (D.soc.events.map(e => `<div class="af-row"><span>${esc(e.username || ('用户' + e.user_id))} · ${esc(e.kind)}<br><span class="af-muted">${fmtT(e.created_at)}</span></span><b>+${e.points}</b></div>`).join('') || '<div class="af-muted">暂无风险事件</div>')
    + `<div style="margin-top:8px;"><button class="gh" onclick="void(0)" data-j="security">打开安全中心 →</button></div>`;
    const j = b.querySelector('[data-j]'); if (j) j.onclick = () => jumpTab('security'); };
  R.bigtx = b => { b.innerHTML = D.big_txns.map(t => `<div class="af-row"><span>${esc(t.from_name || t.from_id)} → ${esc(t.to_name || t.to_id)}<br><span class="af-muted">${fmtT(t.created_at)} · ${esc(t.status)}</span></span><b>${Y(t.amount_cents)}</b></div>`).join('') || '<div class="af-muted">暂无 ≥¥500 的转账</div>'; };
  R.newusers = b => { b.innerHTML = D.new_users.map(u => `<div class="af-row"><span><b>${esc(u.username)}</b> <span class="af-muted">@${esc(u.account)} · ${fmtT(u.created_at)}</span></span><button class="gh" data-u="${esc(u.account)}">查</button></div>`).join('') || '<div class="af-muted">暂无用户</div>';
    b.querySelectorAll('[data-u]').forEach(x => x.onclick = () => { jumpTab('users'); }); };
  R.system = b => { const s = D.system; b.innerHTML = `<div class="af-row"><span>内存 RSS</span><b>${s.mem_mb} MB</b></div>
    <div class="af-row"><span>堆内存</span><b>${s.heap_mb} MB</b></div>
    <div class="af-row"><span>运行时长</span><b>${Math.floor(s.uptime_sec / 3600)} 时 ${Math.floor(s.uptime_sec % 3600 / 60)} 分</b></div>
    <div class="af-row"><span>Node</span><b>${esc(s.node)}</b></div>
    <div class="af-row"><span>数据库大小</span><b>${fmtBytes(s.db_size)}</b></div>
    <div class="af-row"><span>最近备份</span><b>${s.backup_last ? fmtT(s.backup_last.mtime) + '（共 ' + s.backup_count + ' 份）' : '无'}</b></div>`; };
  R.storage = b => { const total = D.storage.uploads + D.storage.db; const cap = D.storage.disk_total || 0; const pct = cap ? Math.min(100, total / cap * 100) : 0; /* fix1298 不再写死40G假盘 */
    b.innerHTML = `<div class="af-row"><span>上传文件</span><b>${fmtBytes(D.storage.uploads)}</b></div>
    <div class="af-row"><span>数据库</span><b>${fmtBytes(D.storage.db)}</b></div>
    <div class="af-row"><span>合计${cap ? '（磁盘 ' + fmtBytes(cap) + '）' : ''}</span><b>${fmtBytes(total)}${cap ? ' · ' + pct.toFixed(2) + '%' : ''}</b></div>
    <div style="height:8px;background:#e5e7eb;border-radius:4px;margin-top:8px;"><div style="height:100%;width:${Math.max(1, pct)}%;background:${pct > 80 ? '#dc2626' : '#0071e3'};border-radius:4px;"></div></div>`; };
  R.pools = b => { b.innerHTML = `<div class="af-row"><span>股票金池</span><b>${Y(D.pools.stock_pool_cents)}</b></div>
    <div class="af-row"><span>彩票奖池</span><b>${Y(D.pools.lottery_pool_cents)}</b></div>
    <div class="af-muted" style="margin-top:6px;">金池为全站统一口径，改池子去对应设置页。</div>`; };
  R.subsidy = b => { const s = D.subsidy; b.innerHTML = `<div class="af-row"><span>今日补贴</span><b>${Y(s.today_cents)}（${s.today_count} 笔）</b></div>
    <div class="af-row"><span>累计补贴</span><b>${Y(s.total_cents)}（${s.total_count} 笔）</b></div>
    <div class="af-muted" style="margin-top:6px;">转账优惠由平台贴钱：用户实付打折、对方足额到账。</div>`; };
  R.lives = b => { b.innerHTML = (D.lives.map(r => `<div class="af-row"><span><b>${esc(r.title || '直播间')}</b><br><span class="af-muted">主播 ${esc(r.host_name || '')} · 在线 ${r.online}</span></span><button class="act" data-close="${r.id}">强关播</button></div>`).join('') || '<div class="af-muted">当前没有在播直播间</div>');
    b.querySelectorAll('[data-close]').forEach(x => x.onclick = async () => { if (!await aConfirm('强关这个直播间？')) return; await afetch('/admin/api/live/' + x.dataset.close + '/close', { method: 'POST', body: {} }); await loadDash(); R.lives(b); }); };
  R.lottery = b => { const left = Math.max(0, D.lottery.next_draw_at - Date.now()); const h = Math.floor(left / 3600000), m = Math.floor(left % 3600000 / 60000), s = Math.floor(left % 60000 / 1000);
    b.innerHTML = `<div class="af-row"><span>距下次开奖（12:00）</span><b>${h}时${m}分${s}秒</b></div>
    <div class="af-row"><span>今日售票</span><b>${D.lottery.today_tickets} 张 · ${Y(D.lottery.today_sales_cents)}</b></div>
    <div class="af-row"><span>未开奖票总数</span><b>${D.lottery.pending_tickets} 张</b></div>
    <div class="af-muted" style="margin-top:6px;">点右上角 ⟳ 刷新倒计时。</div>`; };
  R.announce = b => { b.innerHTML = `<textarea rows="3" placeholder="公告内容，全站可见"></textarea>
    <div style="margin-top:8px;text-align:right;"><button class="act">发布公告</button></div>`;
    b.querySelector('button').onclick = async () => { const v = b.querySelector('textarea').value.trim(); if (!v) return; await afetch('/admin/api/announcements', { method: 'POST', body: { content: v } }); b.querySelector('textarea').value = ''; aAlert('公告已发布'); }; };
  R.lookup = b => { b.innerHTML = `<div style="display:flex;gap:6px;"><input type="text" placeholder="输账号/昵称关键词"><button class="act">查</button></div><div class="af-res" style="margin-top:6px;"></div>`;
    const go = async () => { const kw = b.querySelector('input').value.trim(); const rows = await afetch('/admin/api/users?keyword=' + encodeURIComponent(kw) + '&size=8').catch(() => null);
      const list = Array.isArray(rows) ? rows : (rows && rows.list) || [];
      b.querySelector('.af-res').innerHTML = list.map(u => `<div class="af-row"><span><b>${esc(u.username)}</b> <span class="af-muted">@${esc(u.account)} · ID ${u.id} · ${esc(u.status || '')}</span></span><button class="gh" data-j="users">详情页</button></div>`).join('') || '<div class="af-muted">没查到</div>';
      b.querySelectorAll('[data-j]').forEach(x => x.onclick = () => jumpTab('users')); };
    b.querySelector('button').onclick = go; b.querySelector('input').onkeydown = e => { if (e.key === 'Enter') go(); }; };
  R.logs = b => { b.innerHTML = D.logs.map(l => `<div class="af-row"><span>${esc(l.admin_name || ('管理员' + l.admin_id))} · ${esc(l.action)}<br><span class="af-muted">${fmtT(l.created_at)} · ${esc(l.target_type || '')} ${l.target_id || ''}</span></span></div>`).join('') || '<div class="af-muted">暂无日志</div>'; };
  R.maint = b => { b.innerHTML = `<div class="af-row"><span>维护模式</span><b>${D.maintenance ? '开启中（普通用户 503）' : '关闭（正常营业）'}</b></div>
    <div style="margin-top:8px;"><button class="act">${D.maintenance ? '关闭维护模式' : '开启维护模式'}</button></div>
    <div class="af-muted" style="margin-top:6px;">开启后普通用户接口全部暂停，管理员与后台不受影响。</div>`;
    b.querySelector('button').onclick = async () => { if (!await aConfirm(D.maintenance ? '关闭维护模式？' : '开启维护模式？普通用户将无法使用。')) return; await afetch('/admin/api/settings', { method: 'POST', body: { maintenance: D.maintenance ? 0 : 1 } }); await loadDash(); R.maint(b); }; };
  R.admins = b => { b.innerHTML = D.admins.map(a => `<div class="af-row"><span><span class="dot ${a.online ? 'g' : 'gr'}"></span><b>${esc(a.username)}</b> <span class="af-muted">@${esc(a.account)}</span></span><span class="af-muted">${a.role === 'owner' ? '站长' : '管理员'} · ${a.online ? '在线' : '离线'}</span></div>`).join(''); };
  R.blacklist = b => { b.innerHTML = `<input type="text" class="af-acc" placeholder="要封禁的账号（如 spam001）">
    <input type="text" class="af-reason" placeholder="封禁原因（可选）" style="margin-top:6px;">
    <div style="margin-top:8px;text-align:right;"><button class="act">立即封禁</button></div><div class="af-muted" style="margin-top:6px;">永久封禁，口径与用户管理一致；站长账号不可封。</div>`;
    b.querySelector('button').onclick = async () => { const acc = b.querySelector('.af-acc').value.trim(); if (!acc) return; if (!await aConfirm('确认封禁账号 ' + acc + '？')) return;
      try { const r = await afetch('/admin/api/f31/blacklist-quick', { method: 'POST', body: { account: acc, reason: b.querySelector('.af-reason').value.trim() } }); aAlert('已封禁：' + (r.username || acc)); } catch (e) { aAlert(e.message); } }; };
  R.backup = b => { b.innerHTML = `<div class="af-row"><span>备份份数</span><b>${D.system.backup_count}</b></div>
    <div class="af-row"><span>最近一份</span><b>${D.system.backup_last ? esc(D.system.backup_last.name) : '无'}</b></div>
    <div style="margin-top:8px;display:flex;gap:6px;"><button class="act af-bk">立即备份</button><button class="gh af-dl">下载最近备份</button></div>`;
    b.querySelector('.af-bk').onclick = async () => { await afetch('/admin/api/backup', { method: 'POST', body: {} }); await loadDash(); R.backup(b); aAlert('备份完成'); };
    b.querySelector('.af-dl').onclick = async () => { const name = D.system.backup_last && D.system.backup_last.name; if (!name) return;
      const r = await fetch('/admin/api/backups/' + encodeURIComponent(name) + '/download', { headers: { Authorization: 'Bearer ' + atoken } });
      const blob = await r.blob(); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }; };
  R.clock = b => { const s = D.server_time; const okTz = /Shanghai|Asia\//.test(s.tz || '');
    b.innerHTML = `<div class="af-row"><span>服务器时间</span><b class="af-now">${fmtT(s.now)}</b></div>
    <div class="af-row"><span>服务器时区</span><b>${esc(s.tz || '未知')}（UTC${s.offset_min >= 0 ? '+' : ''}${s.offset_min / 60}）</b></div>
    <div class="af-row"><span>下次开奖</span><b>${fmtT(D.lottery.next_draw_at)}</b></div>
    ${okTz ? '<div class="af-muted" style="margin-top:6px;">时区正常：彩票按本地 12:00 开奖。</div>' : '<div style="margin-top:6px;color:#dc2626;">时区不是国内时间，开奖时点会偏！部署时把服务器时区设为 Asia/Shanghai。</div>'}`;
    const iv = setInterval(() => { if (!document.body.contains(b)) { clearInterval(iv); return; } if (document.hidden) return; const el = b.querySelector('.af-now'); if (el) el.textContent = fmtT(Date.now()); }, 1000); };
  const FEAT_NAMES = { ball_menu: '悬浮球菜单', call_mini: '通话小窗', live_mini: '直播小窗', feed_pip: '视频画中画', voice_bar: '语音播放条', msg_preview: '消息预览窗', redpacket_tip: '红包提醒窗', memo: '悬浮备忘', todo: '悬浮待办', calculator: '计算器', timer: '计时器', lottery_cd: '彩票倒计时', stock_watch: '自选股行情', wallet_mini: '钱包窗', my_qrcode: '我的二维码', loc_status: '定位状态窗', transfer_progress: '传输进度窗', group_game: '群游戏窗', owner_contact: '站长直达', dnd: '勿扰窗' };
  const ISL_NAMES = { call: '来电', message: '新消息', call_timer: '通话计时', voice: '语音播放', live_start: '开播提醒', redpacket: '红包来了', lottery_win: '彩票中奖', timer_done: '计时到点', transfer_done: '传输完成', stock_alert: '自选异动' };
  R.floatcfg = b => { const fc = (D && D.float_config) || { features: {}, island: {} };
    b.innerHTML = `<div class="af-muted">逐项开关用户端悬浮玩法与岛事件，保存后用户端实时生效（用户下次拉配置即更新，本页保存即广播）。</div>
    <div style="margin-top:8px;"><b>悬浮玩法</b><br>${Object.keys(FEAT_NAMES).map(k => `<label style="display:inline-flex;align-items:center;gap:6px;margin:3px 14px 3px 0;"><input type="checkbox" class="sw af-fc" data-k="${k}" ${fc.features[k] === false ? '' : 'checked'}> ${FEAT_NAMES[k]}</label>`).join('')}</div>
    <div style="margin-top:8px;"><b>岛事件</b><br>${Object.keys(ISL_NAMES).map(k => `<label style="display:inline-flex;align-items:center;gap:6px;margin:3px 14px 3px 0;"><input type="checkbox" class="sw af-ic" data-k="${k}" ${fc.island[k] === false ? '' : 'checked'}> ${ISL_NAMES[k]}</label>`).join('')}</div>
    <div style="margin-top:10px;display:flex;gap:6px;"><button class="act af-save">保存全局开关</button><button class="gh af-reset">重置后台小窗布局</button></div>`;
    b.querySelector('.af-save').onclick = async () => {
      const features = {}, islandM = {};
      b.querySelectorAll('.af-fc').forEach(c => features[c.dataset.k] = c.checked);
      b.querySelectorAll('.af-ic').forEach(c => islandM[c.dataset.k] = c.checked);
      const r = await afetch('/admin/api/f31/float-config', { method: 'POST', body: { features, island: islandM } });
      if (D) D.float_config = r; aAlert('已保存，用户端实时生效');
    };
    b.querySelector('.af-reset').onclick = () => { [...wins.keys()].forEach(id => { const w = wins.get(id); if (w) w.el.remove(); }); wins.clear(); localStorage.removeItem('xcaf_open'); aAlert('布局已重置'); }; };
  const RENDER = R;

  /* ---------------- 悬浮球 + 菜单 + 初始化 ---------------- */
  function toggleMenu() {
    if (menuEl) { menuEl.remove(); menuEl = null; return; }
    menuEl = document.createElement('div'); menuEl.className = 'af-menu';
    const r = ball.getBoundingClientRect();
    menuEl.style.bottom = (innerHeight - r.top + 8) + 'px';
    menuEl.style.right = '16px';
    /* (37·K1) FAB 菜单第一位固定「管理员AI」入口（跳页签，不开悬浮窗） */
    menuEl.innerHTML = '<div class="af-mh">后台悬浮窗 · 点开即用</div>' + '<button data-adminai37="1" style="font-weight:600;color:#0071e3;">管理员AI</button>' + WINS.map(([k, name]) => `<button data-w="${k}">${name}</button>`).join('');
    const aiBtn37 = menuEl.querySelector('[data-adminai37]');
    if (aiBtn37) aiBtn37.onclick = () => { menuEl.style.display = 'none'; if (typeof switchTab === 'function') switchTab('adminai'); };
    document.body.appendChild(menuEl);
    menuEl.querySelectorAll('[data-w]').forEach(x => x.onclick = () => { toggleMenu(); openWin(x.dataset.w); });
    setTimeout(() => document.addEventListener('pointerdown', function h(e) { if (menuEl && !menuEl.contains(e.target) && e.target !== ball) { toggleMenu(); document.removeEventListener('pointerdown', h); } }), 0);
  }
  function init() {
    if (inited) return;
    const view = $('adminView');
    if (!view || view.classList.contains('hidden') || !atoken) return;
    inited = true;
    ball = document.createElement('div'); ball.className = 'af-ball'; ball.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>'; ball.title = '后台悬浮窗';
    ball.style.display = 'none'; /* fix1288 后台悬浮球默认不显示不遮挡，入口走全部功能宫格 */
    window.openAdminFloat = () => { ball.style.display = 'flex'; toggleMenu(); };
    /* fix1298 悬浮小窗入口真注入侧栏(此前openAdminFloat无人调用,20窗不可达);宫格自动收录 */
    try { const nav = document.getElementById('sideNav');
      if (nav && !document.getElementById('admFloatBtn1298')) {
        const b = document.createElement('button'); b.id = 'admFloatBtn1298'; b.dataset.tab = 'admfloat1298';
        b.dataset.label1251 = '悬浮小窗'; b.textContent = '悬浮小窗';
        b.onclick = () => window.openAdminFloat();
        nav.appendChild(b);
      } } catch {}
    document.body.appendChild(ball);
    let moved = false;
    ball.addEventListener('pointerdown', e => {
      moved = false;
      const sx = e.clientX, sy = e.clientY, ox = ball.offsetLeft, oy = ball.offsetTop;
      const mv = ev => { if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 6) moved = true; ball.style.left = Math.max(0, Math.min(innerWidth - 50, ox + ev.clientX - sx)) + 'px'; ball.style.top = Math.max(0, Math.min(innerHeight - 50, oy + ev.clientY - sy)) + 'px'; ball.style.right = 'auto'; ball.style.bottom = 'auto'; };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); if (!moved) toggleMenu(); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    });
    try { (JSON.parse(localStorage.getItem('xcaf_open') || '[]')).slice(0, 6).forEach(w => { openWin(w.id); const win = wins.get(w.id); if (win && typeof w.x === 'number') { win.el.style.left = Math.min(innerWidth - 80, Math.max(0, w.x)) + 'px'; win.el.style.top = Math.min(innerHeight - 80, Math.max(0, w.y)) + 'px'; } }); } catch {}
    loadDash().then(() => islandWatch());
    setInterval(async () => { if (document.hidden) return; await loadDash(); islandWatch(); wins.forEach((w, id) => { if (['online', 'todos', 'soc', 'bigtx', 'system', 'lives', 'logs', 'admins'].includes(id)) RENDER[id] && RENDER[id](w.body); }); }, 30000);
  }
  /* 入口注入轮询成功即停：init 成功（inited）后不再每秒空转 */
  const initIv = setInterval(() => { init(); if (inited) clearInterval(initIv); }, 1000);
})();
