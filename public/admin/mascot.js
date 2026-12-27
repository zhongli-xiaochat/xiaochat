/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 后台「吉祥物设置」：默认吉祥物（奶喵/蓝豆双预览）/ 是否允许用户切换 / 装饰总开关。
   接口 /admin/api/mascot/config（siteset 权限，站长恒放行，写操作服务端记审计）。
   注册方式照 dressup.js 先例拦截 switchTab 自注册；手机宫格由 mobile.js 从侧栏自动生成。
   XSS 规范：动态内容一律 esc() 转义，事件一律 addEventListener 绑定，
   不用内联事件属性拼接任何字符串。 */
(function () {
  'use strict';
  const B = '/admin/api/mascot';
  const TAB = 'mascotadm';
  const ROLES = [
    { key: 'naimiao', name: '奶喵', desc: '元气小猫，全站默认伙伴', img: '/img/mascot/naimiao.svg' },
    { key: 'landou', name: '蓝豆', desc: '慢吞吞的小豆子，治愈担当', img: '/img/mascot/landou.svg' },
  ];
  let cur = null; // 服务端当前配置
  let draft = null; // 页面草稿，点保存才提交

  const style = document.createElement('style');
  style.textContent = `
    .ms-roles{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px;margin:14px 0}
    .ms-role{background:var(--card);border:2px solid var(--line);border-radius:14px;padding:18px 14px;text-align:center;cursor:pointer;box-sizing:border-box;min-width:0}
    .ms-role.on{border-color:var(--blue,#0071e3)}
    .ms-role img{width:96px;height:96px;object-fit:contain;display:block;margin:0 auto 10px}
    .ms-role .n{font-size:16px;font-weight:700}
    .ms-role .d{font-size:12.5px;color:var(--sub);margin-top:3px}
    .ms-role .tag{display:inline-block;margin-top:9px;font-size:11.5px;padding:2px 9px;border-radius:8px;border:1px solid var(--line);color:var(--sub)}
    .ms-role.on .tag{color:var(--blue,#0071e3);border-color:var(--blue,#0071e3)}
    .ms-err{border:1px solid rgba(255,59,48,.35);border-radius:10px;padding:14px 16px;color:var(--red);background:var(--card)}
  `;
  document.head.appendChild(style);

  function paint() {
    const box = $('tabContent');
    if (!box || !draft) return;
    box.innerHTML = `
      <h2 style="margin-bottom:6px;">吉祥物设置</h2>
      <div style="color:var(--sub);font-size:12.5px;margin-bottom:6px;">双吉祥物全站配置：默认吉祥物对新用户与未切换用户生效；关闭「允许用户切换」后全员锁定为默认吉祥物；关闭「装饰总开关」后吉祥物装饰全站隐藏。保存即时生效，并记入操作日志。</div>
      <div class="ms-roles">${ROLES.map(r => `
        <div class="ms-role${draft.defaultMascot === r.key ? ' on' : ''}" data-mascot="${esc(r.key)}" role="button" tabindex="0" aria-pressed="${draft.defaultMascot === r.key}">
          <img src="${esc(r.img)}" alt="${esc(r.name)}">
          <div class="n">${esc(r.name)}</div>
          <div class="d">${esc(r.desc)}</div>
          <span class="tag">${draft.defaultMascot === r.key ? '当前默认' : '点选设为默认'}</span>
        </div>`).join('')}
      </div>
      <div class="card" style="margin-bottom:16px;">
        <label class="perm-row"><span>允许用户切换吉祥物<span style="color:var(--sub);font-size:12px;">（关掉后用户只能用上面的默认吉祥物）</span></span><input type="checkbox" class="sw" id="msAllowSwitch" ${draft.allowSwitch ? 'checked' : ''}></label>
        <label class="perm-row"><span>吉祥物装饰总开关<span style="color:var(--sub);font-size:12px;">（关掉后全站隐藏吉祥物装饰）</span></span><input type="checkbox" class="sw" id="msDecor" ${draft.decorEnabled ? 'checked' : ''}></label>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button class="primary" id="msSave">保存设置</button>
        <button class="ghost" id="msReset">恢复默认（奶喵 / 允许切换 / 装饰开）</button>
      </div>
      <div id="msMsg" style="color:var(--sub);font-size:12.5px;margin-top:12px;"></div><div id="msLib"></div>`;
    box.querySelectorAll('.ms-role img').forEach(img => img.addEventListener('error', () => { img.style.opacity = '.18'; }));
    box.querySelectorAll('.ms-role').forEach(el => {
      const pick = () => {
        if (!ROLES.some(r => r.key === el.dataset.mascot)) return;
        draft.defaultMascot = el.dataset.mascot;
        paint();
      };
      el.addEventListener('click', pick);
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    });
    $('msAllowSwitch').addEventListener('change', e => { draft.allowSwitch = !!e.target.checked; });
    $('msDecor').addEventListener('change', e => { draft.decorEnabled = !!e.target.checked; });
    $('msReset').addEventListener('click', () => {
      draft = { defaultMascot: 'naimiao', allowSwitch: true, decorEnabled: true };
      paint();
    });
    $('msSave').addEventListener('click', save);
    loadLibrary();
  }

  /* ---------- 图标库 + 主题包管理 ---------- */
  function fileToDataUrl(file, size) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error('只支持 PNG/JPG/WebP'));
      if (file.size > 8 * 1024 * 1024) return reject(new Error('图片超过 8MB'));
      const img = new Image();
      img.onload = () => {
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const cv = document.createElement('canvas'); cv.width = cv.height = size || 512;
        cv.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(img.src);
        let url = cv.toDataURL('image/webp', 0.85);
        if (url.indexOf('data:image/webp') !== 0) url = cv.toDataURL('image/jpeg', 0.85);
        resolve(url);
      };
      img.onerror = () => reject(new Error('图片读不出来'));
      img.src = URL.createObjectURL(file);
    });
  }
  async function loadLibrary() {
    const box = $('msLib'); if (!box) return;
    box.innerHTML = '<div class="empty-tip">图标库与主题包加载中…</div>';
    let icons = [], themes = [];
    try {
      icons = (await afetch(B + '/icons')).icons || [];
      themes = (await afetch(B + '/themes')).themes || [];
    } catch (e) { box.innerHTML = '<div class="ms-err">' + esc(e.message || '加载失败') + '</div>'; return; }
    box.innerHTML =
      '<h3 style="margin:26px 0 6px;">图标库（用户在吉祥物页选用）</h3>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">' +
      '<input id="msIconName" placeholder="图标名称" style="height:36px;padding:0 10px;">' +
      '<label class="ghost" style="padding:8px 14px;cursor:pointer;">选择图片<input id="msIconFile" type="file" accept="image/png,image/jpeg,image/webp" hidden></label>' +
      '<span id="msIconPrev"></span><button class="primary" id="msIconAdd">上传上架</button></div>' +
      '<div id="msIconList">' + (icons.length ? '' : '<div class="empty-tip">还没有图标，上传第一个吧</div>') + '</div>' +
      '<h3 style="margin:26px 0 6px;">主题包（用户下载后应用）</h3>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">' +
      '<input id="msThName" placeholder="主题名称" style="height:36px;padding:0 10px;">' +
      '<label>强调色 <input id="msThAccent" type="color" value="#E87A9A"></label>' +
      '<label>背景晕染 <input id="msThBg" type="color" value="#FFF0F5"></label>' +
      '<select id="msThMascot"><option value="naimiao">奶喵</option><option value="landou">蓝豆</option></select>' +
      '<select id="msThDecor"><option value="paw">爪印装饰</option><option value="star">星星装饰</option><option value="none">无装饰</option></select>' +
      '<label class="ghost" style="padding:8px 14px;cursor:pointer;">预览图<input id="msThFile" type="file" accept="image/png,image/jpeg,image/webp" hidden></label>' +
      '<span id="msThPrev"></span><button class="primary" id="msThAdd">创建上架</button>' +
      '<label class="ghost" style="padding:8px 14px;cursor:pointer;">导入主题文件<input id="msThImport" type="file" accept=".json,application/json" hidden></label></div>' +
      '<div id="msThList">' + (themes.length ? '' : '<div class="empty-tip">还没有主题包，创建第一个吧</div>') + '</div>';
    let iconData = '', thData = '';
    $('msIconFile').addEventListener('change', async e => {
      try { iconData = await fileToDataUrl(e.target.files[0], 512); $('msIconPrev').innerHTML = '<img src="' + iconData + '" style="width:44px;height:44px;border-radius:12px;object-fit:cover">'; }
      catch (err) { aAlert(err.message); }
    });
    $('msThFile').addEventListener('change', async e => {
      try { thData = await fileToDataUrl(e.target.files[0], 512); $('msThPrev').innerHTML = '<img src="' + thData + '" style="width:44px;height:44px;border-radius:12px;object-fit:cover">'; }
      catch (err) { aAlert(err.message); }
    });
    $('msIconAdd').addEventListener('click', async () => {
      try {
        await afetch(B + '/icons', { method: 'POST', body: { name: $('msIconName').value, image: iconData } });
        toast('图标已上架'); loadLibrary();
      } catch (e) { aAlert(e.message || '上传失败'); }
    });
    $('msThAdd').addEventListener('click', async () => {
      try {
        await afetch(B + '/themes', { method: 'POST', body: {
          name: $('msThName').value, preview: thData, accent: $('msThAccent').value,
          bgTint: $('msThBg').value, mascot: $('msThMascot').value, decor: $('msThDecor').value } });
        toast('主题包已上架'); loadLibrary();
      } catch (e) { aAlert(e.message || '创建失败'); }
    });
    $('msThImport').addEventListener('change', async e => {
      try {
        const text = await e.target.files[0].text();
        await afetch(B + '/themes/import', { method: 'POST', body: JSON.parse(text) });
        toast('主题文件已导入'); loadLibrary();
      } catch (err) { aAlert(err.message || '导入失败'); }
    });
    const il = $('msIconList');
    icons.forEach(ic => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line);flex-wrap:wrap;';
      const img = document.createElement('img'); img.src = ic.image; img.style.cssText = 'width:48px;height:48px;border-radius:14px;object-fit:cover';
      const nm = document.createElement('b'); nm.textContent = ic.name;
      const st = document.createElement('span'); st.textContent = ic.on_shelf ? '已上架' : '已下架'; st.style.color = 'var(--sub)';
      const sortIn = document.createElement('input'); sortIn.type = 'number'; sortIn.value = ic.sort; sortIn.style.width = '64px'; sortIn.title = '排序（小在前）';
      const tg = document.createElement('button'); tg.className = 'ghost small'; tg.textContent = ic.on_shelf ? '下架' : '上架';
      tg.onclick = async () => { await afetch(B + '/icons/' + ic.id, { method: 'PUT', body: { onShelf: !ic.on_shelf, sort: Number(sortIn.value) || 0 } }); loadLibrary(); };
      const del = document.createElement('button'); del.className = 'ghost small'; del.textContent = '删除';
      del.onclick = async () => { if (window.aConfirm && !await aConfirm('删除图标「' + ic.name + '」？')) return; await afetch(B + '/icons/' + ic.id, { method: 'DELETE' }); loadLibrary(); };
      row.append(img, nm, st, sortIn, tg, del); il.appendChild(row);
    });
    const tl = $('msThList');
    themes.forEach(t => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line);flex-wrap:wrap;';
      if (t.preview) { const img = document.createElement('img'); img.src = t.preview; img.style.cssText = 'width:48px;height:48px;border-radius:14px;object-fit:cover'; row.appendChild(img); }
      const dot = document.createElement('span'); dot.style.cssText = 'width:22px;height:22px;border-radius:50%;background:' + (/^#[0-9a-fA-F]{6}$/.test(t.accent) ? t.accent : '#ccc');
      const nm = document.createElement('b'); nm.textContent = t.name;
      const st = document.createElement('span'); st.style.color = 'var(--sub)';
      st.textContent = (t.on_shelf ? '已上架' : '已下架') + ' · 下载 ' + (t.downloads || 0) + ' · ' + (t.mascot === 'landou' ? '蓝豆' : '奶喵');
      const tg = document.createElement('button'); tg.className = 'ghost small'; tg.textContent = t.on_shelf ? '下架' : '上架';
      tg.onclick = async () => { await afetch(B + '/themes/' + t.id, { method: 'PUT', body: { onShelf: !t.on_shelf } }); loadLibrary(); };
      const exp = document.createElement('button'); exp.className = 'ghost small'; exp.textContent = '导出';
      exp.onclick = async () => {
        const d = await afetch(B + '/themes/' + t.id + '/export');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }));
        a.download = t.name + '.xiaochat-theme.json'; a.click(); URL.revokeObjectURL(a.href);
      };
      const del = document.createElement('button'); del.className = 'ghost small'; del.textContent = '删除';
      del.onclick = async () => { if (window.aConfirm && !await aConfirm('删除主题包「' + t.name + '」？')) return; await afetch(B + '/themes/' + t.id, { method: 'DELETE' }); loadLibrary(); };
      row.append(dot, nm, st, tg, exp, del); tl.appendChild(row);
    });
  }

  async function save() {
    const btn = $('msSave');
    if (btn) btn.disabled = true;
    try {
      cur = await afetch(B + '/config', {
        method: 'PUT',
        body: {
          defaultMascot: draft.defaultMascot,
          allowSwitch: !!draft.allowSwitch,
          decorEnabled: !!draft.decorEnabled,
        },
      });
      draft = { ...cur };
      paint();
      const role = ROLES.find(r => r.key === cur.defaultMascot);
      const msg = $('msMsg');
      if (msg) msg.textContent = '已保存并即时生效：默认吉祥物「' + (role ? role.name : cur.defaultMascot)
        + '」，允许切换 ' + (cur.allowSwitch ? '开' : '关')
        + '，装饰总开关 ' + (cur.decorEnabled ? '开' : '关') + '。';
      toast('吉祥物设置已保存');
    } catch (e) {
      if (btn) btn.disabled = false;
      aAlert(e.message || '保存失败');
    }
  }

  async function render() {
    $('tabContent').innerHTML = '<h2 style="margin-bottom:14px;">吉祥物设置</h2><div class="empty-tip">加载中…</div>';
    try {
      cur = await afetch(B + '/config');
    } catch (e) {
      $('tabContent').innerHTML = '<h2 style="margin-bottom:14px;">吉祥物设置</h2><div class="ms-err">' + esc(e.message || '加载失败') + '</div>';
      return;
    }
    draft = {
      defaultMascot: ROLES.some(r => r.key === cur.defaultMascot) ? cur.defaultMascot : 'naimiao',
      allowSwitch: cur.allowSwitch !== false,
      decorEnabled: cur.decorEnabled !== false,
    };
    paint();
  }
  window.tabMascotAdm = render;

  const rawSwitch = window.switchTab;
  if (typeof rawSwitch === 'function' && !window.__msWrapped) {
    window.__msWrapped = true;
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
      if (c) c.innerHTML = '<span class="cg">运营</span> <span class="cg">/</span> <b>吉祥物设置</b>';
      window.scrollTo(0, 0);
      const r = render();
      if (r && r.catch) r.catch(e => { $('tabContent').innerHTML = '<div class="ms-err">' + esc(e.message || '加载失败') + '</div>'; });
      return r;
    };
  }
})();
