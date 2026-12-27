/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R7) 本地插件系统·基础版（按设计文档 12：插件跑在本地、数据不上传）：
   - 配方包（JSON）：quick_reply 常用语 / transform 文本转换（用户点按才改输入框，绝不自动发送——设计红线）
   - 插件只存 localStorage（xc_plugins_v1），可导入/导出 JSON，可启停/删除
   - 内置示例包：校园常用语、颜文字装饰；内置统计插件：今日发言条数（本地计数）
   - 聊天输入框上方渲染快捷条：点常用语=插入输入框；点转换=改写当前输入框文字 */
(function () {
  'use strict';
  const esc63 = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const KEY = 'xc_plugins_v1';
  const STAT_KEY = 'xc_plugin_stat_sent';

  const SAMPLES = [
    { id: 'sample_quick', name: '校园常用语', type: 'quick_reply', enabled: true, builtin: true, items: [
      { trigger: '收到', reply: '收到啦，马上看' }, { trigger: '作业', reply: '作业在第几页呀' },
      { trigger: '晚安', reply: '晚安，明天见 🌙' }, { trigger: '谢谢', reply: '谢谢老师！' },
      { trigger: '开会', reply: '好的，我准时到' }] },
    { id: 'sample_deco', name: '文字装饰', type: 'transform', enabled: true, builtin: true, items: [
      { trigger: '波浪', mode: 'suffix', text: ' ~' }, { trigger: '括号', mode: 'wrap', text: '「」' },
      { trigger: '重点', mode: 'prefix', text: '‼ ' }] },
  ];
  function loadPlugins() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) { localStorage.setItem(KEY, JSON.stringify(SAMPLES)); return JSON.parse(JSON.stringify(SAMPLES)); }
      return JSON.parse(raw) || [];
    } catch { return []; }
  }
  function savePlugins(list) { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} renderStrip(); }

  /* ---------- 聊天快捷条 ---------- */
  let lastSig1292 = '';
  function renderStrip() {
    const input = document.getElementById('msgInput');
    const old = document.getElementById('pluginStrip63');
    if (!input) { if (old) old.remove(); return; }
    const packs = loadPlugins().filter(p => p.enabled);
    const chips = [];
    packs.forEach(p => (p.items || []).forEach(it => chips.push({ pack: p, it })));
    if (!chips.length) { lastSig1292=''; if (old) old.remove(); return; }
    const sig1292 = chips.map(c => c.pack.id + ':' + c.it.trigger + ':' + (c.it.reply || c.it.text || '')).join('|');
    if (old && sig1292 === lastSig1292) return; /* v1.23.59 同值不重写 DOM，根治聊天页周期闪 */
    lastSig1292 = sig1292;
    let strip = old;
    if (!strip) {
      strip = document.createElement('div');
      strip.id = 'pluginStrip63';
      strip.style.cssText = 'display:flex; gap:6px; overflow-x:auto; padding:4px 8px; background:var(--panel); border-top:1px solid var(--border); white-space:nowrap;';
      input.parentElement.parentElement.insertBefore(strip, input.parentElement);
    }
    strip.innerHTML = chips.map((c, i) => `<button type="button" class="ghost small" data-chip="${i}" title="${esc63(c.pack.name)}">${esc63(c.it.trigger)}</button>`).join('');
    strip.querySelectorAll('[data-chip]').forEach(btn => btn.onclick = () => {
      const c = chips[Number(btn.dataset.chip)];
      const inp = document.getElementById('msgInput');
      if (!inp) return;
      if (c.pack.type === 'quick_reply') { inp.value += (inp.value && !inp.value.endsWith(' ') ? ' ' : '') + c.it.reply; }
      else if (c.pack.type === 'transform') {
        const v = inp.value;
        if (c.it.mode === 'suffix') inp.value = v + c.it.text;
        else if (c.it.mode === 'prefix') inp.value = c.it.text + v;
        else if (c.it.mode === 'wrap' && c.it.text.length >= 2) inp.value = c.it.text[0] + v + c.it.text.slice(1);
      }
      inp.focus();
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  window.renderPluginStrip63 = renderStrip;
  /* v1.23.59 删 2 秒周期重绘；插件变更走 savePlugins、进聊天走 focusin 触发 */
  document.addEventListener('focusin', e => { if (e.target && e.target.id === 'msgInput') renderStrip(); });
  document.addEventListener('DOMContentLoaded', renderStrip);

  /* ---------- 本地统计插件：今日我发送的文本条数（监听发送动作，仅本地计数） ---------- */
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target && e.target.id === 'msgInput' && e.target.value.trim()) bumpStat();
  }, true);
  document.addEventListener('click', e => {
    if (e.target && e.target.id === 'btnSend') bumpStat();
  }, true);
  function bumpStat() {
    try {
      const day = new Date().toDateString();
      const st = JSON.parse(localStorage.getItem(STAT_KEY) || '{}');
      if (st.day !== day) { st.day = day; st.count = 0; }
      st.count = (st.count || 0) + 1;
      localStorage.setItem(STAT_KEY, JSON.stringify(st));
    } catch {}
  }

  /* ---------- 插件管理（设置页入口由 features61 同款注入方式） ---------- */
  window.openPlugins63 = function () {
    const list = loadPlugins();
    const st = (() => { try { return JSON.parse(localStorage.getItem(STAT_KEY) || '{}'); } catch { return {}; } })();
    openModal(`<h3>🧩 本地插件</h3>
      <div class="preview" style="margin-bottom:8px;">插件只运行在你的设备上，数据存本地、不上传服务器；插件不能自动发送消息、不能读账号信息（设计红线）。今日我发送的文本：<b>${st.count || 0}</b> 条（本地统计插件）</div>
      <div style="max-height:46vh; overflow-y:auto;">
      ${list.map((p, i) => `<div class="board-item"><div><b>${esc63(p.name)}</b> <span class="preview">${p.type === 'quick_reply' ? '常用语' : '文本转换'} · ${(p.items || []).length} 条 · ${p.enabled ? '已启用' : '已停用'}</span></div>
        <div class="row" style="gap:6px; margin-top:4px;"><button class="ghost small" data-toggle="${i}">${p.enabled ? '停用' : '启用'}</button><button class="ghost small" data-del="${i}">删除</button></div></div>`).join('') || '<div class="empty-tip">暂无插件</div>'}
      </div>
      <div class="board-item"><div><b>聊天快捷条</b> <span class="preview">输入框上方常用语条，可关可开、记住选择</span></div>
        <div class="row" style="gap:6px; margin-top:4px;"><button class="ghost small" id="plugStripOn">显示快捷条</button><button class="ghost small" id="plugStripOff">隐藏快捷条</button></div></div>
      <h4 style="margin-top:10px;">导入配方包（JSON）</h4>
      <textarea id="plugImport" rows="4" placeholder='{"name":"我的常用语","type":"quick_reply","items":[{"trigger":"在吗","reply":"在的，什么事"}]}' style="width:100%;"></textarea>
      <div class="m-row"><button class="primary" id="plugDoImport">导入</button><button class="ghost" id="plugExport">导出全部</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    document.querySelectorAll('[data-toggle]').forEach(b => b.onclick = () => { const l = loadPlugins(); l[Number(b.dataset.toggle)].enabled = !l[Number(b.dataset.toggle)].enabled; savePlugins(l); openPlugins63(); });
    document.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { const l = loadPlugins(); l.splice(Number(b.dataset.del), 1); savePlugins(l); openPlugins63(); });
    $('plugStripOn').onclick = () => { if (window.openQuickStrip1256) openQuickStrip1256(); toast('快捷条已显示，进聊天输入框上方看'); };
    $('plugStripOff').onclick = () => { try { localStorage.setItem('xc_quick_strip_off1256', '1'); } catch {} document.body.classList.add('xc-strip-off1256'); toast('快捷条已隐藏，可随时在这里打开'); };
    $('plugDoImport').onclick = () => {
      try {
        const obj = JSON.parse($('plugImport').value);
        if (!obj.name || !['quick_reply', 'transform'].includes(obj.type) || !Array.isArray(obj.items)) throw new Error('格式不对');
        obj.items = obj.items.filter(it => it && it.trigger && (it.reply || it.text)).slice(0, 50);
        if (!obj.items.length) throw new Error('items 为空');
        obj.id = 'u' + Date.now(); obj.enabled = true;
        const l = loadPlugins(); l.push(obj); savePlugins(l);
        toast('插件已导入（仅本地生效）'); openPlugins63();
      } catch (e) { toast('导入失败：' + e.message); }
    };
    $('plugExport').onclick = () => { $('plugImport').value = JSON.stringify(loadPlugins(), null, 1); toast('已填入上方文本框，复制即可分享'); };
  };

  function injectEntry() {
    const host = document.getElementById('pageSettingsDetail');
    if (!host || document.getElementById('pluginEntry63')) return;
    const row = document.createElement('div');
    row.id = 'pluginEntry63';
    row.setAttribute('data-set-group', '');
    row.innerHTML = `<div class="set-line" style="display:flex;align-items:center;gap:10px;padding:12px 0;">
      <div style="flex:1;"><div>本地插件</div><div style="color:var(--muted);font-size:12px;">常用语/文本转换配方包，只存本地不上传</div></div>
      <button class="ghost small" onclick="openPlugins63()">管理</button></div>`;
    host.appendChild(row);
  }
  setInterval(injectEntry, 1500);
})();
