/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 后台「装扮管理」：品类/风格筛选、上下架、改价、SVIP 免费开关、活动款、新增装扮（传图）、销量统计。
   接口 /admin/api/dressup/*（content 权限，站长恒放行，写操作服务端记审计）。
   注册方式照 ops4 先例拦截 switchTab 自注册；手机宫格由 mobile.js 从侧栏自动生成。 */
(function () {
  'use strict';
  const B = '/admin/api/dressup';
  const yuan = c => '¥' + (Number(c || 0) / 100).toFixed(2);
  const ST = { tab: 'dressupadm', category: '', style: '', q: '', status: '', data: null, stats: null };
  const style = document.createElement('style');
  style.textContent = `
    .du-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px}
    .du-filters input,.du-filters select{min-width:0}
    .du-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px;margin-bottom:14px}
    .du-stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;min-width:0}
    .du-stat .n{font-size:22px;font-weight:600;word-break:break-word}
    .du-stat .l{font-size:12px;color:var(--sub);margin-top:2px}
    .du-thumb{width:54px;height:54px;object-fit:cover;border-radius:10px;background:var(--page);display:block}
    .du-tag{display:inline-block;font-size:11px;font-weight:500;padding:2px 7px;border-radius:6px;border:1px solid var(--line);color:var(--sub);white-space:nowrap}
    .du-tag.green{color:#1e9e4a;border-color:rgba(52,199,89,.45)}
    .du-tag.red{color:var(--red);border-color:rgba(255,59,48,.4)}
    .du-tag.gold{color:#8a6420;border-color:rgba(201,162,75,.55)}
    .du-mask{position:fixed;inset:0;background:rgba(20,24,32,.45);z-index:1200;display:flex;align-items:flex-end;justify-content:center}
    @media(min-width:768px){.du-mask{align-items:center}}
    .du-sheet{background:var(--card,#fff);color:var(--text,#1f2329);width:100%;max-width:560px;max-height:92vh;overflow:auto;border-radius:16px 16px 0 0;padding:18px 18px 26px;box-sizing:border-box}
    @media(min-width:768px){.du-sheet{border-radius:16px}}
    .du-field{margin-top:12px}
    .du-field label{display:block;font-size:12px;color:var(--sub);margin-bottom:5px}
    .du-field input,.du-field select{width:100%;box-sizing:border-box}
    .du-checks{display:flex;gap:18px;flex-wrap:wrap;margin-top:14px}
    .du-checks label{display:flex;align-items:center;gap:7px;font-size:13.5px}
    .du-err{border:1px solid rgba(255,59,48,.35);border-radius:10px;padding:14px 16px;color:var(--red);background:var(--card)}
  `;
  document.head.appendChild(style);

  async function load() {
    const qs = new URLSearchParams();
    if (ST.category) qs.set('category', ST.category);
    if (ST.style) qs.set('style', ST.style);
    if (ST.q) qs.set('q', ST.q);
    if (ST.status) qs.set('status', ST.status);
    const [data, stats] = await Promise.all([
      afetch(B + '/items?' + qs.toString()),
      afetch(B + '/stats').catch(() => null),
    ]);
    ST.data = data;
    ST.stats = stats;
  }
  function statusTag(it) {
    if (it.status === 'on') return '<span class="du-tag green">上架中</span>';
    if (it.status === 'private') return '<span class="du-tag">用户 DIY</span>';
    return '<span class="du-tag red">已下架</span>';
  }
  async function render() {
    $('tabContent').innerHTML = '<h2 style="margin-bottom:14px;">装扮管理</h2><div class="empty-tip">加载中…</div>';
    try { await load(); } catch (e) {
      $('tabContent').innerHTML = '<h2 style="margin-bottom:14px;">装扮管理</h2><div class="du-err">' + esc(e.message || '加载失败') + '</div>';
      return;
    }
    const d = ST.data || { items: [], categories: [], styles: [] };
    const s = ST.stats || {};
    const total = s.total || {};
    const items = d.items || [];
    $('tabContent').innerHTML = `
      <h2 style="margin-bottom:6px;">装扮管理</h2>
      <div style="color:var(--sub);font-size:12.5px;margin-bottom:14px;">个性装扮商城商品：改价/上下架/SVIP 免费/活动款即时对用户商城生效；已有销量的装扮删除时自动改为下架，不影响已购用户。全部写操作记入操作日志。</div>
      <div class="du-grid">
        <div class="du-stat"><div class="n">${items.length}</div><div class="l">当前筛选商品</div></div>
        <div class="du-stat"><div class="n">${total.sales || 0}</div><div class="l">累计领取/购买件数</div></div>
        <div class="du-stat"><div class="n">${yuan(total.revenue)}</div><div class="l">累计实收（钱包演示币）</div></div>
        <div class="du-stat"><div class="n">${total.svip_claims || 0} / ${total.activity_claims || 0}</div><div class="l">SVIP 免费领 / 活动款领取</div></div>
      </div>
      ${(s.by_category && s.by_category.length) ? `<div style="color:var(--sub);font-size:12.5px;margin-bottom:14px;line-height:1.9">${s.by_category.map(c =>
        `${esc(c.category_name)} ${c.items} 款 · 售 ${c.sales} · ${yuan(c.revenue)}`).join('　|　')}</div>` : ''}
      <div class="du-filters">
        <select id="duCat"><option value="">全部品类</option>${(d.categories || []).map(c =>
          `<option value="${c.key}" ${ST.category === c.key ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        <select id="duStyle"><option value="">全部风格</option>${(d.styles || []).map(c =>
          `<option value="${c.key}" ${ST.style === c.key ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        <select id="duStatus">
          <option value="" ${!ST.status ? 'selected' : ''}>上架+下架</option>
          <option value="on" ${ST.status === 'on' ? 'selected' : ''}>仅上架</option>
          <option value="off" ${ST.status === 'off' ? 'selected' : ''}>仅下架</option>
          <option value="private" ${ST.status === 'private' ? 'selected' : ''}>用户 DIY</option>
        </select>
        <input id="duQ" placeholder="搜装扮名称" value="${esc(ST.q)}" style="flex:1;min-width:130px">
        <button class="primary" id="duSearch">筛选</button>
        <button class="primary" id="duAdd">＋ 新增装扮</button>
      </div>
      <table><thead><tr><th>预览</th><th>名称</th><th>品类 / 风格</th><th>价格</th><th>权益</th><th>状态</th><th>销量 / 实收</th><th>操作</th></tr></thead>
      <tbody>${items.map(it => `<tr>
        <td>${it.image ? `<img class="du-thumb" src="${esc(it.image)}" alt="" loading="lazy" onerror="this.style.opacity=.25">` : '<span class="du-tag">参数款</span>'}</td>
        <td><b>${esc(it.name)}</b><br><span style="color:var(--sub);font-size:11.5px">${esc(it.sku || ('#' + it.id))}</span></td>
        <td>${esc(it.category_name)}<br><span style="color:var(--sub)">${esc(it.style_name || '-')}</span></td>
        <td>${yuan(it.price)}</td>
        <td>${it.svip_free ? '<span class="du-tag gold">SVIP免费</span>' : ''} ${it.is_activity ? '<span class="du-tag red">活动款</span>' : ''}</td>
        <td>${statusTag(it)}</td>
        <td>${it.sales || 0} 件 · 装备中 ${it.equipped_count || 0}<br><span style="color:var(--sub)">${yuan(it.revenue)}</span></td>
        <td style="white-space:nowrap">
          ${it.status !== 'private' ? `
            <button onclick="duEdit(${it.id})">编辑</button>
            <button data-xcarg1="${esc(it.status === 'on' ? 'off' : 'on')}" onclick="duToggle(${it.id},this.dataset.xcarg1)">${it.status === 'on' ? '下架' : '上架'}</button>
            <button class="danger" onclick="duDelete(${it.id})">删除</button>` : '<span style="color:var(--sub)">只读</span>'}
        </td>
      </tr>`).join('') || '<tr><td colspan="8" style="text-align:center;color:var(--sub)">没有符合条件的装扮</td></tr>'}</tbody></table>
      ${(s.top && s.top.length) ? `<h3 style="margin:20px 0 8px;">销量 TOP</h3>
        <div style="color:var(--sub);font-size:12.5px;line-height:1.9">${s.top.map((t, i) =>
          `${i + 1}. ${esc(t.name)}（${esc(t.category)}）售 ${t.sales} · ${yuan(t.revenue)}`).join('<br>')}</div>` : ''}`;
    const apply = () => {
      ST.category = $('duCat').value;
      ST.style = $('duStyle').value;
      ST.status = $('duStatus').value;
      ST.q = $('duQ').value.trim();
      render();
    };
    $('duSearch').onclick = apply;
    $('duQ').onkeydown = e => { if (e.key === 'Enter') apply(); };
    $('duAdd').onclick = () => openForm(null);
  }

  function openForm(it) {
    const d = ST.data || { categories: [], styles: [] };
    const mask = document.createElement('div');
    mask.className = 'du-mask';
    mask.innerHTML = `<div class="du-sheet">
      <h3 style="margin:0 0 4px;">${it ? '编辑装扮' : '新增装扮'}</h3>
      <div style="color:var(--sub);font-size:12.5px;">保存后即时对用户商城生效，并记入操作日志。</div>
      <div class="du-field"><label>名称</label><input id="duFName" value="${esc(it ? it.name : '')}" maxlength="40" placeholder="如：青山小院"></div>
      <div class="du-field"><label>品类</label><select id="duFCat">${(d.categories || []).map(c =>
        `<option value="${c.key}" ${it && it.category === c.key ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
      <div class="du-field"><label>风格</label><select id="duFStyle"><option value="">不限</option>${(d.styles || []).map(c =>
        `<option value="${c.key}" ${it && it.style === c.key ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
      <div class="du-field"><label>价格（元，0 = 免费）</label><input id="duFPrice" type="number" min="0" step="0.01" value="${it ? (it.price / 100) : 3}"></div>
      <div class="du-field"><label>预览图（上传或填站内路径）</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <input id="duFImage" value="${esc(it ? it.image : '')}" placeholder="/assets/dressup/theme-01.jpg" style="flex:1;min-width:180px">
          <label class="primary" style="display:inline-flex;align-items:center;padding:0 16px;border-radius:8px;cursor:pointer">上传图片<input type="file" id="duFFile" accept="image/*" hidden></label>
        </div>
        <div id="duFPreview" style="margin-top:8px">${it && it.image ? `<img class="du-thumb" style="width:96px;height:96px" src="${esc(it.image)}" alt="">` : ''}</div>
      </div>
      <div class="du-field"><label>排序（小在前）</label><input id="duFSort" type="number" min="0" max="9999" value="${it ? it.sort : 99}"></div>
      <div class="du-checks">
        <label style="display:inline-flex;align-items:center;gap:6px;"><input type="checkbox" class="sw" id="duFSvip" ${!it || it.svip_free ? 'checked' : ''}> SVIP 免费领</label>
        <label style="display:inline-flex;align-items:center;gap:6px;"><input type="checkbox" class="sw" id="duFAct" ${it && it.is_activity ? 'checked' : ''}> 活动款（全员免费领）</label>
        <label style="display:inline-flex;align-items:center;gap:6px;"><input type="checkbox" class="sw" id="duFOn" ${!it || it.status === 'on' ? 'checked' : ''}> 上架</label>
      </div>
      <div style="display:flex;gap:10px;margin-top:20px">
        <button class="ghost" id="duFCancel" style="flex:1">取消</button>
        <button class="primary" id="duFSave" style="flex:1">保存</button>
      </div>
    </div>`;
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener('click', e => { if (e.target === mask) close(); });
    $('duFCancel').onclick = close;
    $('duFFile').onchange = async () => {
      const f = $('duFFile').files && $('duFFile').files[0];
      if (!f) return;
      try {
        const fd = new FormData();
        fd.append('file', f);
        const r = await fetch(B + '/upload', {
          method: 'POST',
          headers: { ...(typeof atoken !== 'undefined' && atoken ? { Authorization: 'Bearer ' + atoken } : {}) },
          body: fd,
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || (j.code !== undefined && j.code !== 0)) throw new Error(j.msg || '上传失败');
        const url = (j.data && j.data.url) || j.url;
        $('duFImage').value = url;
        $('duFPreview').innerHTML = `<img class="du-thumb" style="width:96px;height:96px" src="${esc(url)}" alt="">`;
        toast('图片已上传');
      } catch (e) { aAlert(e.message || '上传失败'); }
    };
    $('duFSave').onclick = async () => {
      const priceYuan = Number($('duFPrice').value);
      if (!Number.isFinite(priceYuan) || priceYuan < 0) return aAlert('价格不合法');
      const body = {
        name: $('duFName').value.trim(),
        category: $('duFCat').value,
        style: $('duFStyle').value,
        price: Math.round(priceYuan * 100),
        image: $('duFImage').value.trim(),
        sort: Number($('duFSort').value) || 0,
        svip_free: $('duFSvip').checked,
        is_activity: $('duFAct').checked,
        status: $('duFOn').checked ? 'on' : 'off',
      };
      if (!body.name) return aAlert('名称不能为空');
      try {
        if (it) await afetch(B + '/items/' + it.id, { method: 'PUT', body });
        else await afetch(B + '/items', { method: 'POST', body });
        toast('已保存，即时生效');
        close();
        render();
      } catch (e) { aAlert(e.message || '保存失败'); }
    };
  }
  window.duEdit = id => {
    const it = ((ST.data && ST.data.items) || []).find(x => x.id === id);
    if (it) openForm(it);
  };
  window.duToggle = async (id, status) => {
    try {
      await afetch(B + '/items/' + id, { method: 'PUT', body: { status } });
      toast(status === 'on' ? '已上架' : '已下架');
      render();
    } catch (e) { aAlert(e.message || '操作失败'); }
  };
  window.duDelete = async id => {
    if (!await aConfirm('删除这件装扮？已有销量的会自动改为下架，不影响已购用户。')) return;
    try {
      const r = await afetch(B + '/items/' + id + '/delete', { method: 'POST', body: {} });
      toast((r && r.msg) || '已删除');
      render();
    } catch (e) { aAlert(e.message || '删除失败'); }
  };
  window.tabDressupAdm = render;

  const rawSwitch = window.switchTab;
  if (typeof rawSwitch === 'function' && !window.__duWrapped) {
    window.__duWrapped = true;
    window.switchTab = function (tab) {
      if (tab !== 'dressupadm') return rawSwitch(tab);
      const owner = window.isOwnerAdmin && window.isOwnerAdmin();
      if (!owner && Array.isArray(window.__myMenus37) && !window.__myMenus37.includes(tab)) {
        document.querySelectorAll('.side button[data-tab]').forEach(x =>
          x.classList.toggle('active', x.dataset.tab === tab));
        if (window.deniedPage37) return window.deniedPage37(tab);
      }
      document.querySelectorAll('.side button[data-tab]').forEach(b =>
        b.classList.toggle('active', b.dataset.tab === tab));
      const c = $('crumb');
      if (c) c.innerHTML = '<span class="cg">运营</span> <span class="cg">/</span> <b>装扮管理</b>';
      window.scrollTo(0, 0);
      const r = render();
      if (r && r.catch) r.catch(e => { $('tabContent').innerHTML = '<div class="du-err">' + esc(e.message || '加载失败') + '</div>'; });
      return r;
    };
  }
})();
