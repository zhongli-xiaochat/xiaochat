/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 后台「备份与存储」（v1.9.0 新增，后台第 91 页）：用户云备份总览 + 策略配置，
   页内下半区「全站数据备份」（一键加密全站包/列表/定时/异地 WebDAV·S3/强确认恢复，
   接口 /api/admin/site-backup/*，下载/恢复/异地配置仅站长，手机版卡片全宽适配）。
   接口（后端子代理实现，任务契约）：GET /api/admin/backup/overview、
   GET/POST /api/admin/backup/config。若服务端按后台既有约定挂在
   /admin/api/backup/* 下，本页会自动回退重试该路径（首选路径失败才试，
   不会重复提交成功请求）。字段读取做多别名容错，保存时同时带规范名与
   常见别名，后端取其认识的即可。
   权限：system 模块（TAB_PERM 登记），站长恒放行沿用现有机制
   （applyPermVisibility 站长全显 + 本页 switchTab 拦截照 mascot.js 先例）。
   隐私红线：页面只展示聚合统计与策略，明确标注后台不可查看用户备份明文。
   注册方式照 mascot.js：拦截 switchTab 自注册；手机宫格由 mobile.js
   从侧栏自动生成（侧栏按钮在 index.html 系统组）。
   XSS 规范：动态内容一律 esc() 转义，事件一律 addEventListener 绑定。 */
(function () {
  'use strict';
  const TAB = 'backupadm';
  const PATHS = ['/api/admin/backup', '/admin/api/backup'];
  let base = PATHS[0]; // 首个成功的接口根，后续请求沿用
  let overview = null;
  let config = null;
  /* 全站数据备份（v1.9.0，本页下半区）：列表/定时/异地，接口 /api/admin/site-backup/* */
  let sb = null;        // {backups, restorePending, confirmText}
  let sbSchedule = null;
  let sbRemote = null;
  let sbErr = '';

  const style = document.createElement('style');
  style.textContent = `
    .bk-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin:14px 0}
    .bk-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px 18px}
    .bk-field{display:flex;flex-direction:column;gap:6px;min-width:0}
    .bk-field label{font-size:13px;font-weight:600}
    .bk-field .hint{font-size:12px;color:var(--sub);line-height:1.5}
    .bk-field input,.bk-field select{width:100%;height:38px;padding:0 10px;box-sizing:border-box}
    .bk-err{border:1px solid rgba(255,59,48,.35);border-radius:10px;padding:14px 16px;color:var(--red);background:var(--card)}
    .bk-alert{border:1px solid rgba(255,149,0,.45);border-radius:10px;padding:12px 16px;background:var(--card);margin-bottom:10px;line-height:1.6}
    .sb-card{border:1px solid var(--border,#e5e5ea);border-radius:12px;padding:14px 16px;margin-bottom:10px;background:var(--card)}
    .sb-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    .sb-meta{color:var(--sub);font-size:12.5px;line-height:1.7;word-break:break-all}
    .sb-badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;border:1px solid var(--border,#e5e5ea)}
    .sb-ok{color:#1a9e54}.sb-bad{color:var(--red)}
    .sb-modal-mask{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}
    .sb-modal{background:var(--card);color:inherit;border-radius:14px;padding:20px;width:100%;max-width:440px;box-sizing:border-box;max-height:90vh;overflow:auto}
    .sb-modal input{width:100%;height:42px;padding:0 10px;box-sizing:border-box;margin:6px 0 12px}
    @media (max-width:767px){
      .bk-grid{grid-template-columns:1fr 1fr}
      .bk-form{grid-template-columns:1fr}
      .bk-field input,.bk-field select{height:44px;font-size:16px}
      .sb-row button{flex:1 1 30%;height:44px}
      .sb-modal input{height:46px;font-size:16px}
    }
  `;
  document.head.appendChild(style);

  /* ---------- 接口（双路径容错） ---------- */
  async function api(suffix, opts) {
    let lastErr = null;
    const order = [base].concat(PATHS.filter(p => p !== base));
    for (const root of order) {
      try {
        const d = await afetch(root + suffix, opts || {});
        base = root;
        return d;
      } catch (e) {
        lastErr = e;
        /* 登录过期等明确错误不换路径重试，避免掩盖真实问题 */
        if (e && /登录已过期|权限|无权|未授权/.test(e.message || '')) throw e;
      }
    }
    throw lastErr || new Error('请求失败');
  }

  /* ---------- 字段别名容错 ---------- */
  function pick(obj, names, dflt) {
    if (!obj || typeof obj !== 'object') return dflt;
    for (const n of names) {
      if (obj[n] !== undefined && obj[n] !== null && obj[n] !== '') return obj[n];
    }
    return dflt;
  }
  function num(obj, names, dflt) {
    const v = Number(pick(obj, names, dflt));
    return isFinite(v) ? v : dflt;
  }
  function bool(obj, names, dflt) {
    const v = pick(obj, names, dflt);
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    if (typeof v === 'string') return ['1', 'true', 'on', 'yes'].includes(v.toLowerCase());
    return !!dflt;
  }

  function normalizeConfig(c) {
    c = (c && (c.config || c.data)) || c || {};
    return {
      retentionCount: num(c, ['retentionCount', 'retainCount', 'keepCount', 'retention', 'maxBackupsPerUser'], 5),
      perUserQuotaMb: c.perUserCapacityBytes ? Math.round(c.perUserCapacityBytes / 1048576) : num(c, ['perUserQuotaMb', 'perUserQuotaMB'], 500),
      maxPackageMb: c.maxPackageBytes ? Math.round(c.maxPackageBytes / 1048576) : num(c, ['maxPackageMb', 'maxPackageMB'], 100),
      autoBackupEnabled: bool(c, ['autoBackupEnabled', 'autoBackup', 'auto_backup'], true),
      verifyLevel: String(pick(c, ['verifyLevel', 'secondFactorLevel', 'verifyStrength', 'secondVerifyLevel'], 'standard')),
      cacheLimitMb: c.cacheLimitBytes ? Math.round(c.cacheLimitBytes / 1048576) : num(c, ['cacheLimitMb'], 500),
      cacheCleanThresholdMb: c.cacheAutoCleanThresholdBytes ? Math.round(c.cacheAutoCleanThresholdBytes / 1048576) : num(c, ['cacheCleanThresholdMb'], 400),
      allowExport: bool(c, ['allowExport'], true),
      forceEncryption: bool(c, ['forceEncryption'], true),
      maxExportMb: num(c, ['maxExportMb'], 100),
    };
  }

  function overviewModel(o) {
    o = (o && (o.overview || o.data)) || o || {};
    const totalBytes = num(o, ['totalBytes', 'totalSizeBytes', 'usedBytes', 'storageBytes'], NaN);
    const totalMb = num(o, ['totalMb', 'totalMB', 'totalSizeMb'], NaN);
    const anomalies = pick(o, ['anomalies', 'alerts', 'warnings', 'issues'], []);
    return {
      totalText: isFinite(totalBytes) ? fmtBytes(totalBytes)
        : isFinite(totalMb) ? (totalMb >= 1024 ? (totalMb / 1024).toFixed(2) + ' GB' : totalMb.toFixed(1) + ' MB')
        : '—',
      userCount: num(o, ['userCount', 'users', 'backupUsers', 'totalUsers'], NaN),
      backupCount: num(o, ['backupCount', 'count', 'totalBackups', 'backups', 'packageCount'], NaN),
      lastBackupAt: pick(o, ['lastBackupAt', 'latestAt', 'lastAt'], null),
      failedCount: num(o, ['failedCount', 'failCount', 'errorCount', 'failures7d'], NaN),
      failures7d: num(o, ['failures7d'], NaN),
      transfers7d: num(o, ['transfers7d'], NaN),
      exportEvents7d: num(o, ['exportEvents7d'], NaN),
      anomalies: Array.isArray(anomalies) ? anomalies : [],
      raw: o,
    };
  }

  const VERIFY_OPTS = [
    { v: 'off', t: '关闭（不做二次验证）' },
    { v: 'password', t: '标准（登录密码确认，指纹仅本机门）' },
    { v: 'always', t: '严格（每次必须输登录密码）' },
  ];

  /* ---------- 全站数据备份区块 ---------- */
  const sbApi = (suffix, opts) => afetch('/api/admin/site-backup' + suffix, opts || {});
  async function loadSite() {
    try {
      const [list, schedule, remote] = await Promise.all([
        sbApi('/list'), sbApi('/schedule'), sbApi('/remote'),
      ]);
      sb = list; sbSchedule = schedule.schedule || schedule; sbRemote = remote.remote || remote; sbErr = '';
    } catch (e) { sb = null; sbErr = e.message || '加载失败'; }
  }
  function siteSection() {
    const owner = window.isOwnerAdmin && window.isOwnerAdmin();
    const head = `<h3 style="margin:28px 0 6px;">全站数据备份</h3>
      <div style="color:var(--sub);font-size:12.5px;line-height:1.7;margin-bottom:12px;">
        把整个网站打包成一份<b>加密备份包</b>：数据库（含全部配置）+ 上传文件清单，
        可选连上传文件本体一起打。包用服务器密钥加密，下载下来也打不开明文；
        恢复前会自动先给当前数据做一份快照。下载、恢复、异地存储配置仅站长可操作。
      </div>`;
    if (!sb) return head + '<div class="bk-err">全站备份加载失败：' + esc(sbErr || '未知错误') + '</div>';
    const sch = sbSchedule || {};
    const rem = sbRemote || {};
    const verifyBadge = b => b.verify === 'ok' ? '<span class="sb-badge sb-ok">校验通过</span>'
      : b.verify === 'bad' ? '<span class="sb-badge sb-bad">校验失败（文件已损坏/被改动）</span>'
      : '<span class="sb-badge">未校验</span>';
    const remoteBadge = b => {
      const r = b.remote || {};
      if (r.status === 'ok') return '<span class="sb-badge sb-ok">已上传异地</span>';
      if (r.status === 'failed') return '<span class="sb-badge sb-bad">异地上传失败</span>';
      if (r.status === 'uploading') return '<span class="sb-badge">异地上传中…</span>';
      return '';
    };
    const listHtml = (sb.backups || []).length ? sb.backups.map(b => `
      <div class="sb-card">
        <div class="sb-row" style="justify-content:space-between;">
          <b>${esc(fmtT(b.createdAt))}</b>
          <span>${verifyBadge(b)} ${remoteBadge(b)}</span>
        </div>
        <div class="sb-meta">
          ${esc(b.typeLabel || b.type)} · ${esc(fmtBytes(b.size))} · ${b.includeUploads ? '含上传文件本体' : '只含上传文件清单'}（${esc(b.uploadsCount || 0)} 个文件 / ${esc(fmtBytes(b.uploadsBytes || 0))}）<br>
          编号 ${esc(b.id)}${b.remote && b.remote.status === 'failed' && b.remote.error ? '<br><span class="sb-bad">异地失败原因：' + esc(b.remote.error) + '</span>' : ''}
        </div>
        <div class="sb-row" style="margin-top:10px;">
          <button class="ghost" data-sb-dl="${esc(b.id)}" ${owner ? '' : 'disabled title="仅站长可下载"'}>下载</button>
          <button class="ghost" data-sb-restore="${esc(b.id)}" ${owner ? '' : 'disabled title="仅站长可恢复"'}>恢复到这份</button>
          <button class="ghost" data-sb-del="${esc(b.id)}">删除</button>
        </div>
      </div>`).join('')
      : '<div class="empty-tip">还没有全站备份，点下面「立即全站备份」做第一份。</div>';
    return head + `
      ${sb.restorePending ? '<div class="bk-alert"><b>数据恢复已完成，等待重启生效。</b>重启前全站写操作已被拦截，请尽快重启服务。</div>' : ''}
      <div class="card" style="margin-bottom:16px;">
        <label class="perm-row"><span>连上传文件本体一起备份<span style="color:var(--sub);font-size:12px;">（图片/视频/文件全打包，包会变大；关掉则只记清单，恢复时不动现有文件）</span></span><input type="checkbox" class="sw" id="sbIncludeUploads"></label>
        <div class="sb-row" style="margin-top:14px;">
          <button class="primary" id="sbCreate">立即全站备份</button>
          <button class="ghost" id="sbReload">刷新列表</button>
        </div>
        <div id="sbMsg" style="color:var(--sub);font-size:12.5px;margin-top:10px;"></div>
      </div>
      ${listHtml}
      <h3 style="margin:22px 0 10px;">定时自动备份</h3>
      <div class="card" style="margin-bottom:16px;">
        <label class="perm-row"><span>开启定时全站备份<span style="color:var(--sub);font-size:12px;">（与旧的每日数据库备份互不影响；手动备份和恢复前快照不会被自动删除）</span></span><input type="checkbox" class="sw" id="sbSchEnabled" ${sch.enabled ? 'checked' : ''}></label>
        <div class="bk-form" style="margin-top:14px;">
          <div class="bk-field"><label for="sbSchInterval">每隔多少小时备份一次</label>
            <input id="sbSchInterval" type="number" min="1" max="720" step="1" inputmode="numeric" value="${esc(sch.intervalHours || 24)}">
            <span class="hint">1–720 小时，常用 24（每天一份）。</span></div>
          <div class="bk-field"><label for="sbSchKeep">自动备份保留份数</label>
            <input id="sbSchKeep" type="number" min="1" max="100" step="1" inputmode="numeric" value="${esc(sch.keepCount || 7)}">
            <span class="hint">超过份数自动删最旧的自动备份。</span></div>
        </div>
        <label class="perm-row" style="margin-top:14px;"><span>自动备份含上传文件本体</span><input type="checkbox" class="sw" id="sbSchUploads" ${sch.includeUploads ? 'checked' : ''}></label>
        <div class="sb-meta" style="margin-top:10px;">上次自动备份：${sch.lastAutoAt ? esc(fmtT(sch.lastAutoAt)) : '还没有'}</div>
        <div class="sb-row" style="margin-top:12px;"><button class="primary" id="sbSchSave">保存定时设置</button></div>
      </div>
      <h3 style="margin:22px 0 10px;">异地 / 云端存储</h3>
      <div class="card" style="margin-bottom:16px;">
        <div class="sb-meta" style="margin-bottom:12px;">配好后，每份新备份做完会自动上传一份到异地（本机坏了还有救）。密钥只存服务器、加密保存，本页不回显。${owner ? '' : '<b>保存与测试仅站长可操作。</b>'}</div>
        <div class="bk-form">
          <div class="bk-field"><label for="sbRemType">存储类型</label>
            <select id="sbRemType">
              <option value="off"${rem.type === 'off' ? ' selected' : ''}>不开启</option>
              <option value="webdav"${rem.type === 'webdav' ? ' selected' : ''}>WebDAV（网盘/NAS）</option>
              <option value="s3"${rem.type === 's3' ? ' selected' : ''}>S3 对象存储</option>
            </select></div>
          <div class="bk-field"><label for="sbRemUrl">服务器地址</label>
            <input id="sbRemUrl" type="url" placeholder="https://…" value="${esc(rem.url || '')}">
            <span class="hint">WebDAV 填目录地址；S3 填接入点（留空用 AWS 官方）。</span></div>
          <div class="bk-field"><label for="sbRemBucket">S3 Bucket（桶名）</label>
            <input id="sbRemBucket" type="text" value="${esc(rem.bucket || '')}">
            <span class="hint">WebDAV 不用填。</span></div>
          <div class="bk-field"><label for="sbRemRegion">S3 区域 Region</label>
            <input id="sbRemRegion" type="text" value="${esc(rem.region || 'us-east-1')}">
            <span class="hint">如 ap-east-1、cn-north-1，按服务商填写。</span></div>
          <div class="bk-field"><label for="sbRemUser">账号 / AccessKeyId</label>
            <input id="sbRemUser" type="text" autocomplete="off" value="${esc(rem.username || '')}"></div>
          <div class="bk-field"><label for="sbRemSecret">密码 / SecretAccessKey</label>
            <input id="sbRemSecret" type="password" autocomplete="new-password" placeholder="${rem.hasSecret ? '已保存（' + esc(rem.secretMask || '') + '），留空不改' : '未保存'}">
            <span class="hint">保存后不再回显。</span></div>
        </div>
        <div class="sb-row" style="margin-top:14px;">
          <button class="primary" id="sbRemSave" ${owner ? '' : 'disabled'}>保存异地设置</button>
          <button class="ghost" id="sbRemTest" ${owner ? '' : 'disabled'}>测试连接</button>
        </div>
        <div id="sbRemMsg" style="color:var(--sub);font-size:12.5px;margin-top:10px;line-height:1.7;"></div>
      </div>`;
  }
  function restoreModal(id) {
    const confirmText = (sb && sb.confirmText) || '恢复全站数据';
    const mask = document.createElement('div');
    mask.className = 'sb-modal-mask';
    mask.innerHTML = `<div class="sb-modal" role="dialog" aria-modal="true">
      <h3 style="margin:0 0 8px;">恢复全站数据</h3>
      <div class="sb-meta">将用备份 <b>${esc(id)}</b> 覆盖当前全站数据。恢复前会自动给当前数据做一份快照，旧数据库也会保留副本；恢复完成后需要<b>重启服务</b>生效，重启前全站不能写入。</div>
      <div class="sb-meta" style="color:var(--red);font-weight:600;">⚠️ 这是覆盖全站数据的危险操作。输入管理员密码后，点红色按钮确认恢复。</div>
      <label style="font-size:13px;font-weight:600;">管理员密码</label>
      <input id="sbConfirmPw" type="password" autocomplete="current-password" placeholder="当前站长账号密码">
      <div class="sb-row">
        <button class="ghost" id="sbRestoreCancel">取消</button>
        <button class="primary" id="sbRestoreGo" style="background:var(--red,#ff3b30);border-color:var(--red,#ff3b30);color:#fff;">确认恢复全站数据</button>
      </div>
      <div id="sbRestoreMsg" style="color:var(--red);font-size:12.5px;margin-top:10px;"></div>
    </div>`;
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.querySelector('#sbRestoreCancel').addEventListener('click', close);
    mask.addEventListener('click', e => { if (e.target === mask) close(); });
    mask.querySelector('#sbRestoreGo').addEventListener('click', async () => {
      const btn = mask.querySelector('#sbRestoreGo');
      btn.disabled = true;
      try {
        const r = await sbApi('/' + encodeURIComponent(id) + '/restore', {
          method: 'POST',
          body: { confirmText, password: mask.querySelector('#sbConfirmPw').value },
        });
        close();
        await loadSite(); paint();
        aAlert(r.message || '恢复完成，请重启服务生效。', '恢复完成');
      } catch (e) {
        btn.disabled = false;
        mask.querySelector('#sbRestoreMsg').textContent = e.message || '恢复失败';
      }
    });
  }
  function bindSite() {
    if (!sb) return;
    const msg = t => { const m = $('sbMsg'); if (m) m.textContent = t; };
    const create = $('sbCreate');
    if (create) create.addEventListener('click', async () => {
      create.disabled = true; msg('正在打包全站数据，文件多时需要一会儿，请勿重复点击…');
      try {
        const r = await sbApi('/create', { method: 'POST', body: { includeUploads: !!$('sbIncludeUploads').checked } });
        await loadSite(); paint();
        toast('全站备份完成（' + fmtBytes(r.backup.size) + '）');
      } catch (e) { create.disabled = false; msg(''); aAlert(e.message || '备份失败'); }
    });
    const reload = $('sbReload');
    if (reload) reload.addEventListener('click', async () => { await loadSite(); paint(); });
    document.querySelectorAll('[data-sb-dl]').forEach(b => b.addEventListener('click', async () => {
      const id = b.dataset.sbDl;
      b.disabled = true;
      try {
        const r = await fetch('/api/admin/site-backup/' + encodeURIComponent(id) + '/download', {
          headers: { Authorization: 'Bearer ' + (localStorage.getItem('xc_admin_token') || '') },
        });
        if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.msg || ('下载失败（' + r.status + '）')); }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(await r.blob()); a.download = id + '.xcsb'; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      } catch (e) { aAlert(e.message || '下载失败'); }
      b.disabled = false;
    }));
    document.querySelectorAll('[data-sb-restore]').forEach(b =>
      b.addEventListener('click', () => restoreModal(b.dataset.sbRestore)));
    document.querySelectorAll('[data-sb-del]').forEach(b => b.addEventListener('click', async () => {
      if (!await aConfirm('删除这份全站备份？删了就恢复不了。', { danger: true })) return;
      try {
        await sbApi('/' + encodeURIComponent(b.dataset.sbDel), { method: 'DELETE' });
        await loadSite(); paint(); toast('已删除');
      } catch (e) { aAlert(e.message || '删除失败'); }
    }));
    const schSave = $('sbSchSave');
    if (schSave) schSave.addEventListener('click', async () => {
      try {
        const r = await sbApi('/schedule', { method: 'POST', body: {
          enabled: !!$('sbSchEnabled').checked,
          intervalHours: Number($('sbSchInterval').value),
          keepCount: Number($('sbSchKeep').value),
          includeUploads: !!$('sbSchUploads').checked,
        } });
        sbSchedule = r.schedule || r; paint(); toast('定时备份设置已保存');
      } catch (e) { aAlert(e.message || '保存失败'); }
    });
    const remBody = () => ({
      type: $('sbRemType').value, url: $('sbRemUrl').value.trim(),
      bucket: $('sbRemBucket').value.trim(), region: $('sbRemRegion').value.trim(),
      username: $('sbRemUser').value.trim(), secret: $('sbRemSecret').value,
    });
    const remSave = $('sbRemSave');
    if (remSave) remSave.addEventListener('click', async () => {
      try {
        const r = await sbApi('/remote', { method: 'POST', body: remBody() });
        sbRemote = r.remote || r; paint(); toast('异地存储设置已保存');
      } catch (e) { aAlert(e.message || '保存失败'); }
    });
    const remTest = $('sbRemTest');
    if (remTest) remTest.addEventListener('click', async () => {
      const m = $('sbRemMsg'); if (m) m.textContent = '正在测试连接（会写一个小测试文件再删掉）…';
      remTest.disabled = true;
      try {
        const r = await sbApi('/remote/test', { method: 'POST', body: remBody() });
        const steps = (r.steps || []).map(s => (s.ok ? '✓ ' : '✗ ') + s.step + '（HTTP ' + s.status + '）').join('；');
        if (m) m.textContent = (r.ok ? '✅ ' : '❌ ') + (r.message || '') + (steps ? ' ' + steps : '');
      } catch (e) { if (m) m.textContent = '❌ ' + (e.message || '测试失败'); }
      remTest.disabled = false;
    });
  }

  function paint() {
    const box = $('tabContent');
    if (!box) return;
    const ov = overview ? overviewModel(overview) : null;
    const cfg = config;
    const verifyOpts = VERIFY_OPTS.slice();
    if (cfg && !verifyOpts.some(o => o.v === cfg.verifyLevel)) {
      verifyOpts.push({ v: cfg.verifyLevel, t: cfg.verifyLevel + '（服务端当前值）' });
    }
    const anomalyHtml = (() => {
      const items = [];
      if (ov) {
        ov.anomalies.forEach(a => {
          const text = typeof a === 'string' ? a : (a && (a.message || a.msg || a.title || a.type)) || '';
          if (text) items.push(String(text));
        });
        if (isFinite(ov.failedCount) && ov.failedCount > 0) {
          items.push('近期有 ' + ov.failedCount + ' 次备份失败，请结合异常中心排查。');
        }
      }
      if (!items.length) return '<div class="empty-tip">暂无异常提示</div>';
      return items.map(t => '<div class="bk-alert">' + esc(t) + '</div>').join('');
    })();

    box.innerHTML = `
      <h2 style="margin-bottom:6px;">备份与存储</h2>
      <div style="color:var(--sub);font-size:12.5px;line-height:1.7;margin-bottom:6px;">
        用户云备份的聚合总览与策略配置。备份内容在用户设备端加密后上传，
        <b>后台不可查看用户备份明文</b>，本页也不提供任何下载、解密或查看单个用户备份内容的入口；
        管理员只能看总量统计、调整保留与容量策略。
      </div>
      ${ov ? `
      <div class="bk-grid">
        <div class="metric"><div class="m-lbl"><span>备份总占用</span></div><div class="m-num">${esc(ov.totalText)}</div><div class="m-sub">全部用户云备份合计</div></div>
        <div class="metric"><div class="m-lbl"><span>备份用户数</span></div><div class="m-num">${isFinite(ov.userCount) ? esc(ov.userCount) : '—'}</div><div class="m-sub">至少有一份云备份的用户</div></div>
        <div class="metric"><div class="m-lbl"><span>备份份数</span></div><div class="m-num">${isFinite(ov.backupCount) ? esc(ov.backupCount) : '—'}</div><div class="m-sub">服务器上现存备份包总数</div></div>
        <div class="metric"><div class="m-lbl"><span>最近一次备份</span></div><div class="m-num" style="font-size:17px;">${ov.lastBackupAt ? esc(fmtT(ov.lastBackupAt)) : '—'}</div><div class="m-sub">全站最新备份时间</div></div>
        <div class="metric"><div class="m-lbl"><span>近 7 天备份失败</span></div><div class="m-num">${isFinite(ov.failures7d) ? esc(ov.failures7d) : '—'}</div><div class="m-sub">failures7d</div></div>
        <div class="metric"><div class="m-lbl"><span>近 7 天设备传输</span></div><div class="m-num">${isFinite(ov.transfers7d) ? esc(ov.transfers7d) : '—'}</div><div class="m-sub">transfers7d（完成数）</div></div>
        <div class="metric"><div class="m-lbl"><span>近 7 天导出/导入</span></div><div class="m-num">${isFinite(ov.exportEvents7d) ? esc(ov.exportEvents7d) : '—'}</div><div class="m-sub">exportEvents7d（审计事件）</div></div>
      </div>` : '<div class="bk-err" style="margin:14px 0;">备份总览加载失败，策略表单仍可查看与保存。</div>'}

      <h3 style="margin:22px 0 10px;">异常提示</h3>
      <div id="bkAnomalies">${anomalyHtml}</div>

      <h3 style="margin:22px 0 10px;">备份策略</h3>
      ${cfg ? `
      <div class="card" style="margin-bottom:16px;">
        <div class="bk-form">
          <div class="bk-field">
            <label for="bkRetention">每用户保留份数</label>
            <input id="bkRetention" type="number" min="1" max="100" step="1" inputmode="numeric" value="${esc(cfg.retentionCount)}">
            <span class="hint">手动备份满额时拒绝新备份、不会自动删旧份；自动备份满额时自动淘汰最旧的自动份（手动/快照永不淘汰）。</span>
          </div>
          <div class="bk-field">
            <label for="bkQuota">单用户容量上限（MB）</label>
            <input id="bkQuota" type="number" min="1" step="1" inputmode="numeric" value="${esc(cfg.perUserQuotaMb)}">
            <span class="hint">单用户全部备份包合计上限，超限拒绝新备份。</span>
          </div>
          <div class="bk-field">
            <label for="bkPkg">单包上限（MB）</label>
            <input id="bkPkg" type="number" min="1" step="1" inputmode="numeric" value="${esc(cfg.maxPackageMb)}">
            <span class="hint">单个备份包大小上限，超限拒绝上传。</span>
          </div>
          <div class="bk-field">
            <label for="bkVerify">二次验证强度</label>
            <select id="bkVerify">
              ${verifyOpts.map(o => `<option value="${esc(o.v)}"${o.v === cfg.verifyLevel ? ' selected' : ''}>${esc(o.t)}</option>`).join('')}
            </select>
            <span class="hint">恢复/导出备份等敏感操作前的二次验证要求。</span>
          </div>
          <div class="bk-field">
            <label for="bkCacheLimit">本地缓存上限（MB）</label>
            <input id="bkCacheLimit" type="number" min="1" step="1" inputmode="numeric" value="${esc(cfg.cacheLimitMb)}">
            <span class="hint">下发给客户端展示的缓存上限（仅提示，不会自动删除用户缓存）。</span>
          </div>
          <div class="bk-field">
            <label for="bkCacheClean">缓存清理提示阈值（MB）</label>
            <input id="bkCacheClean" type="number" min="1" step="1" inputmode="numeric" value="${esc(cfg.cacheCleanThresholdMb)}">
            <span class="hint">缓存达到该阈值时客户端提示用户清理（不自动删），应小于缓存上限。</span>
          </div>
        </div>
        <div class="bk-form" style="margin-top:14px;">
          <div class="bk-field">
            <label for="bkMaxExport">U 盘/文件导出单包上限（MB）</label>
            <input id="bkMaxExport" type="number" min="1" max="1024" step="1" inputmode="numeric" value="${esc(cfg.maxExportMb)}">
            <span class="hint">用户导出到 U 盘/文件的单个备份包上限。</span>
          </div>
        </div>
        <label class="perm-row" style="margin-top:14px;"><span>允许用户导出（U 盘/文件/云备份/传输，关掉后都不能导出新记录）</span><input type="checkbox" class="sw" id="bkAllowExport" ${cfg.allowExport ? 'checked' : ''}></label>
        <label class="perm-row" style="margin-top:10px;"><span>导出强制加密<span style="color:var(--sub);font-size:12px;">（关掉后用户可选明文导出，界面会强警告）</span></span><input type="checkbox" class="sw" id="bkForceEnc" ${cfg.forceEncryption ? 'checked' : ''}></label>
        <label class="perm-row" style="margin-top:14px;"><span>自动备份<span style="color:var(--sub);font-size:12px;">（关掉后客户端不再自动上传新备份，手动备份不受影响）</span></span><input type="checkbox" class="sw" id="bkAuto" ${cfg.autoBackupEnabled ? 'checked' : ''}></label>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button class="primary" id="bkSave">保存策略</button>
        <button class="ghost" id="bkReload">刷新总览与策略</button>
      </div>
      <div id="bkMsg" style="color:var(--sub);font-size:12.5px;margin-top:12px;"></div>`
      : '<div class="bk-err">策略加载失败，请刷新重试。</div><div style="margin-top:12px;"><button class="ghost" id="bkReload">重新加载</button></div>'}
      ${siteSection()}
    `;
    const reload = $('bkReload');
    if (reload) reload.addEventListener('click', render);
    const saveBtn = $('bkSave');
    if (saveBtn) saveBtn.addEventListener('click', save);
    bindSite();
  }

  function readForm() {
    const intOf = id => {
      const v = Number($(id).value);
      return isFinite(v) ? Math.round(v) : NaN;
    };
    const cfg = {
      retentionCount: intOf('bkRetention'),
      perUserQuotaMb: intOf('bkQuota'),
      maxPackageMb: intOf('bkPkg'),
      autoBackupEnabled: !!$('bkAuto').checked,
      verifyLevel: $('bkVerify').value,
      cacheLimitMb: intOf('bkCacheLimit'),
      cacheCleanThresholdMb: intOf('bkCacheClean'),
      allowExport: !!$('bkAllowExport').checked,
      forceEncryption: !!$('bkForceEnc').checked,
      maxExportMb: intOf('bkMaxExport'),
    };
    const bad = [];
    if (!(cfg.retentionCount >= 1 && cfg.retentionCount <= 100)) bad.push('保留份数须在 1–100 之间');
    if (!(cfg.perUserQuotaMb >= 1)) bad.push('单用户容量须大于 0');
    if (!(cfg.maxPackageMb >= 1)) bad.push('单包上限须大于 0');
    if (cfg.maxPackageMb > cfg.perUserQuotaMb) bad.push('单包上限不应大于单用户容量');
    if (!(cfg.cacheLimitMb >= 1)) bad.push('缓存上限须大于 0');
    if (!(cfg.cacheCleanThresholdMb >= 1)) bad.push('自动清理阈值须大于 0');
    if (cfg.cacheCleanThresholdMb > cfg.cacheLimitMb) bad.push('自动清理阈值不应大于缓存上限');
    return { cfg, bad };
  }

  async function save() {
    const { cfg, bad } = readForm();
    if (bad.length) { aAlert(bad.join('；')); return; }
    const btn = $('bkSave');
    if (btn) btn.disabled = true;
    /* 规范名 + 常见别名一并提交，后端取其认识的字段（多余字段应被忽略） */
    const MB = 1048576;
    const body = Object.assign({}, cfg, {
      maxBackupsPerUser: cfg.retentionCount,
      perUserCapacityBytes: cfg.perUserQuotaMb * MB,
      maxPackageBytes: cfg.maxPackageMb * MB,
      cacheLimitBytes: cfg.cacheLimitMb * MB,
      cacheAutoCleanThresholdBytes: cfg.cacheCleanThresholdMb * MB,
      retainCount: cfg.retentionCount,
      keepCount: cfg.retentionCount,
      perUserQuotaMB: cfg.perUserQuotaMb,
      userQuotaMb: cfg.perUserQuotaMb,
      maxPackageMB: cfg.maxPackageMb,
      packageLimitMb: cfg.maxPackageMb,
      autoBackup: cfg.autoBackupEnabled,
      secondFactorLevel: cfg.verifyLevel,
      verifyStrength: cfg.verifyLevel,
      cacheLimitMB: cfg.cacheLimitMb,
      cacheMaxMb: cfg.cacheLimitMb,
      cacheCleanThresholdMB: cfg.cacheCleanThresholdMb,
      autoCleanThresholdMb: cfg.cacheCleanThresholdMb,
    });
    try {
      const saved = await api('/config', { method: 'POST', body });
      config = normalizeConfig(saved && Object.keys(saved).length ? saved : cfg);
      try { overview = await api('/overview'); } catch (e) { /* 总览刷新失败不影响保存结果 */ }
      paint();
      const msg = $('bkMsg');
      if (msg) msg.textContent = '策略已保存并生效：保留 ' + config.retentionCount + ' 份，单用户 '
        + config.perUserQuotaMb + ' MB，单包 ' + config.maxPackageMb + ' MB，自动备份 '
        + (config.autoBackupEnabled ? '开' : '关') + '，二次验证 ' + config.verifyLevel
        + '，缓存上限 ' + config.cacheLimitMb + ' MB，清理阈值 ' + config.cacheCleanThresholdMb + ' MB。';
      toast('备份策略已保存');
    } catch (e) {
      if (btn) btn.disabled = false;
      aAlert(e.message || '保存失败');
    }
  }

  async function render() {
    $('tabContent').innerHTML = '<h2 style="margin-bottom:14px;">备份与存储</h2><div class="empty-tip">加载中…</div>';
    const [ovR, cfgR] = await Promise.allSettled([api('/overview'), api('/config'), loadSite()]);
    overview = ovR.status === 'fulfilled' ? ovR.value : null;
    config = cfgR.status === 'fulfilled' ? normalizeConfig(cfgR.value) : null;
    if (!overview && !config && !sb) {
      const err = (cfgR.reason && cfgR.reason.message) || (ovR.reason && ovR.reason.message) || '加载失败';
      $('tabContent').innerHTML = '<h2 style="margin-bottom:14px;">备份与存储</h2>'
        + '<div style="color:var(--sub);font-size:12.5px;margin-bottom:10px;">后台不可查看用户备份明文，本页只看聚合统计与策略。</div>'
        + '<div class="bk-err">' + esc(err) + '</div>'
        + '<div style="margin-top:12px;"><button class="ghost" id="bkReload">重试</button></div>';
      const r = $('bkReload');
      if (r) r.addEventListener('click', render);
      return;
    }
    paint();
  }
  window.tabBackupAdm = render;

  const rawSwitch = window.switchTab;
  if (typeof rawSwitch === 'function' && !window.__bkWrapped) {
    window.__bkWrapped = true;
    window.switchTab = function (tab) {
      if (tab !== TAB) return rawSwitch(tab);
      const owner = window.isOwnerAdmin && window.isOwnerAdmin();
      if (!owner && Array.isArray(window.__myMenus37) && !window.__myMenus37.includes(tab)) {
        document.querySelectorAll('.side button[data-tab]').forEach(x =>
          x.classList.toggle('active', x.dataset.tab === tab));
        if (window.deniedPage37) return window.deniedPage37(tab);
      }
      document.querySelectorAll('.side button[data-tab]').forEach(b =>
        b.classList.toggle('active', b.dataset.tab === tab));
      const c = $('crumb');
      if (c) c.innerHTML = '<span class="cg">系统</span> <span class="cg">/</span> <b>备份与存储</b>';
      window.scrollTo(0, 0);
      const r = render();
      if (r && r.catch) r.catch(e => { $('tabContent').innerHTML = '<div class="bk-err">' + esc(e.message || '加载失败') + '</div>'; });
      return r;
    };
  }
})();
