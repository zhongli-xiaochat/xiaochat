/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R17) 后台运维增强前端：一键管理网站 / 异常中心 / 用户兴趣画像 / 指定解锁开关面板
   grantUnlock 与 userProfileFull 的唯一实现（fix1300 已物理删除 admin.js 旧兜底版），其余为新增页签。 */
(function () {
  const style = document.createElement('style');
  style.textContent = `
    .ops-mask{position:fixed;inset:0;background:rgba(20,24,32,.45);z-index:1200;display:flex;align-items:flex-end;justify-content:center}
    @media(min-width:768px){.ops-mask{align-items:center}}
    .ops-sheet{background:var(--card,#fff);color:var(--text,#1f2329);width:100%;max-width:640px;max-height:92vh;overflow:auto;border-radius:16px 16px 0 0;padding:18px 18px 26px;box-sizing:border-box}
    @media(min-width:768px){.ops-sheet{border-radius:16px}}
    .ops-sheet h3{margin:0 0 4px;font-size:17px}
    .ops-sec{font-weight:600;font-size:13px;margin:16px 0 6px;color:var(--sub,#6b7280)}
    .ops-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 0;border-bottom:1px solid var(--line2,#eef0f2);font-size:14px}
    .ops-row:last-child{border-bottom:none}
    .ops-meta{font-size:12px;color:var(--sub,#6b7280);margin-top:2px}
    .ops-chip{display:inline-flex;align-items:center;gap:5px;background:var(--soft,#f0f2f5);border:1px solid var(--line,#e5e7eb);border-radius:999px;padding:3px 10px;font-size:12px;margin:0 6px 6px 0}
    .ops-chip button{border:none;background:none;cursor:pointer;color:#d94848;padding:0;font-size:13px;line-height:1}
    .ops-bar{display:flex;align-items:center;gap:8px;font-size:13px;margin:5px 0}
    .ops-bar .nm{width:64px;flex:none}
    .ops-bar .track{flex:1;height:8px;background:var(--soft,#eef0f2);border-radius:4px;overflow:hidden}
    .ops-bar .fill{height:100%;background:#2f3440;border-radius:4px}
    .ops-hours{display:flex;align-items:flex-end;gap:2px;height:56px;margin-top:6px}
    .ops-hours div{flex:1;background:#2f3440;border-radius:2px 2px 0 0;min-height:2px}
    .ops-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin:10px 0}
    .ops-grid button{min-height:48px;font-size:14px}
    .ops-light{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:7px;flex:none}
    .ops-kv{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px 16px;font-size:13px}
    .ops-kv b{font-weight:600}
    .ops-kv span{color:var(--sub,#6b7280)}
  `;
  document.head.appendChild(style);

  function openSheet(html) {
    closeSheet();
    const mask = document.createElement('div');
    mask.className = 'ops-mask'; mask.id = 'opsMask';
    mask.innerHTML = '<div class="ops-sheet">' + html + '</div>';
    mask.addEventListener('click', e => { if (e.target === mask) closeSheet(); });
    document.body.appendChild(mask);
    return mask.querySelector('.ops-sheet');
  }
  function closeSheet() { const m = document.getElementById('opsMask'); if (m) m.remove(); }
  window.opsCloseSheet = closeSheet;
  const yuan = cents => '¥' + ((Number(cents) || 0) / 100).toFixed(2);

  /* ---------- 指定解锁：开关列表（替代手打功能代码） ---------- */
  const UNLOCK_FEATURES = [
    ['vault', '保险箱', '私密文件保险箱'],
    ['hd', '原画质发送', '图片/视频原画质发送'],
    ['kitty_vip', '专属装扮', 'Kitty 专属装扮套装'],
    ['wallet', '钱包', '转账 / 红包等钱包功能'],
  ];
  window.grantUnlock = async function (uid) {
    let cur = [];
    try { cur = await afetch('/admin/api/users/' + uid + '/unlocks'); } catch (e) { return aAlert(e.message); }
    const has = f => (cur || []).some(c => c.feature === f);
    const sheet = openSheet(`
      <h3>指定解锁 / 收回功能</h3>
      <div class="ops-meta">用户 #${uid} · 点开关立即生效，不用再手打功能代码</div>
      <div style="margin-top:8px">
      ${UNLOCK_FEATURES.map(([f, name, desc]) => `
        <div class="ops-row">
          <span>${name}<div class="ops-meta">${desc}</div></span>
          <input type="checkbox" class="sw" data-unlock="${f}" ${has(f) ? 'checked' : ''}>
        </div>`).join('')}
      </div>
      <button class="primary" style="width:100%;margin-top:16px;min-height:44px" onclick="opsCloseSheet()">完成</button>`);
    sheet.querySelectorAll('[data-unlock]').forEach(sw => {
      sw.onchange = async () => {
        const feature = sw.dataset.unlock, grant = sw.checked;
        const name = (UNLOCK_FEATURES.find(x => x[0] === feature) || [])[1] || feature;
        sw.disabled = true;
        try {
          await afetch('/admin/api/users/' + uid + '/unlock', { method: 'POST', body: { feature, grant } });
          toast((grant ? '已解锁「' : '已收回「') + name + '」');
        } catch (e) { sw.checked = !grant; aAlert(e.message); }
        sw.disabled = false;
      };
    });
  };

  /* ---------- 用户画像：基础 + 兴趣主题 + 标签（替代满屏 undefined 的旧版） ---------- */
  window.userProfileFull = async function (uid) {
    const sheet = openSheet('<h3>用户画像</h3><div class="ops-meta">正在汇总该用户的活跃与兴趣…</div>');
    let d;
    try { d = await afetch('/admin/api/ops/users/' + uid + '/profile'); }
    catch (e) { sheet.innerHTML = '<h3>用户画像</h3><div class="err-card">' + esc(e.message) + '</div>'; return; }
    renderProfile(sheet, uid, d);
  };
  function renderProfile(sheet, uid, d) {
    const u = d.user || {};
    const vipTxt = (u.vip_level >= 2 ? 'SVIP' : u.vip_level >= 1 ? 'VIP' : '普通') +
      (u.vip_until && u.vip_until > Date.now() ? '（到期 ' + fmtT(u.vip_until) + '）' : '');
    const maxTopic = Math.max(1, ...(d.topics || []).map(t => t.score));
    const maxHour = Math.max(1, ...(d.hours || [1]));
    const tags = d.tags || [];
    sheet.innerHTML = `
      <h3>用户画像 · ${esc(u.username || '')}</h3>
      <div class="ops-meta">账号 ${esc(u.account || '')}（#${u.id}）· ${u.status === 'banned' ? '已封禁' : '正常'} · ${vipTxt}
        · 画像计算于 ${fmtT(d.computed_at)} <button class="tbtn" id="opsProfRefresh">重新计算</button></div>
      <div class="ops-sec">标签（自动生成 + 手动）</div>
      <div id="opsTags">${tags.map(t => `<span class="ops-chip">${esc(t.tag)}${t.source === 'manual' ? ' ·手动' : ''}<button data-deltag="${t.id}" title="删除标签">×</button></span>`).join('') || '<span class="ops-meta">暂无标签，点「重新计算」生成</span>'}</div>
      <div style="display:flex;gap:8px;margin-top:4px">
        <input id="opsNewTag" placeholder="手动加标签，如 重点关注" maxlength="20" style="flex:1">
        <button id="opsAddTag">添加</button>
      </div>
      <div class="ops-sec">兴趣主题（据其发送的 ${d.textSampled || 0} 条文本消息汇总，只看主题不看原文）</div>
      ${(d.topics || []).slice(0, 8).map(t => `
        <div class="ops-bar"><span class="nm">${esc(t.name)}</span>
          <span class="track"><span class="fill" style="display:block;width:${Math.round(t.score / maxTopic * 100)}%"></span></span>
          <span>${t.score}</span></div>`).join('') || '<div class="ops-meta">聊天样本太少，暂无明显主题</div>'}
      ${(d.keywords || []).length ? '<div class="ops-sec">高频词</div><div>' +
        d.keywords.map(k => `<span class="ops-chip">${esc(k.word)} ×${k.count}</span>`).join('') + '</div>' : ''}
      <div class="ops-sec">活跃时段${d.peakHour >= 0 ? '（最活跃 ' + d.peakHour + ':00 前后）' : ''}</div>
      <div class="ops-hours">${(d.hours || []).map((v, h) => `<div title="${h}:00 · ${v}" style="height:${Math.max(4, Math.round(v / maxHour * 100))}%"></div>`).join('')}</div>
      <div class="ops-meta" style="display:flex;justify-content:space-between"><span>0时</span><span>6时</span><span>12时</span><span>18时</span><span>23时</span></div>
      <div class="ops-sec">常用功能</div>
      <div>${(d.features || []).map(f => `<span class="ops-chip">${esc(f.name)} ×${f.count}</span>`).join('') || '<span class="ops-meta">暂无打点数据</span>'}</div>
      <div class="ops-sec">基础与活跃</div>
      <div class="ops-kv">
        <div><span>成长值</span><br><b>${u.growth_value ?? 0}</b></div>
        <div><span>累计消费</span><br><b>${yuan(d.spent_cents)}</b></div>
        <div><span>钱包余额</span><br><b>${yuan(d.balance_cents)}</b></div>
        <div><span>发消息</span><br><b>${d.msgs ?? 0} 条</b></div>
        <div><span>动态</span><br><b>${d.moments ?? 0} 条</b></div>
        <div><span>登录</span><br><b>${d.logins ?? 0} 次</b></div>
        <div><span>好友 / 群</span><br><b>${d.friends ?? 0} / ${d.groups ?? 0}</b></div>
        <div><span>签到</span><br><b>${d.checkins ?? 0} 次</b></div>
        <div><span>活跃天数</span><br><b>${d.activeDays ?? 0} 天</b></div>
        <div><span>注册</span><br><b>${fmtT(u.created_at)}</b></div>
        <div><span>最近活跃</span><br><b>${fmtT(u.last_active_at)}</b></div>
        <div><span>地区</span><br><b>${esc(u.location || '-')}</b></div>
      </div>
      <button class="primary" style="width:100%;margin-top:18px;min-height:44px" onclick="opsCloseSheet()">关闭</button>`;
    sheet.querySelector('#opsProfRefresh').onclick = async () => {
      try { renderProfile(sheet, uid, await afetch('/admin/api/ops/users/' + uid + '/profile/recompute', { method: 'POST', body: {} })); toast('画像已重新计算'); }
      catch (e) { aAlert(e.message); }
    };
    sheet.querySelector('#opsAddTag').onclick = async () => {
      const tag = sheet.querySelector('#opsNewTag').value.trim();
      if (!tag) return;
      try {
        const r = await afetch('/admin/api/ops/users/' + uid + '/tags', { method: 'POST', body: { tag } });
        d.tags = r.tags; renderProfile(sheet, uid, d);
      } catch (e) { aAlert(e.message); }
    };
    sheet.querySelectorAll('[data-deltag]').forEach(b => b.onclick = async () => {
      try {
        const r = await afetch('/admin/api/ops/users/' + uid + '/tags/' + b.dataset.deltag, { method: 'DELETE' });
        d.tags = r.tags; renderProfile(sheet, uid, d);
      } catch (e) { aAlert(e.message); }
    });
  }

  /* ---------- 一键管理网站 ---------- */
  window.tabOneClick = async function () {
    const d = await afetch('/admin/api/ops/overview');
    const m = d.monitor || {};
    const memPct = m.mem_total ? Math.round((1 - m.mem_free / m.mem_total) * 100) : 0;
    const diskPct = m.disk_total ? Math.round((1 - m.disk_free / m.disk_total) * 100) : 0;
    $('tabContent').innerHTML = `
      <h2 style="margin-bottom:6px;">一键管理网站</h2>
      <div class="b-meta" style="margin-bottom:12px;">常用运维动作一处办完；每项都有二次确认并写操作日志。${d.exceptions_open ? '<b style="color:#d94848">当前有 ' + d.exceptions_open + ' 条未处理异常</b>，去「异常中心」看看。' : '当前无未处理异常。'}</div>

      <div class="uc-sec">站点开关</div>
      <div class="perm-row"><span>维护模式<div class="b-meta">开启后普通用户无法使用（接口 503），管理员与后台不受影响</div></span>
        <input type="checkbox" class="sw" id="ocMaint" ${d.maintenance ? 'checked' : ''}></div>
      <div class="perm-row"><span>开放注册<div class="b-meta">关闭后新用户无法注册，老用户登录不受影响</div></span>
        <input type="checkbox" class="sw" id="ocReg" ${d.register_open ? 'checked' : ''}></div>

      <div class="uc-sec">一键操作</div>
      <div class="ops-grid">
        <button id="ocBackup">一键数据库备份</button>
        <button id="ocHealth">一键健康检查</button>
        <button id="ocAnnounce">一键全站公告</button>
        <button id="ocReconcile">一键钱包对账</button>
        <button id="ocCleanup">一键清理</button>
        <button id="ocProfiles">全量计算用户画像</button>
      </div>
      <div id="ocResult"></div>

      <div class="uc-sec">数据库备份（自动备份每日一份）</div>
      <div class="perm-row"><span>定时自动备份<div class="b-meta">每日自动备份，保留份数可配</div></span>
        <span style="display:flex;gap:8px;align-items:center"><input type="checkbox" class="sw" id="ocAutoBk" ${d.auto_backup_enabled ? 'checked' : ''}>
        <label style="font-size:13px">保留 <input id="ocKeep" type="number" value="${d.auto_backup_keep}" min="1" max="100" style="width:64px"> 份</label>
        <button id="ocBkCfg">保存</button></span></div>
      <table><tr><th>备份文件</th><th>大小</th><th>时间</th><th>操作</th></tr>
      ${(d.backups || []).map(b => `<tr><td>${esc(b.name)}</td><td>${fmtBytes(b.size)}</td><td>${fmtT(b.mtime)}</td>
        <td><div class="ops"><button class="tbtn" data-bkdl="${esc(b.name)}">下载</button>
        <button class="tbtn danger" data-bkdel="${esc(b.name)}">删除</button></div></td></tr>`).join('')
        || '<tr><td colspan="4"><div class="empty-tip">还没有备份，点上方「一键数据库备份」</div></td></tr>'}</table>

      <div class="uc-sec">系统资源监控</div>
      <div class="ops-kv">
        <div><span>在线连接</span><br><b>${m.online ?? 0}</b></div>
        <div><span>CPU</span><br><b>${m.cpu_cores ?? '-'} 核 · 负载 ${m.load1 ?? '-'}</b></div>
        <div><span>内存</span><br><b>${memPct}%（进程 ${fmtBytes(m.proc_rss)}）</b></div>
        <div><span>磁盘</span><br><b>${diskPct}%（剩余 ${fmtBytes(m.disk_free)}）</b></div>
        <div><span>数据库</span><br><b>${fmtBytes(m.db_size)}</b></div>
        <div><span>运行时长</span><br><b>${Math.floor((m.uptime_sec || 0) / 3600)} 小时 ${Math.floor(((m.uptime_sec || 0) % 3600) / 60)} 分</b></div>
      </div>
      <button id="ocMonitor" style="margin-top:8px">刷新监控</button>

      <div class="uc-sec">注册与留存漏斗</div>
      <div id="ocFunnel">加载中…</div>

      <div class="uc-sec">数据导出</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <a href="/admin/api/export/users.csv" onclick="return dlWithToken(event, this.href)"><button>用户列表 CSV</button></a>
        <a href="/admin/api/ops/export/wallet.csv" onclick="return dlWithToken(event, this.href)"><button>钱包流水 CSV</button></a>
        <a href="/admin/api/ops/export/orders.csv" onclick="return dlWithToken(event, this.href)"><button>商城订单 CSV</button></a>
      </div>

      <div class="uc-sec">敏感词命中（实时）</div>
      <div id="ocHits">加载中…</div>`;

    const result = html => { $('ocResult').innerHTML = html; };
    $('ocMaint').onchange = async e => {
      const on = e.target.checked;
      if (!await aConfirm(on ? '开启维护模式？普通用户将无法使用，管理员不受影响。' : '关闭维护模式，恢复正常使用？')) { e.target.checked = !on; return; }
      await afetch('/admin/api/ops/maintenance', { method: 'POST', body: { on } });
      toast(on ? '维护模式已开启' : '维护模式已关闭');
    };
    $('ocReg').onchange = async e => {
      const open = e.target.checked;
      if (!await aConfirm(open ? '开放注册？' : '关闭注册？新用户将无法注册。')) { e.target.checked = !open; return; }
      await afetch('/admin/api/ops/register', { method: 'POST', body: { open } });
      toast(open ? '已开放注册' : '已关闭注册');
    };
    $('ocBackup').onclick = async () => {
      if (!await aConfirm('立即备份一次数据库？')) return;
      result('<div class="b-meta">备份中…</div>');
      try { const r = await afetch('/admin/api/ops/backup', { method: 'POST', body: {} }); toast('备份完成：' + r.file); tabOneClick(); }
      catch (e) { result('<div class="err-card">' + esc(e.message) + '</div>'); }
    };
    $('ocHealth').onclick = async () => {
      result('<div class="b-meta">健康检查中…</div>');
      const r = await afetch('/admin/api/ops/health', { method: 'POST', body: {} });
      result('<div class="uc-sec">健康检查结果（' + fmtT(r.at) + '）</div>' + r.checks.map(c =>
        `<div class="ops-row"><span><span class="ops-light" style="background:${c.ok ? '#3d9970' : '#d94848'}"></span>${esc(c.name)}</span><span class="ops-meta" style="text-align:right">${esc(c.detail)}</span></div>`).join(''));
    };
    $('ocAnnounce').onclick = async () => {
      const content = await aPrompt('全站公告内容（在线用户立即收到，公告栏同步展示）', '');
      if (!content) return;
      if (!await aConfirm('确定发布这条全站公告？')) return;
      const r = await afetch('/admin/api/ops/announce', { method: 'POST', body: { content } });
      toast('公告已发布，当前在线 ' + r.online + ' 人');
    };
    $('ocReconcile').onclick = async () => {
      result('<div class="b-meta">对账中…</div>');
      const r = await afetch('/admin/api/ops/reconcile', { method: 'POST', body: {} });
      result(`<div class="uc-sec">钱包对账结果</div><div class="b-meta">共 ${r.users} 个钱包 / ${r.txns} 笔流水，差异 ${r.diff_total} 处${r.diff_total ? '（已记入异常中心）' : '，账实相符'}</div>` +
        (r.diffs.length ? '<table><tr><th>用户ID</th><th>问题</th><th>余额</th><th>账本合计</th><th>差额</th></tr>' +
          r.diffs.map(x => `<tr><td>${x.user_id}</td><td>${esc(x.kind)}</td><td>${yuan(x.balance_cents)}</td><td>${yuan(x.ledger_cents)}</td><td>${yuan(x.diff_cents)}</td></tr>`).join('') + '</table>' : ''));
    };
    $('ocCleanup').onclick = async () => {
      const pv = await afetch('/admin/api/ops/cleanup/preview');
      const lines = pv.items.map(i => `· ${i.label}：${i.count} 项${i.bytes ? '（' + fmtBytes(i.bytes) + '）' : ''}`).join('\n');
      if (!await aConfirm('将清理以下内容，确定执行？\n' + lines)) return;
      const r = await afetch('/admin/api/ops/cleanup', { method: 'POST', body: {} });
      result('<div class="uc-sec">清理完成</div>' + r.done.map(x =>
        `<div class="ops-row"><span>${esc(x.label)}</span><span>${x.error ? '失败：' + esc(x.error) : '已清 ' + x.count + ' 项'}</span></div>`).join(''));
    };
    $('ocProfiles').onclick = async () => {
      if (!await aConfirm('为全部用户重新计算兴趣画像与自动标签？用户多时需要一点时间，后台进行。')) return;
      let job = await afetch('/admin/api/ops/profile/recompute-all', { method: 'POST', body: {} });
      const show = () => result(`<div class="b-meta">画像计算${job.running ? '中' : '完成'}：${job.done} / ${job.total} 个用户</div>`);
      show();
      while (job.running) {
        await new Promise(r => setTimeout(r, 1200));
        job = await afetch('/admin/api/ops/profile/recompute-all');
        show();
      }
      toast('全量画像计算完成');
    };
    $('ocBkCfg').onclick = async () => {
      await afetch('/admin/api/ops/auto-backup-config', { method: 'POST', body: { enabled: $('ocAutoBk').checked, keep: Number($('ocKeep').value) || 14 } });
      toast('自动备份配置已保存');
    };
    document.querySelectorAll('[data-bkdl]').forEach(b => b.onclick = async () => {
      const r = await fetch('/admin/api/ops/backups/download', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + atoken },
        body: JSON.stringify({ name: b.dataset.bkdl }),
      });
      if (!r.ok) return aAlert('下载失败（' + r.status + '）');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await r.blob()); a.download = b.dataset.bkdl; a.click();
    });
    document.querySelectorAll('[data-bkdel]').forEach(b => b.onclick = async () => {
      if (!await aConfirm('删除备份 ' + b.dataset.bkdel + '？删了就恢复不了。')) return;
      await afetch('/admin/api/ops/backups/delete', { method: 'POST', body: { name: b.dataset.bkdel } });
      tabOneClick();
    });
    $('ocMonitor').onclick = () => tabOneClick();

    // 漏斗 + 敏感词命中（异步填充，不阻塞主面板）
    afetch('/admin/api/ops/funnel').then(f => {
      const max = Math.max(1, ...(f.steps || []).map(s => s.count));
      $('ocFunnel').innerHTML = (f.steps || []).map(s =>
        `<div class="ops-bar"><span class="nm" style="width:130px">${esc(s.label)}</span>
         <span class="track"><span class="fill" style="display:block;width:${Math.round(s.count / max * 100)}%"></span></span>
         <span>${s.count}</span></div>`).join('') +
        `<div class="ops-meta">近7天注册 ${f.reg7} · 近30天注册 ${f.reg30} · 昨日注册 ${f.yesterday_reg} 人中今日回来 ${f.yesterday_back} 人（次日留存）</div>`;
    }).catch(e => { $('ocFunnel').innerHTML = '<div class="b-meta">漏斗加载失败：' + esc(e.message) + '</div>'; });
    afetch('/admin/api/ops/sensitive-hits?size=15').then(h => {
      $('ocHits').innerHTML =
        ((h.top7d || []).length ? '<div style="margin-bottom:6px">' + h.top7d.map(t => `<span class="ops-chip">${esc(t.word)} ×${t.c}</span>`).join('') + '</div>' : '') +
        '<table><tr><th>时间</th><th>敏感词</th><th>用户</th><th>内容摘录</th></tr>' +
        ((h.list || []).map(x => `<tr><td style="white-space:nowrap">${fmtT(x.created_at)}</td><td>${esc(x.word)}</td><td>${esc(x.username || (x.user_id ? '#' + x.user_id : '未知'))}</td><td>${esc(x.excerpt || '')}</td></tr>`).join('')
          || '<tr><td colspan="4"><div class="empty-tip">暂无命中记录（用户发消息/动态命中敏感词后会出现在这里）</div></td></tr>') + '</table>';
    }).catch(e => { $('ocHits').innerHTML = '<div class="b-meta">命中列表加载失败：' + esc(e.message) + '</div>'; });
  };

  /* ---------- 异常中心 ---------- */
  window.tabExceptions = async function () {
    const st = pageState.excStatus || '';
    const page = pageState.exceptions || 1;
    const d = await afetch(`/admin/api/ops/exceptions?page=${page}&size=20&status=${st}`);
    const c = d.counts || {};
    const stTxt = { open: '<span style="color:#d94848">待处理</span>', auto_handled: '<span style="color:#3d9970">已自动处理</span>', resolved: '<span style="color:var(--sub)">已处理</span>' };
    $('tabContent').innerHTML = `
      <h2 style="margin-bottom:6px;">异常中心</h2>
      <div class="b-meta" style="margin-bottom:12px;">服务端异常自动落库：能自动恢复的（数据库锁忙、face-svc 掉线拉起、磁盘不足清旧备份）系统先处理并记录；处理不了的在这里亮红点等你。进程级未捕获异常只记录不退出，不会把全站打挂。</div>
      <div class="filterbar">
        ${[['', '全部'], ['open', '待处理' + (c.open ? '（' + c.open + '）' : '')], ['auto_handled', '已自动处理'], ['resolved', '已处理']]
          .map(([v, t]) => `<button class="${st === v ? 'primary' : ''}" data-xcarg1="${esc(v)}" onclick="pageState.excStatus=this.dataset.xcarg1;pageState.exceptions=1;switchTab('exceptions')">${t}</button>`).join('')}
        <span style="flex:1"></span>
        <button id="excTest">注入测试异常</button>
      </div>
      <table><tr><th>状态</th><th>类型</th><th>异常</th><th>次数</th><th>最近发生</th><th>自动处理</th><th>操作</th></tr>
      ${(d.list || []).map(x => `<tr>
        <td style="white-space:nowrap">${stTxt[x.status] || esc(x.status)}</td>
        <td>${esc(x.type)}</td>
        <td style="white-space:normal;max-width:340px">${esc(x.message)}${x.context ? '<div class="b-meta">' + esc(x.context) + '</div>' : ''}</td>
        <td>${x.count}</td>
        <td style="white-space:nowrap">${fmtT(x.last_at)}</td>
        <td style="white-space:normal;max-width:260px">${esc(x.auto_action || '-')}</td>
        <td>${x.status === 'open' ? `<button class="tbtn" data-resolve="${x.id}">标记已处理</button>` : ''}</td>
      </tr>`).join('') || '<tr><td colspan="7"><div class="empty-tip">没有异常记录，系统运行平稳。</div></td></tr>'}</table>
      ${pagerHtml('exceptions', d.total, 20)}`;
    document.querySelectorAll('[data-resolve]').forEach(b => b.onclick = async () => {
      await afetch('/admin/api/ops/exceptions/' + b.dataset.resolve + '/resolve', { method: 'POST', body: {} });
      refreshExcBadge(); tabExceptions();
    });
    $('excTest').onclick = async () => {
      const kind = await aPick({ title: '注入哪种测试异常？', def: 'db_busy', options: [
        { value: 'generic', label: '普通异常' },
        { value: 'db_busy', label: '数据库锁忙', sub: '系统会自动处理' },
        { value: 'face', label: '人脸服务掉线', sub: '系统会自动拉起' }] });
      if (!kind) return;
      try {
        const r = await afetch('/admin/api/ops/exceptions/test-inject', { method: 'POST', body: { kind } });
        aAlert('已注入并落库：状态=' + r.exception.status + (r.exception.auto_action ? '\n自动处理：' + r.exception.auto_action : ''));
        refreshExcBadge(); tabExceptions();
      } catch (e) { aAlert(e.message); }
    };
  };


  /* ---------- 发版与协议：安装包管理 / 协议文档管理 / 版本动态墙 ---------- */
  const GRAY_TXT = r => r.gray_mode === 'group' ? '灰度·用户组 ' + (r.gray_group || '') : r.gray_mode === 'ids' ? '灰度·指定 ID' : '全量';
  const STATUS_TXT = r => r.disabled ? '已停用' : r.is_active ? '当前生效' : '已下架';
  let avSubTab = 'packages';

  window.tabAppVersions = async function () {
    let rows, pol;
    try {
      [rows, pol] = await Promise.all([afetch('/admin/api/app-versions'), afetch('/admin/api/app-versions/policy')]);
    } catch (e) {
      $('tabContent').innerHTML = `<h2 style="margin-bottom:12px;">发版与协议</h2>
        <div class="err-card"><div style="font-weight:600;font-size:15px;margin-bottom:6px;">权限不足：这个页面需要「站点设置」（siteset）权限</div>
        <div style="color:var(--sub);font-size:13px;line-height:1.8;">上传更新包、发布新版本、修改隐私政策/用户协议都归「站点设置（siteset）」权限管，你当前账号没有这个权限，所以打不开（${esc(e.message)}）。<br>
        开通方法：请找站长在后台「角色 &amp; 权限管理」页为你所属角色勾选「发版与协议」页（或「站点设置」模块）并保存，保存即生效，你刷新后台即可进入。超级站长恒有此权限，不会被拦。</div></div>`;
      return;
    }
    rows = rows || [];
    const cur = { user: rows.find(r => r.app === 'user' && r.is_active && !r.disabled), admin: rows.find(r => r.app === 'admin' && r.is_active && !r.disabled) };
    const curTxt = a => cur[a] ? 'v' + esc(cur[a].version_name) + '（code ' + cur[a].version_code + '，下载 ' + cur[a].download_count + ' 次）' : '尚未发布';
    const subBtn = (k, t) => `<button data-avsub="${k}" style="min-height:42px;padding:0 16px;border-radius:10px;${avSubTab === k ? 'background:#2F3440;color:#fff;border:1px solid #2F3440;' : ''}">${t}</button>`;
    $('tabContent').innerHTML = `
      <h2 style="margin-bottom:6px;">发版与协议</h2>
      <div class="b-meta" style="margin-bottom:10px;">上传新版本更新包、灰度发布、协议文档、版本动态墙，都在这一页。</div>
      <div class="ops-kv" style="margin-bottom:10px;">
        <div><span>用户端当前生效版</span><br><b>${curTxt('user')}</b></div>
        <div><span>后台端当前生效版</span><br><b>${curTxt('admin')}</b></div>
        <div><span>隐私政策最后修改</span><br><b>${pol.privacy_updated_at ? fmtT(pol.privacy_updated_at) : '从未修改'}</b></div>
        <div><span>用户协议最后修改</span><br><b>${pol.terms_updated_at ? fmtT(pol.terms_updated_at) : '从未修改'}</b></div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
        ${subBtn('packages', '安装包管理')}${subBtn('agreements', '协议文档管理')}${subBtn('wall', '版本动态墙')}
      </div>
      <div id="avSubBody"></div>`;
    document.querySelectorAll('[data-avsub]').forEach(b => b.onclick = () => { avSubTab = b.dataset.avsub; tabAppVersions(); });
    if (avSubTab === 'agreements') return renderAgreements();
    if (avSubTab === 'wall') return renderWall(rows);
    return renderPackages(rows);
  };

  function renderPackages(rows) {
    const nextCode = a => Math.max(0, ...rows.filter(r => r.app === a).map(r => r.version_code)) + 1;
    const inApp = !!(window.XCBridge && typeof XCBridge.pickAndUploadApk === 'function');
    const inputCss = 'width:100%;min-height:40px;box-sizing:border-box;';
    $('avSubBody').innerHTML = `
      <div class="uc-sec">上传新版本 APK</div>
      <div class="b-meta" style="margin-bottom:8px;line-height:1.8;">校验 .apk 后缀与大小（上限 400MB，分片上传绕反代限制），上传后自动计算 MD5/SHA256。在下方点「设为当前版」才推送；灰度版只推给匹配用户。<b>所有版本必须同签名、同包名</b>，否则无法覆盖安装。</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:10px;">
        <label style="font-size:13px;">应用<br><select id="avApp" style="${inputCss}"><option value="user">用户端 App</option><option value="admin">后台端 App</option></select></label>
        <label style="font-size:13px;">版本号 version_code（须比当前大）<br><input id="avCode" type="number" min="1" step="1" value="${nextCode('user')}" style="${inputCss}"></label>
        <label style="font-size:13px;">版本名称 version_name<br><input id="avName" placeholder="如 1.3.2" style="${inputCss}"></label>
        <label style="font-size:13px;">更新标题<br><input id="avTitle" placeholder="如 后台优化与版本动态墙" style="${inputCss}"></label>
        <label style="font-size:13px;">最低兼容 version_code（低于此版强制更新，0=不限）<br><input id="avMinCompat" type="number" min="0" step="1" value="0" style="${inputCss}"></label>
        <label style="font-size:13px;">发布范围<br><select id="avGrayMode" style="${inputCss}">
          <option value="all">全量发布</option><option value="group">灰度：指定用户组</option><option value="ids">灰度：指定用户 ID</option></select></label>
        <label style="font-size:13px;" id="avGrayGroupWrap">用户组<br><select id="avGrayGroup" style="${inputCss}">
          <option value="vip">VIP</option><option value="svip">SVIP</option><option value="normal">普通用户</option><option value="admin">管理员</option></select></label>
        <label style="font-size:13px;" id="avGrayIdsWrap">用户 ID 列表（逗号分隔）<br><input id="avGrayIds" placeholder="如 1,2,3" style="${inputCss}"></label>
      </div>
      <div style="display:flex;gap:18px;flex-wrap:wrap;margin:10px 0;">
        <label style="display:flex;gap:7px;align-items:center;font-size:13.5px;"><input type="checkbox" class="sw" id="avForce">强制更新（不更新无法继续用）</label>
        <label style="display:flex;gap:7px;align-items:center;font-size:13.5px;"><input type="checkbox" class="sw" id="avPush" checked>推送启用（关：检查更新不提示）</label>
      </div>
      <div style="font-size:13px;margin-bottom:5px;">更新详情（展示给用户）</div>
      <textarea id="avLog" rows="3" style="width:100%;box-sizing:border-box;font-size:13.5px;line-height:1.7;padding:10px;border:1px solid var(--line,#d9dee6);border-radius:8px;" placeholder="例：后台优化、修复用户画像、新增一键管理"></textarea>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px;">
        ${inApp
          ? '<button class="primary" id="avNative" style="min-height:46px;padding:0 20px;">选择 APK 文件并上传</button><span class="b-meta">后台 App 专用通道：原生流式直传，大文件也稳</span>'
          : '<input type="file" id="avFile" accept=".apk,application/vnd.android.package-archive" style="width:auto;max-width:100%;"><button class="primary" id="avUpload" style="min-height:44px;">上传 APK</button>'}
        <button id="avExport" style="min-height:44px;">导出版本列表 CSV</button>
      </div>
      <div id="avProgWrap" style="display:none;margin-top:10px;">
        <div class="ops-bar"><span class="track"><span class="fill" id="avProgFill" style="display:block;width:0%"></span></span><span id="avProgTxt">0%</span></div>
      </div>
      <div class="b-meta" id="avMsg" style="margin-top:6px;"></div>

      <div class="uc-sec">版本列表</div>
      <div>${rows.length ? rows.map(r => `
        <div class="ops-row" style="align-items:flex-start;">
          <span style="min-width:0;flex:1;"><b>${r.app === 'admin' ? '后台端' : '用户端'} v${esc(r.version_name)}</b>（code ${r.version_code}）${r.title ? ' · ' + esc(r.title) : ''}
            <span style="background:${r.disabled ? '#9AA1AB' : r.is_active ? '#2F3440' : '#EEF1F4'};color:${r.disabled || r.is_active ? '#fff' : '#6B7280'};border-radius:6px;padding:1px 8px;font-size:12px;">${STATUS_TXT(r)}</span>
            ${r.force_update ? '<span style="background:#E54D42;color:#fff;border-radius:6px;padding:1px 8px;font-size:12px;">强制更新</span>' : '<span class="b-meta">普通更新</span>'}
            <div class="ops-meta" style="word-break:break-all;">${fmtBytes(r.file_size)} · ${fmtT(r.created_at)} · 下载 ${r.download_count} 次 · 上传人 ${esc(r.uploader || '-')} · ${GRAY_TXT(r)}${r.min_compat_code ? ' · 最低兼容 code ' + r.min_compat_code : ''} · 推送${r.push_enabled ? '开' : '关'}</div>
            <div class="ops-meta" style="word-break:break-all;">MD5 ${esc(r.md5 || '（旧版本未记录）')} · 下载链接 /api/app/download/${r.id}</div>
            ${r.changelog ? '<div class="ops-meta" style="white-space:pre-wrap;">' + esc(r.changelog) + '</div>' : ''}
          </span>
          <span style="display:flex;gap:6px;flex:none;flex-wrap:wrap;">
            ${r.is_active && !r.disabled ? '' : `<button data-avact="${r.id}">设为当前版</button>`}
            <button data-avpreview="${r.id}">预览文案</button>
            <button data-aved="${r.id}">编辑灰度</button>
            <button data-avcopy="${r.id}">复制下载链接</button>
            <button data-avdis="${r.id}" data-off="${r.disabled ? 0 : 1}">${r.disabled ? '恢复' : '停用'}</button>
            <button class="danger" data-avdel="${r.id}">删除</button>
          </span>
        </div>`).join('') : '<div class="empty-tip">暂无版本，先在上方上传一个 APK</div>'}</div>`;

    const msg = t => { const el = $('avMsg'); if (el) el.textContent = t; };
    const prog = pct => { $('avProgWrap').style.display = ''; $('avProgFill').style.width = pct + '%'; $('avProgTxt').textContent = pct + '%'; };
    const grayUi = () => {
      $('avGrayGroupWrap').style.display = $('avGrayMode').value === 'group' ? '' : 'none';
      $('avGrayIdsWrap').style.display = $('avGrayMode').value === 'ids' ? '' : 'none';
    };
    $('avGrayMode').onchange = grayUi; grayUi();
    $('avApp').onchange = () => { $('avCode').value = nextCode($('avApp').value); };
    const formVals = () => ({
      app: $('avApp').value,
      version_code: Math.floor(Number($('avCode').value)),
      version_name: $('avName').value.trim(),
      title: $('avTitle').value.trim(),
      changelog: $('avLog').value,
      force_update: $('avForce').checked,
      gray_mode: $('avGrayMode').value,
      gray_group: $('avGrayGroup').value,
      gray_ids: $('avGrayIds').value.trim(),
      min_compat_code: Math.max(0, Math.floor(Number($('avMinCompat').value) || 0)),
      push_enabled: $('avPush').checked,
    });
    const valid = v => {
      if (!v.version_code || v.version_code < 1) { msg('version_code 须为正整数'); return false; }
      if (!v.version_name) { msg('version_name 必填，如 1.3.2'); return false; }
      if (v.gray_mode === 'ids' && !v.gray_ids) { msg('灰度指定 ID 时请填写用户 ID 列表'); return false; }
      return true;
    };
    if (inApp) {
      /* 防连点：上传期间禁用按钮；进度回调续命看门狗，取消选文件（无回调）
         180 秒无动静自动恢复，避免按钮永久锁死。 */
      let apkWatch = null;
      const apkBusy = on => {
        const b = $('avNative'); if (b) { b.disabled = on; b.textContent = on ? '上传中…（请勿重复点击）' : '选择 APK 文件并上传'; }
        clearTimeout(apkWatch);
        if (on) apkWatch = setTimeout(() => apkBusy(false), 180000);
      };
      window.__xcApkUploadProgress = pct => { apkBusy(true); prog(Math.max(0, Math.min(100, Math.round(pct)))); };
      window.__xcApkUploadDone = json => {
        apkBusy(false);
        let d = {}; try { d = JSON.parse(json || '{}'); } catch {}
        if (d.ok) { prog(100); toast('APK 上传成功'); msg('上传成功，在版本列表点「设为当前版」即可推送'); setTimeout(() => switchTab('appversions'), 600); }
        else msg('上传失败：' + String(d.msg || '未知错误').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160));
      };
      $('avNative').onclick = () => {
        const b = $('avNative'); if (b && b.disabled) return;
        const v = formVals(); if (!valid(v)) return;
        apkBusy(true);
        prog(0); msg('请选择 APK 文件…');
        try { XCBridge.pickAndUploadApk(JSON.stringify({ token: atoken, ...v })); }
        catch (e) { apkBusy(false); msg('调起文件选择失败：' + e.message); }
      };
    } else {
      $('avUpload').onclick = () => {
        const upBtn = $('avUpload'); if (upBtn && upBtn.disabled) return; /* 防连点 */
        const f = $('avFile').files && $('avFile').files[0];
        if (!f) return msg('先选择 APK 文件');
        if (!/\.apk$/i.test(f.name)) return msg('只能上传 .apk 文件');
        if (f.size > 400 * 1024 * 1024) return msg('文件超过 400MB 上限');
        const v = formVals(); if (!valid(v)) return;
        const doneUp = () => { const b = $('avUpload'); if (b) { b.disabled = false; b.textContent = '上传 APK'; } };
        /* (v1.23.39) 4MB 分片顺序上传绕 openresty 413，进度按已确认片数真实推进，失败自动重试本片 */
        (async () => {
          const CH = 4 * 1024 * 1024, totalChunks = Math.ceil(f.size / CH);
          const hdr = { Authorization: 'Bearer ' + atoken };
          const postJson = async (url, body) => {
            const r = await fetch(url, { method: 'POST', headers: { ...hdr, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || (d.code !== undefined && d.code !== 0)) throw new Error(d.msg || ('服务器拒绝（HTTP ' + r.status + '），请重试'));
            return d.data || d;
          };
          if (upBtn) { upBtn.disabled = true; upBtn.textContent = '上传中…'; }
          prog(0); msg('分片上传中…（大文件请勿关页，断了重选同一文件可续传）');
          try {
            const init = await postJson('/admin/api/app-versions/upload-chunk/init',
              { ...v, filename: f.name, total_size: f.size, total_chunks: totalChunks });
            let i = init.received || 0;
            for (; i < totalChunks; i++) {
              const blob = f.slice(i * CH, Math.min(f.size, (i + 1) * CH));
              let done = false;
              for (let attempt = 0; attempt < 3 && !done; attempt++) {
                try {
                  const r = await fetch('/admin/api/app-versions/upload-chunk/' + init.upload_id + '/' + i,
                    { method: 'POST', headers: { ...hdr, 'Content-Type': 'application/octet-stream' }, body: blob });
                  const d = await r.json().catch(() => ({}));
                  if (!r.ok) throw new Error(d.msg || ('HTTP ' + r.status));
                  if (d.data && d.data.expect !== undefined && d.data.expect < i) { i = d.data.expect - 1; }
                  done = true;
                } catch (e) { if (attempt === 2) throw e; await new Promise(r2 => setTimeout(r2, 800)); }
              }
              prog(Math.min(99, Math.round((i + 1) / totalChunks * 100)));
            }
            await postJson('/admin/api/app-versions/upload-chunk/' + init.upload_id + '/complete', {});
            prog(100); toast('APK 上传成功'); msg('上传成功，在版本列表点「设为当前版」即可推送');
            setTimeout(() => switchTab('appversions'), 600);
          } catch (e) {
            msg('上传失败：' + String(e.message || e).replace(/<[^>]*>/g, ' ').trim().slice(0, 160));
          } finally { doneUp(); }
        })();
      };
    }
    $('avExport').onclick = async () => {
      const r = await fetch('/admin/api/app-versions/export.csv', { headers: { Authorization: 'Bearer ' + atoken } });
      if (!r.ok) return aAlert('导出失败：HTTP ' + r.status);
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'app-versions.csv'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    };
    document.querySelectorAll('[data-avact]').forEach(b => b.onclick = async () => {
      if (!await aConfirm('设为当前版？匹配灰度范围的用户检查更新时会收到这一版。')) return;
      await afetch('/admin/api/app-versions/' + b.dataset.avact + '/activate', { method: 'POST', body: {} });
      toast('已设为当前版'); switchTab('appversions');
    });
    document.querySelectorAll('[data-avdel]').forEach(b => b.onclick = async () => {
      if (!await aConfirm('删除这个版本？安装包文件会一并删除，操作记入审计日志。')) return;
      await afetch('/admin/api/app-versions/' + b.dataset.avdel, { method: 'DELETE' });
      toast('已删除'); switchTab('appversions');
    });
    document.querySelectorAll('[data-avdis]').forEach(b => b.onclick = async () => {
      const off = b.dataset.off === '1';
      if (!await aConfirm(off ? '停用这个版本？停用后不再推送，已设为当前版也会下架。' : '恢复这个版本？恢复后可重新设为当前版。')) return;
      await afetch('/admin/api/app-versions/' + b.dataset.avdis + '/disable', { method: 'POST', body: { disable: off } });
      toast(off ? '已停用' : '已恢复'); switchTab('appversions');
    });
    document.querySelectorAll('[data-avcopy]').forEach(b => b.onclick = async () => {
      const url = location.origin + '/api/app/download/' + b.dataset.avcopy;
      try { await navigator.clipboard.writeText(url); toast('下载链接已复制'); }
      catch { await aPrompt('复制下载链接：', url); }
    });
    document.querySelectorAll('[data-avpreview]').forEach(b => b.onclick = async () => {
      const p = await afetch('/admin/api/app-versions/' + b.dataset.avpreview + '/preview');
      openSheet(`<h3>${esc(p.title)}</h3>
        <div class="ops-meta">v${esc(p.version_name)}（code ${p.version_code}）· ${fmtBytes(p.size)} · ${p.force_update ? '强制更新，弹窗不可关闭' : '普通更新，可稍后提醒'}</div>
        <div style="white-space:pre-wrap;font-size:13.5px;line-height:1.8;background:var(--soft,#f5f6f7);border-radius:10px;padding:12px;margin-top:12px;">${esc(p.changelog || '优化体验，修复已知问题。')}</div>
        <div class="ops-meta" style="margin-top:8px;word-break:break-all;">MD5 ${esc(p.md5 || '-')} · ${esc(p.download_url)}</div>
        <button class="primary" style="width:100%;min-height:44px;margin-top:14px;" onclick="opsCloseSheet()">关闭预览</button>`);
    });
    document.querySelectorAll('[data-aved]').forEach(b => b.onclick = () => {
      const r = rows.find(x => x.id === Number(b.dataset.aved));
      if (!r) return;
      const sheet = openSheet(`<h3>编辑 v${esc(r.version_name)} 发布设置</h3>
        <div class="ops-meta">灰度范围、最低兼容、推送开关、标题与更新详情</div>
        <div class="ops-sec">更新标题</div><input id="aeTitle" value="${esc(r.title || '')}" style="width:100%;min-height:40px;box-sizing:border-box;">
        <div class="ops-sec">更新详情</div><textarea id="aeLog" rows="4" style="width:100%;box-sizing:border-box;">${esc(r.changelog || '')}</textarea>
        <div class="ops-sec">发布范围</div>
        <select id="aeGrayMode" style="width:100%;min-height:40px;">
          <option value="all" ${r.gray_mode === 'all' ? 'selected' : ''}>全量发布</option>
          <option value="group" ${r.gray_mode === 'group' ? 'selected' : ''}>灰度：指定用户组</option>
          <option value="ids" ${r.gray_mode === 'ids' ? 'selected' : ''}>灰度：指定用户 ID</option></select>
        <div class="ops-sec">用户组（灰度为用户组时生效）</div>
        <select id="aeGrayGroup" style="width:100%;min-height:40px;">
          ${['vip', 'svip', 'normal', 'admin'].map(g => `<option value="${g}" ${r.gray_group === g ? 'selected' : ''}>${g}</option>`).join('')}</select>
        <div class="ops-sec">用户 ID 列表（逗号分隔）</div>
        <input id="aeGrayIds" value="${esc(r.gray_ids || '')}" style="width:100%;min-height:40px;box-sizing:border-box;">
        <div class="ops-sec">最低兼容 version_code（0=不限）</div>
        <input id="aeMinCompat" type="number" min="0" value="${r.min_compat_code || 0}" style="width:100%;min-height:40px;box-sizing:border-box;">
        <label style="display:flex;gap:7px;align-items:center;margin-top:12px;font-size:13.5px;"><input type="checkbox" class="sw" id="aeForce" ${r.force_update ? 'checked' : ''}>强制更新</label>
        <label style="display:flex;gap:7px;align-items:center;margin-top:8px;font-size:13.5px;"><input type="checkbox" class="sw" id="aePush" ${r.push_enabled ? 'checked' : ''}>推送启用</label>
        <button class="primary" id="aeSave" style="width:100%;min-height:46px;margin-top:16px;">保存发布设置</button>`);
      sheet.querySelector('#aeSave').onclick = async () => {
        await afetch('/admin/api/app-versions/' + r.id, {
          method: 'PUT',
          body: {
            title: sheet.querySelector('#aeTitle').value,
            changelog: sheet.querySelector('#aeLog').value,
            gray_mode: sheet.querySelector('#aeGrayMode').value,
            gray_group: sheet.querySelector('#aeGrayGroup').value,
            gray_ids: sheet.querySelector('#aeGrayIds').value,
            min_compat_code: Number(sheet.querySelector('#aeMinCompat').value) || 0,
            force_update: sheet.querySelector('#aeForce').checked,
            push_enabled: sheet.querySelector('#aePush').checked,
          },
        });
        closeSheet(); toast('已保存'); switchTab('appversions');
      };
    });
  }

  /* ---------- 协议文档管理 ---------- */
  async function renderAgreements() {
    const body = $('avSubBody');
    body.innerHTML = '<div class="empty-tip">加载协议…</div>';
    let d;
    try { d = await afetch('/admin/api/agreements'); }
    catch (e) { body.innerHTML = '<div class="empty-tip">加载失败：' + esc(e.message) + '</div>'; return; }
    const list = d.list || [];
    body.innerHTML = `
      <div class="b-meta" style="margin:8px 0;line-height:1.8;">每次保存生成新文档版本（修改人/时间/备注），可看历史与回滚；协议更新后用户打开 App 必须同意新版才能继续，同意记录入库。${d.can_write ? '' : '你当前是只读权限（审核），不能修改。'}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
        ${d.can_write ? '<button id="agNew" style="min-height:42px;">新增协议类型</button>' : ''}
      </div>
      ${list.map(a => `
      <div class="uc-sec">${esc(a.name)}（${esc(a.type)}）· 第 ${a.version_no} 版 · ${a.enabled ? '生效中' : '已停用'}${a.effective_at && a.effective_at > Date.now() ? ' · 定时生效 ' + fmtT(a.effective_at) : ''}</div>
      <div class="b-meta" style="margin-bottom:6px;">最后修改：${a.updated_at ? fmtT(a.updated_at) : '从未修改'}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <button data-agmode="${a.id}:rich" style="min-height:38px;">富文本模式</button>
        <button data-agmode="${a.id}:text" style="min-height:38px;">纯文本模式</button>
        <button data-agh="${a.id}" style="min-height:38px;">历史版本</button>
        <button data-agc="${a.id}" style="min-height:38px;">同意记录</button>
        ${d.can_write ? `<button data-agtoggle="${a.id}" data-on="${a.enabled ? 0 : 1}" style="min-height:38px;">${a.enabled ? '停用协议' : '启用协议'}</button>
        <button data-agsched="${a.id}" style="min-height:38px;">定时生效</button>` : ''}
      </div>
      <div id="agTools_${a.id}" style="display:${a.format === 'rich' ? 'flex' : 'none'};gap:6px;flex-wrap:wrap;margin-bottom:6px;">
        ${[['bold', '加粗'], ['italic', '斜体'], ['underline', '下划线'], ['insertUnorderedList', '列表'], ['formatBlock:h3', '标题'], ['formatBlock:p', '正文']].map(([cmd, t]) =>
          `<button data-agcmd="${a.id}:${cmd}" style="min-height:36px;padding:0 12px;">${t}</button>`).join('')}
      </div>
      <div id="agRich_${a.id}" contenteditable="${d.can_write}" style="display:${a.format === 'rich' ? 'block' : 'none'};border:1px solid var(--line,#d9dee6);border-radius:8px;padding:12px;min-height:180px;font-size:13.5px;line-height:1.8;">${a.format === 'rich' ? a.content : ''}</div>
      <textarea id="agText_${a.id}" rows="10" ${d.can_write ? '' : 'readonly'} style="display:${a.format === 'rich' ? 'none' : 'block'};width:100%;box-sizing:border-box;font-size:13.5px;line-height:1.7;padding:10px;border:1px solid var(--line,#d9dee6);border-radius:8px;">${a.format === 'rich' ? '' : esc(a.content || '')}</textarea>
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
        ${d.can_write ? `<button class="primary" data-agsave="${a.id}" style="min-height:42px;">保存为新版本并生效</button>` : ''}
        <button data-agprev="${a.id}" style="min-height:42px;">实时预览</button>
      </div>
      <div id="agPrev_${a.id}" style="display:none;border:1px solid var(--line,#e5e7eb);border-radius:8px;padding:12px;margin-top:8px;font-size:13.5px;line-height:1.8;"></div>
      <div id="agExtra_${a.id}"></div>`).join('')}`;
    const modeOf = id => $('agRich_' + id).style.display !== 'none' ? 'rich' : 'text';
    const contentOf = id => modeOf(id) === 'rich' ? $('agRich_' + id).innerHTML : $('agText_' + id).value;
    document.querySelectorAll('[data-agmode]').forEach(b => b.onclick = () => {
      const [id, mode] = b.dataset.agmode.split(':');
      if (mode === 'rich' && modeOf(id) === 'text') {
        $('agRich_' + id).innerHTML = ($('agText_' + id).value || '').split(/\n\s*\n/)
          .map(p => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('');
      }
      if (mode === 'text' && modeOf(id) === 'rich') $('agText_' + id).value = $('agRich_' + id).innerText;
      $('agRich_' + id).style.display = mode === 'rich' ? 'block' : 'none';
      $('agTools_' + id).style.display = mode === 'rich' ? 'flex' : 'none';
      $('agText_' + id).style.display = mode === 'rich' ? 'none' : 'block';
    });
    document.querySelectorAll('[data-agcmd]').forEach(b => b.onclick = () => {
      const parts = b.dataset.agcmd.split(':');
      $('agRich_' + parts[0]).focus();
      if (parts[1] === 'formatBlock') document.execCommand('formatBlock', false, parts[2]);
      else document.execCommand(parts[1], false, null);
    });
    document.querySelectorAll('[data-agprev]').forEach(b => b.onclick = () => {
      const id = b.dataset.agprev, box = $('agPrev_' + id);
      const show = box.style.display === 'none';
      box.style.display = show ? '' : 'none';
      if (show) box.innerHTML = modeOf(id) === 'rich' ? contentOf(id)
        : (contentOf(id) || '（空）').split(/\n\s*\n/).map(p => '<p style="margin:0 0 10px;">' + esc(p).replace(/\n/g, '<br>') + '</p>').join('');
    });
    document.querySelectorAll('[data-agsave]').forEach(b => b.onclick = async () => {
      const id = b.dataset.agsave;
      const note = await aPrompt('本次修改备注（可空）：', '');
      if (note === null || note === undefined) return;
      try {
        await afetch('/admin/api/agreements/' + id + '/save', { method: 'POST', body: { content: contentOf(id), format: modeOf(id), note } });
        toast('已保存为新版本，立即生效'); tabAppVersions();
      } catch (e) { aAlert(e.message); }
    });
    document.querySelectorAll('[data-agtoggle]').forEach(b => b.onclick = async () => {
      await afetch('/admin/api/agreements/' + b.dataset.agtoggle + '/settings', { method: 'POST', body: { enabled: b.dataset.on === '1' } });
      toast('已更新'); tabAppVersions();
    });
    document.querySelectorAll('[data-agsched]').forEach(b => b.onclick = async () => {
      const v = await aPrompt('定时生效时间（格式 2026-12-11 09:00，留空=立即生效）：', '');
      if (v === null || v === undefined) return;
      const ts = v.trim() ? new Date(v.trim().replace(' ', 'T')).getTime() : 0;
      if (v.trim() && !ts) return aAlert('时间格式不对');
      await afetch('/admin/api/agreements/' + b.dataset.agsched + '/settings', { method: 'POST', body: { effective_at: ts } });
      toast(ts ? '已设定时生效' : '已改为立即生效'); tabAppVersions();
    });
    document.querySelectorAll('[data-agh]').forEach(b => b.onclick = async () => {
      const id = b.dataset.agh;
      const h = await afetch('/admin/api/agreements/' + id + '/history');
      $('agExtra_' + id).innerHTML = '<div class="uc-sec">历史版本</div>' + (h.list || []).map(v => `
        <div class="ops-row"><span>第 ${v.version_no} 版${v.id === h.current_version_id ? '（当前）' : ''} · ${esc(v.editor || '-')} · ${fmtT(v.created_at)}${v.note ? ' · ' + esc(v.note) : ''}
          <div class="ops-meta" style="white-space:pre-wrap;">${esc(String(v.content || '').replace(/<[^>]+>/g, '').slice(0, 160))}</div></span>
          ${v.id === h.current_version_id ? '' : `<button data-agroll="${id}:${v.id}" style="flex:none;">回滚到此版</button>`}</div>`).join('');
      document.querySelectorAll('[data-agroll]').forEach(rb => rb.onclick = async () => {
        const [aid, vid] = rb.dataset.agroll.split(':');
        if (!await aConfirm('回滚到该版本？会生成一个新版本并立即生效（仅超级管理员可回滚）。')) return;
        try {
          await afetch('/admin/api/agreements/' + aid + '/rollback', { method: 'POST', body: { version_id: Number(vid) } });
          toast('已回滚'); tabAppVersions();
        } catch (e) { aAlert(e.message); }
      });
    });
    document.querySelectorAll('[data-agc]').forEach(b => b.onclick = async () => {
      const id = b.dataset.agc;
      const c = await afetch('/admin/api/agreements/' + id + '/consents?size=20');
      $('agExtra_' + id).innerHTML = '<div class="uc-sec">同意记录（共 ' + c.total + ' 条，显示最近 20）</div>' +
        ((c.list || []).length ? c.list.map(x => `<div class="ops-row"><span>${esc(x.username || '')}（${esc(x.account || '')}，ID ${x.user_id}）</span><span class="b-meta">第 ${x.version_no} 版 · ${fmtT(x.agreed_at)}</span></div>`).join('')
          : '<div class="empty-tip">暂无同意记录</div>');
    });
    const nb = $('agNew');
    if (nb) nb.onclick = async () => {
      const type = await aPrompt('协议类型标识（小写字母/数字/下划线，如 children_privacy）：', '');
      if (!type) return;
      const name = await aPrompt('协议名称（如 未成年人保护协议）：', '');
      if (!name) return;
      try {
        await afetch('/admin/api/agreements', { method: 'POST', body: { type: type.trim(), name: name.trim() } });
        toast('已新增协议类型'); tabAppVersions();
      } catch (e) { aAlert(e.message); }
    };
  }

  /* ---------- 版本动态墙维护 ---------- */
  const WALL_STATUS = { draft: '草稿', pending: '待发布', published: '已发布', withdrawn: '已撤回', archived: '已归档' };
  const WALL_CATS = { feature: '新功能', optimize: '体验优化', bugfix: 'Bug 修复', security: '安全修复' };
  async function renderWall(apkRows) {
    const body = $('avSubBody');
    body.innerHTML = '<div class="empty-tip">加载版本动态…</div>';
    let d;
    try { d = await afetch('/admin/api/changelog/versions'); }
    catch (e) { body.innerHTML = '<div class="empty-tip">加载失败：' + esc(e.message) + '</div>'; return; }
    const list = d.list || [];
    body.innerHTML = `
      <div class="b-meta" style="margin:8px 0;line-height:1.8;">用户在「我的 → 设置 → 关于小聊 → 版本动态」看到已发布内容；草稿/待发布/已撤回/已归档不外泄，内部备注不外泄。${d.can_publish ? '' : '发布/撤回/回滚仅超级管理员。'}${d.can_write ? '' : '你当前只读。'}</div>
      ${d.can_write ? '<button class="primary" id="wallNew" style="min-height:44px;margin-bottom:8px;">新建版本动态</button>' : ''}
      <div>${list.length ? list.map(v => `
        <div class="ops-row" style="align-items:flex-start;">
          <span style="min-width:0;flex:1;"><b>v${esc(v.version_name)}</b>（code ${v.version_code}）${v.title ? ' · ' + esc(v.title) : ''}
            <span style="background:${v.status === 'published' ? '#2F3440' : '#EEF1F4'};color:${v.status === 'published' ? '#fff' : '#6B7280'};border-radius:6px;padding:1px 8px;font-size:12px;">${WALL_STATUS[v.status] || v.status}</span>
            <div class="ops-meta">${v.item_count} 条内容 · ${{ major: '重大更新', minor: '功能更新', patch: '修复更新' }[v.level] || ''} · 可见 ${esc(v.visibility)}${v.publish_at ? ' · 发布 ' + fmtT(v.publish_at) : ''}${v.scheduled_at && v.scheduled_at > Date.now() ? ' · 定时 ' + fmtT(v.scheduled_at) : ''}${v.withdraw_reason ? ' · 撤回原因：' + esc(v.withdraw_reason) : ''}</div>
            ${v.summary ? '<div class="ops-meta" style="white-space:pre-wrap;">' + esc(v.summary) + '</div>' : ''}
          </span>
          <span style="display:flex;gap:6px;flex:none;flex-wrap:wrap;">
            <button data-walled="${v.id}">编辑/条目</button>
            <button data-wallprev="${v.id}">发布预览</button>
            ${d.can_publish && v.status !== 'published' ? `<button data-wallpub="${v.id}">发布</button>` : ''}
            ${d.can_publish && v.status === 'published' ? `<button data-wallwd="${v.id}">撤回</button>` : ''}
            ${d.can_publish && v.status !== 'archived' ? `<button data-wallarc="${v.id}">归档</button>` : ''}
            <button data-wallrev="${v.id}">修订/回滚</button>
          </span>
        </div>`).join('') : '<div class="empty-tip">暂无版本动态</div>'}</div>
      <div id="wallEditor"></div>`;
    const reload = () => tabAppVersions();
    const nb = $('wallNew');
    if (nb) nb.onclick = () => wallVersionForm(null, apkRows, d);
    document.querySelectorAll('[data-walled]').forEach(b => b.onclick = async () => {
      const v = await afetch('/admin/api/changelog/version/' + b.dataset.walled);
      wallVersionForm(v, apkRows, d);
    });
    document.querySelectorAll('[data-wallprev]').forEach(b => b.onclick = async () => {
      const v = await afetch('/admin/api/changelog/version/' + b.dataset.wallprev);
      openSheet(`<h3>v${esc(v.version_name)} ${esc(v.title || '')}</h3>
        <div class="ops-meta">${WALL_STATUS[v.status]} · 用户端预览（内部备注不显示）</div>
        ${v.summary ? '<div style="font-size:13.5px;line-height:1.8;margin-top:10px;">' + esc(v.summary) + '</div>' : ''}
        ${(v.items || []).filter(i => i.visible).map(i => `
          <div style="border-top:1px solid var(--line2,#eef0f2);padding:10px 0;">
            <span style="font-size:11px;background:#EEF1F4;border-radius:20px;padding:2px 8px;">${WALL_CATS[i.category] || i.category}</span>
            <b style="font-size:14px;"> ${esc(i.title)}</b>
            ${i.detail ? '<div class="ops-meta" style="white-space:pre-wrap;margin-top:4px;">' + esc(i.detail) + '</div>' : ''}
            ${i.category === 'bugfix' ? '<div class="ops-meta" style="margin-top:4px;">' +
              [['影响范围', i.impact], ['严重级别', i.severity], ['修复版本', i.fix_version], ['修复说明', i.fix_note], ['验证状态', i.verify_status], ['反馈编号', i.feedback_no]]
                .filter(x => x[1]).map(x => x[0] + '：' + esc(x[1])).join(' · ') + '</div>' : ''}
          </div>`).join('') || '<div class="empty-tip">暂无条目</div>'}
        <button class="primary" style="width:100%;min-height:44px;margin-top:12px;" onclick="opsCloseSheet()">关闭预览</button>`);
    });
    document.querySelectorAll('[data-wallpub]').forEach(b => b.onclick = async () => {
      if (!await aConfirm('发布这条版本动态？发布后用户端立即可见（设定时则到时可见）。')) return;
      await afetch('/admin/api/changelog/version/' + b.dataset.wallpub + '/publish', { method: 'POST', body: {} });
      toast('已发布'); reload();
    });
    document.querySelectorAll('[data-wallwd]').forEach(b => b.onclick = async () => {
      const reason = await aPrompt('撤回原因（必填，记入审计）：', '');
      if (!reason) return;
      await afetch('/admin/api/changelog/version/' + b.dataset.wallwd + '/withdraw', { method: 'POST', body: { reason } });
      toast('已撤回'); reload();
    });
    document.querySelectorAll('[data-wallarc]').forEach(b => b.onclick = async () => {
      if (!await aConfirm('归档这条版本动态？归档后用户端不再显示。')) return;
      await afetch('/admin/api/changelog/version/' + b.dataset.wallarc + '/archive', { method: 'POST', body: {} });
      toast('已归档'); reload();
    });
    document.querySelectorAll('[data-wallrev]').forEach(b => b.onclick = async () => {
      const r = await afetch('/admin/api/changelog/version/' + b.dataset.wallrev + '/revisions');
      const sheet = openSheet(`<h3>修订记录</h3><div class="ops-meta">每次编辑/发布/撤回自动快照，回滚需二次确认并记审计</div>
        ${(r.list || []).map(x => `<div class="ops-row"><span>${esc(x.action)} · ${esc(x.editor || '系统')} · ${fmtT(x.created_at)}${x.note ? ' · ' + esc(x.note) : ''}</span>
          <button data-wallroll="${b.dataset.wallrev}:${x.id}" style="flex:none;">回滚到此</button></div>`).join('') || '<div class="empty-tip">暂无修订</div>'}`);
      sheet.querySelectorAll('[data-wallroll]').forEach(rb => rb.onclick = async () => {
        const [vid, rid] = rb.dataset.wallroll.split(':');
        if (!await aConfirm('回滚到该快照？当前内容会先自动快照，回滚后状态回到草稿需重新发布。')) return;
        try {
          await afetch('/admin/api/changelog/version/' + vid + '/rollback', { method: 'POST', body: { revision_id: Number(rid) } });
          closeSheet(); toast('已回滚'); reload();
        } catch (e) { aAlert(e.message); }
      });
    });
  }

  function wallVersionForm(v, apkRows, perm) {
    const box = $('wallEditor');
    const isNew = !v;
    v = v || { version_name: '', version_code: 0, title: '', summary: '', level: 'minor', visibility: 'all', gray_ids: '', apk_version_id: 0, internal_note: '', scheduled_at: 0, items: [], status: 'draft' };
    const inp = 'width:100%;min-height:40px;box-sizing:border-box;';
    box.innerHTML = `
      <div class="uc-sec">${isNew ? '新建版本动态（草稿）' : '编辑 v' + esc(v.version_name) + '（' + (WALL_STATUS[v.status] || v.status) + '）'}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:10px;">
        <label style="font-size:13px;">版本号<br><input id="wvName" value="${esc(v.version_name)}" placeholder="如 1.3.2" style="${inp}"></label>
        <label style="font-size:13px;">version_code<br><input id="wvCode" type="number" min="0" value="${v.version_code || 0}" style="${inp}"></label>
        <label style="font-size:13px;">标题<br><input id="wvTitle" value="${esc(v.title || '')}" style="${inp}"></label>
        <label style="font-size:13px;">更新等级<br><select id="wvLevel" style="${inp}">
          ${[['major', '重大更新'], ['minor', '功能更新'], ['patch', '修复更新']].map(([k, t]) => `<option value="${k}" ${v.level === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label style="font-size:13px;">可见范围（灰度）<br><select id="wvVis" style="${inp}">
          ${[['all', '全部用户'], ['vip', 'VIP'], ['svip', 'SVIP'], ['admin', '管理员'], ['ids', '指定用户 ID']].map(([k, t]) => `<option value="${k}" ${v.visibility === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label style="font-size:13px;">指定 ID 列表（逗号分隔）<br><input id="wvIds" value="${esc(v.gray_ids || '')}" style="${inp}"></label>
        <label style="font-size:13px;">关联 APK 版本<br><select id="wvApk" style="${inp}"><option value="0">不关联</option>
          ${(apkRows || []).map(r => `<option value="${r.id}" ${v.apk_version_id === r.id ? 'selected' : ''}>${r.app === 'admin' ? '后台端' : '用户端'} v${esc(r.version_name)}（code ${r.version_code}）</option>`).join('')}</select></label>
        <label style="font-size:13px;">定时发布时间（留空=发布即生效）<br><input id="wvSched" placeholder="2026-12-11 09:00" value="${v.scheduled_at ? new Date(v.scheduled_at).toLocaleString('sv-SE').slice(0, 16) : ''}" style="${inp}"></label>
      </div>
      <div style="font-size:13px;margin:10px 0 5px;">摘要</div>
      <textarea id="wvSummary" rows="3" style="width:100%;box-sizing:border-box;">${esc(v.summary || '')}</textarea>
      <div style="font-size:13px;margin:10px 0 5px;">内部备注（不外泄，用户看不到）</div>
      <textarea id="wvNote" rows="2" style="width:100%;box-sizing:border-box;">${esc(v.internal_note || '')}</textarea>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
        ${perm.can_write ? `<button class="primary" id="wvSave" style="min-height:44px;">${isNew ? '保存草稿' : '保存修改'}</button>` : ''}
        ${!isNew && perm.can_write && v.status === 'draft' ? '<button id="wvPending" style="min-height:44px;">提交待发布</button>' : ''}
        <button id="wvCancel" style="min-height:44px;">收起</button>
      </div>
      ${isNew ? '<div class="b-meta" style="margin-top:8px;">保存草稿后可继续添加条目（新功能/优化/Bug/安全）。</div>' : `
      <div class="uc-sec">条目（${(v.items || []).length}）</div>
      <div>${(v.items || []).map(i => `
        <div class="ops-row" style="align-items:flex-start;">
          <span style="min-width:0;flex:1;"><span style="font-size:11px;background:#EEF1F4;border-radius:20px;padding:2px 8px;">${WALL_CATS[i.category] || i.category}</span>
          <b> ${esc(i.title)}</b>${i.visible ? '' : ' <span class="b-meta">（已隐藏）</span>'}
          ${i.detail ? '<div class="ops-meta" style="white-space:pre-wrap;">' + esc(i.detail) + '</div>' : ''}</span>
          ${perm.can_write ? `<span style="display:flex;gap:6px;flex:none;"><button data-wied="${i.id}">编辑</button><button class="danger" data-widel="${i.id}">删除</button></span>` : ''}
        </div>`).join('') || '<div class="empty-tip">暂无条目</div>'}</div>
      ${perm.can_write ? '<button id="wiNew" style="min-height:42px;margin-top:8px;">新增条目</button>' : ''}
      <div id="wiForm"></div>`}`;
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('wvCancel').onclick = () => { box.innerHTML = ''; };
    const collect = () => ({
      version_name: $('wvName').value.trim(),
      version_code: Number($('wvCode').value) || 0,
      title: $('wvTitle').value.trim(),
      summary: $('wvSummary').value,
      level: $('wvLevel').value,
      visibility: $('wvVis').value,
      gray_ids: $('wvIds').value.trim(),
      apk_version_id: Number($('wvApk').value) || 0,
      internal_note: $('wvNote').value,
      scheduled_at: $('wvSched').value.trim() ? new Date($('wvSched').value.trim().replace(' ', 'T')).getTime() : 0,
    });
    const saveBtn = $('wvSave');
    if (saveBtn) saveBtn.onclick = async () => {
      const f = collect();
      if (!f.version_name) return aAlert('版本号必填');
      try {
        const saved = isNew
          ? await afetch('/admin/api/changelog/version', { method: 'POST', body: f })
          : await afetch('/admin/api/changelog/version/' + v.id, { method: 'PUT', body: f });
        toast(isNew ? '草稿已保存，可添加条目' : '已保存');
        if (isNew) { const fresh = await afetch('/admin/api/changelog/version/' + saved.id); wallVersionForm(fresh, apkRows, perm); }
        else tabAppVersions();
      } catch (e) { aAlert(e.message); }
    };
    const pendBtn = $('wvPending');
    if (pendBtn) pendBtn.onclick = async () => {
      await afetch('/admin/api/changelog/version/' + v.id + '/pending', { method: 'POST', body: {} });
      toast('已提交待发布'); tabAppVersions();
    };
    document.querySelectorAll('[data-widel]').forEach(b => b.onclick = async () => {
      if (!await aConfirm('删除这条内容？')) return;
      await afetch('/admin/api/changelog/item/' + b.dataset.widel, { method: 'DELETE' });
      const fresh = await afetch('/admin/api/changelog/version/' + v.id);
      wallVersionForm(fresh, apkRows, perm);
    });
    document.querySelectorAll('[data-wied]').forEach(b => b.onclick = () => {
      wallItemForm(v, (v.items || []).find(i => i.id === Number(b.dataset.wied)), apkRows, perm);
    });
    const wiNew = $('wiNew');
    if (wiNew) wiNew.onclick = () => wallItemForm(v, null, apkRows, perm);
  }

  function wallItemForm(v, item, apkRows, perm) {
    const box = $('wiForm');
    const isNew = !item;
    item = item || { category: 'feature', title: '', detail: '', impact: '', severity: '', fix_version: '', fix_note: '', verify_status: '', feedback_no: '', repro: '', root_cause: '', solution: '', risk: '', sort: 0, visible: 1 };
    const inp = 'width:100%;min-height:40px;box-sizing:border-box;';
    box.innerHTML = `
      <div class="uc-sec">${isNew ? '新增条目' : '编辑条目'}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:10px;">
        <label style="font-size:13px;">分类<br><select id="wiCat" style="${inp}">
          ${Object.entries(WALL_CATS).map(([k, t]) => `<option value="${k}" ${item.category === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label style="font-size:13px;">标题<br><input id="wiTitle" value="${esc(item.title)}" style="${inp}"></label>
        <label style="font-size:13px;">排序（小在前）<br><input id="wiSort" type="number" value="${item.sort || 0}" style="${inp}"></label>
      </div>
      <div style="font-size:13px;margin:10px 0 5px;">详情 / Bug 现象</div>
      <textarea id="wiDetail" rows="3" style="width:100%;box-sizing:border-box;">${esc(item.detail || '')}</textarea>
      <div id="wiBug" style="display:${item.category === 'bugfix' ? 'block' : 'none'};">
        <div class="uc-sec">Bug 专属字段</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:10px;">
          <label style="font-size:13px;">影响范围<br><input id="wiImpact" value="${esc(item.impact || '')}" style="${inp}"></label>
          <label style="font-size:13px;">严重级别<br><select id="wiSeverity" style="${inp}">
            ${['', '低', '中', '高', '紧急'].map(x => `<option value="${x}" ${item.severity === x ? 'selected' : ''}>${x || '未填'}</option>`).join('')}</select></label>
          <label style="font-size:13px;">修复版本<br><input id="wiFixVer" value="${esc(item.fix_version || '')}" style="${inp}"></label>
          <label style="font-size:13px;">验证状态<br><select id="wiVerify" style="${inp}">
            ${['', '已验证', '待验证', '观察中'].map(x => `<option value="${x}" ${item.verify_status === x ? 'selected' : ''}>${x || '未填'}</option>`).join('')}</select></label>
          <label style="font-size:13px;">反馈/工单编号<br><input id="wiFeedback" value="${esc(item.feedback_no || '')}" style="${inp}"></label>
          <label style="font-size:13px;">风险<br><input id="wiRisk" value="${esc(item.risk || '')}" style="${inp}"></label>
        </div>
        <div style="font-size:13px;margin:10px 0 5px;">复现步骤</div>
        <textarea id="wiRepro" rows="2" style="width:100%;box-sizing:border-box;">${esc(item.repro || '')}</textarea>
        <div style="font-size:13px;margin:10px 0 5px;">根因</div>
        <textarea id="wiRoot" rows="2" style="width:100%;box-sizing:border-box;">${esc(item.root_cause || '')}</textarea>
        <div style="font-size:13px;margin:10px 0 5px;">解决方案 / 修复说明</div>
        <textarea id="wiSolution" rows="2" style="width:100%;box-sizing:border-box;">${esc(item.solution || item.fix_note || '')}</textarea>
      </div>
      <label style="display:flex;gap:7px;align-items:center;margin-top:10px;font-size:13.5px;"><input type="checkbox" class="sw" id="wiVisible" ${item.visible ? 'checked' : ''}>用户可见</label>
      <div style="display:flex;gap:8px;margin-top:10px;">
        <button class="primary" id="wiSave" style="min-height:44px;">保存条目</button>
        <button id="wiCancel" style="min-height:44px;">取消</button>
      </div>`;
    $('wiCat').onchange = () => { $('wiBug').style.display = $('wiCat').value === 'bugfix' ? 'block' : 'none'; };
    $('wiCancel').onclick = () => { box.innerHTML = ''; };
    $('wiSave').onclick = async () => {
      const f = {
        category: $('wiCat').value, title: $('wiTitle').value.trim(), detail: $('wiDetail').value,
        sort: Number($('wiSort').value) || 0, visible: $('wiVisible').checked ? 1 : 0,
        impact: $('wiImpact').value, severity: $('wiSeverity').value, fix_version: $('wiFixVer').value,
        verify_status: $('wiVerify').value, feedback_no: $('wiFeedback').value, risk: $('wiRisk').value,
        repro: $('wiRepro').value, root_cause: $('wiRoot').value,
        solution: $('wiSolution').value, fix_note: $('wiSolution').value,
      };
      if (!f.title) return aAlert('条目标题必填');
      try {
        if (isNew) await afetch('/admin/api/changelog/version/' + v.id + '/item', { method: 'POST', body: f });
        else await afetch('/admin/api/changelog/item/' + item.id, { method: 'PUT', body: f });
        toast('条目已保存');
        const fresh = await afetch('/admin/api/changelog/version/' + v.id);
        wallVersionForm(fresh, apkRows, perm);
      } catch (e) { aAlert(e.message); }
    };
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- 异常红点轮询 ---------- */
  async function refreshExcBadge() {
    try {
      if (!atoken || document.hidden) return;
      const d = await afetch('/admin/api/ops/exceptions/count');
      const badge = document.getElementById('excBadge');
      if (badge) { badge.textContent = d.open; badge.style.display = d.open ? '' : 'none'; }
    } catch {}
  }
  window.refreshExcBadge = refreshExcBadge;
  setTimeout(refreshExcBadge, 3000);
  setInterval(refreshExcBadge, 60000);
})();
