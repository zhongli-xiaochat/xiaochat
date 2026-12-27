/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 微信隐藏玩法落地：彩蛋/#标签/全屏输入/笔记/群待办/文件筛选/去年今日/收款播报/账单筛选 */
(function () {
  const F6 = '/api/f6';
  async function f6(path, opts) { try { return await api(F6 + path, opts); } catch (e) { toast(uiErrText38(e)); return null; } }
  const Y = c => '¥' + (c / 100).toFixed(2);
  /* ---------- 聊天彩蛋 + #标签 ---------- */
  const EGGS = [
    { keys: ['xoxo', '么么哒', '想你', 'miss u'], icon: '❤️', n: 14 },
    { keys: ['生日快乐'], icon: '🎂', n: 10 },
    { keys: ['恭喜', 'biu'], icon: '🎉', n: 12 },
  ];
  function eggBurst(icon, n) {
    const layer = document.createElement('div');
    layer.style.cssText = 'position:fixed; inset:0; pointer-events:none; z-index:9999; overflow:hidden;';
    for (let i = 0; i < n; i++) {
      const s = document.createElement('span');
      s.textContent = icon;
      s.style.cssText = `position:absolute; left:${Math.random() * 96}%; top:-40px; font-size:${18 + Math.random() * 22}px; transition:transform ${1.6 + Math.random()}s ease-in, opacity 2.4s;`;
      layer.appendChild(s);
      requestAnimationFrame(() => { s.style.transform = `translateY(${innerHeight + 80}px) rotate(${Math.random() * 260 - 130}deg)`; s.style.opacity = '0.15'; });
    }
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 2800);
  }
  const _renderMsg = renderMsg;
  renderMsg = async function (m) {
    const row = await _renderMsg(m);
    if (m.type === 'text' && typeof m.content === 'string') {
      const bubble = row.querySelector('.bubble');
      if (bubble && !m.content.startsWith('🔒')) {
        const html = bubble.innerHTML;
        if (/#[^\s#<]+/.test(m.content) && !html.includes('tag-link')) {
          bubble.innerHTML = html.replace(/#([^\s#<]+)/g, '<a href="#" class="tag-link" onclick="openTagF6(\'$1\'); return false;">#$1</a>');
        }
      }
      if (Date.now() - m.created_at < 15000) {
        const hit = EGGS.find(e => e.keys.some(k => m.content.toLowerCase().includes(k)));
        if (hit) setTimeout(() => eggBurst(hit.icon, hit.n), 60);
      }
    }
    return row;
  };
  window.openTagF6 = (tag) => {
    switchNav('discover');
    setTimeout(() => { const kw = $('discKw'); if (kw) { kw.value = tag; kw.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); } }, 150);
  };
  /* ---------- 全屏输入 ---------- */
  const _openChat = openChat;
  openChat = async function (kind, id, name) {
    await _openChat(kind, id, name);
    const ta = $('msgInput'); if (!ta || $('btnFullInput')) return;
    const b = document.createElement('button');
    b.id = 'btnFullInput'; b.className = 'ghost small'; b.textContent = '全屏';
    b.onclick = () => {
      openModal(`<h3>✍️ 全屏输入</h3><textarea id="fullText" rows="12" style="width:100%;">${esc(ta.value)}</textarea>
        <div class="row"><button class="primary" id="fullSend">发送</button><button class="ghost" id="fullBack">存回输入框</button></div>`);
      $('fullBack').onclick = () => { ta.value = $('fullText').value; closeModal(); ta.focus(); };
      $('fullSend').onclick = () => { ta.value = $('fullText').value; closeModal(); const sb = $('btnSend'); if (sb) sb.click(); };
    };
    const bar = document.querySelector('.composer-tools'); if (bar) bar.appendChild(b);
    /* 聊天文件分类筛选 */
    if (!$('btnChatFiles')) {
      const f = document.createElement('button');
      f.id = 'btnChatFiles'; f.className = 'ghost small'; f.textContent = '文件';
      f.onclick = openChatFiles;
      if (bar) bar.appendChild(f);
    }
  };
  async function openChatFiles() {
    const type = await uiPick({ title: '看哪类文件？', def: 'image', options: [
      { value: 'image', label: '🖼 图片' }, { value: 'video', label: '🎬 视频' }, { value: 'file', label: '📎 文件' }] });
    if (!type) return;
    const q = currentChat.kind === 'group' ? 'group=' + currentChat.id : 'peer=' + currentChat.id;
    const list = await f6('/chat-files?type=' + encodeURIComponent(type) + '&' + q); if (!list) return;
    openModal(`<h3>🗂 本会话的${type === 'image' ? '图片' : type === 'video' ? '视频' : '文件'}</h3>
      <div style="max-height:55vh; overflow-y:auto;">${list.map(m => type === 'image'
        ? `<img src="${esc(m.content)}" style="width:31%; border-radius:8px; margin:1%;">`
        : `<div class="board-item">${type === 'video' ? '🎬' : '📎'} ${esc(m.file_name || m.content)}<div class="b-meta">${new Date(m.created_at).toLocaleString('zh-CN')}</div></div>`).join('') || '<div class="empty-tip">暂无</div>'}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  }
  /* ---------- 收款语音播报 ---------- */
  const _cs = connectSocket;
  connectSocket = function () {
    _cs();
    if (socket && !socket._f6Voice) {
      socket._f6Voice = true;
      socket.on('wallet:notify', d => {
        if (localStorage.getItem('xc_pay_voice') === '1' && d && d.amount_cents > 0 && 'speechSynthesis' in window) {
          try { speechSynthesis.speak(new SpeechSynthesisUtterance('小聊到账 ' + (d.amount_cents / 100).toFixed(2) + ' 元')); } catch {}
        }
      });
    }
  };
  /* ---------- 工具箱扩展 ---------- */
  const _openTools = openTools;
  openTools = function () {
    _openTools();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const add = (label, fn) => { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = label; b.onclick = fn; box.appendChild(b); };
    add('📓 收藏笔记', openNotesF6);
    add('🕰 去年今日', openMemoryF6);
    add('🧾 账单筛选', openBillsF6);
    add('🔊 收款播报开关', () => { const on = localStorage.getItem('xc_pay_voice') === '1'; localStorage.setItem('xc_pay_voice', on ? '0' : '1'); toast('收款语音播报：' + (on ? '已关' : '已开')); });
  };
  async function openNotesF6() {
    const list = await f6('/notes'); if (!list) return;
    openModal(`<h3>📓 收藏笔记</h3>
      ${list.map(n => `<div class="board-item">${n.pinned ? '📌 ' : ''}<b>${esc(n.title || '无标题')}</b><div class="b-meta">${esc((n.content || '').slice(0, 60))}… ${n.tags ? '🏷 ' + esc(n.tags) : ''}</div>
        <button class="ghost small" onclick="editNoteF6(${n.id})">编辑</button> <button class="ghost small" onclick="shareNoteF6(${n.id})">分享链接</button> <button class="ghost small" onclick="delNoteF6(${n.id})">删除</button></div>`).join('') || '<div class="empty-tip">暂无笔记</div>'}
      <div class="field"><input id="ntTitle" placeholder="标题"></div>
      <div class="field"><textarea id="ntContent" rows="3" placeholder="写点什么…支持待办清单：用 [ ] 和 [x] 开头每行一条" style="width:100%;"></textarea></div>
      <div class="field"><input id="ntTags" placeholder="标签，逗号分隔"></div>
      <div class="row"><button class="primary" id="ntAdd">新建笔记</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('ntAdd').onclick = async () => { await f6('/notes', { method: 'POST', body: { title: $('ntTitle').value, content: $('ntContent').value, tags: $('ntTags').value } }); openNotesF6(); };
  }
  window.editNoteF6 = async (id) => {
    const list = await f6('/notes'); const n = (list || []).find(x => x.id === id); if (!n) return;
    const title = await uiPrompt('标题', { def: n.title }); if (title === null) return;
    const content = await uiPrompt('内容', { def: n.content }); if (content === null) return;
    const pinned = await uiConfirm('当前状态：' + (n.pinned ? '已置顶' : '未置顶') + '。要把这篇笔记置顶吗？', { title: '笔记置顶', okText: '📌 置顶', cancelText: '不置顶' });
    await f6('/notes/' + id, { method: 'PUT', body: { title, content, tags: n.tags, pinned } });
    openNotesF6();
  };
  window.delNoteF6 = async (id) => { if (await uiConfirm('删除这篇笔记？')) { await f6('/notes/' + id, { method: 'DELETE' }); openNotesF6(); } };
  window.shareNoteF6 = async (id) => {
    const r = await f6('/notes/' + id + '/share', { method: 'POST', body: {} });
    if (r) await uiShowValue('分享令牌', r.token, { hint: '把令牌发给对方，对方凭令牌查看这篇笔记' });
  };
  async function openMemoryF6() {
    const list = await f6('/memory-today'); if (!list) return;
    openModal(`<h3>🕰 去年今日</h3>${list.map(m => `<div class="board-item">${esc(m.title ? m.title + '：' : '')}${esc(m.content || '')}<div class="b-meta">${new Date(m.created_at).toLocaleDateString('zh-CN')}</div></div>`).join('') || '<div class="empty-tip">往年的今天你还没发过动态</div>'}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  }
  async function openBillsF6() {
    const type = await uiPick({ title: '按类型筛选账单', def: '', options: [
      { value: '', label: '全部类型' }, { value: 'redpacket', label: '🧧 红包' }, { value: 'transfer', label: '💸 转账' },
      { value: 'shop', label: '🛍 商城' }, { value: 'vip', label: '👑 会员' }, { value: 'loan', label: '🏦 贷款' }] });
    if (type === null) return;
    const monthOpts = [{ value: '', label: '不限月份' }];
    for (let i = 0; i < 12; i++) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i);
      monthOpts.push({ value: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'), label: d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月' }); }
    const month = await uiPick({ title: '按月份筛选', def: '', options: monthOpts });
    if (month === null) return;
    const d = await f6('/bills?type=' + encodeURIComponent(type) + '&month=' + encodeURIComponent(month)); if (!d) return;
    openModal(`<h3>🧾 账单筛选</h3><div class="b-meta">收入 ${Y(d.totalIn)} · 支出 ${Y(d.totalOut)} · 共 ${d.rows.length} 条</div>
      <div style="max-height:50vh; overflow-y:auto;">${d.rows.map(t => `<div class="board-item" style="display:flex; justify-content:space-between;"><span>${esc(t.type)}</span><b>${t.amount_cents >= 0 ? '+' : ''}${Y(t.amount_cents)}</b></div>`).join('') || '<div class="empty-tip">暂无</div>'}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  }
  /* ---------- 群待办（群聊工具行） ---------- */
  const _oc6 = openChat;
  openChat = async function (kind, id, name) {
    await _oc6(kind, id, name);
    if (kind === 'group') {
      const bar = document.querySelector('.composer-tools');
      if (bar && !$('btnTodosF6')) {
        const b = document.createElement('button'); b.id = 'btnTodosF6'; b.className = 'ghost small'; b.textContent = '✅ 待办';
        b.onclick = openTodosF6; bar.appendChild(b);
      }
    }
  };
  async function openTodosF6() {
    const list = await f6('/groups/' + currentChat.id + '/todos'); if (!list) return;
    openModal(`<h3>✅ 群待办</h3>
      ${list.map(t => `<div class="board-item"><label style="display:flex; gap:8px; align-items:center;"><input type="checkbox" style="width:auto;" ${t.done_by.includes(me.id) ? 'checked' : ''} onchange="toggleTodoF6(${t.id})"> ${esc(t.title)}</label><div class="b-meta">已完成 ${t.done_by.length} 人</div></div>`).join('') || '<div class="empty-tip">暂无待办</div>'}
      <div class="row"><input id="tdTitle" placeholder="新待办，如：周五前交名单" style="flex:1;"><button class="primary" id="tdAdd">发布</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('tdAdd').onclick = async () => { await f6('/groups/' + currentChat.id + '/todos', { method: 'POST', body: { title: $('tdTitle').value } }); openTodosF6(); };
  }
  window.toggleTodoF6 = async (tid) => { await f6('/groups/' + currentChat.id + '/todos/' + tid + '/toggle', { method: 'POST', body: {} }); };
  /* ---------- 消息操作加：提醒我 / 存笔记 ---------- */
  const _msgAction = msgAction;
  msgAction = async function (act, m, row) {
    if (act === 'remind') {
      const mins = Number(await uiPrompt('多少分钟后提醒你看这条消息？', { def: '30' })); if (!mins) return;
      api('/api/f3/reminders', { method: 'POST', body: { title: '回看消息：' + (m.type === 'text' ? m.content.slice(0, 40) : '[' + m.type + ']'), at: Date.now() + mins * 60000 } })
        .then(() => toast('⏰ 已绑定原消息，到点提醒你')).catch(e => toast(uiErrText38(e)));
      return;
    }
    if (act === 'note') {
      f6('/notes/from-message', { method: 'POST', body: { content: m.type === 'text' ? m.content : '[' + m.type + '] ' + (m.content || ''), title: '聊天收藏' } })
        .then(r => { if (r) toast('📓 已存入收藏笔记'); });
      return;
    }
    return _msgAction(act, m, row);
  };
  /* 在每条消息的操作条里补「提醒 / 存笔记」（在 renderMsg 包装层完成，能拿到消息对象） */
  const _rm6 = renderMsg;
  renderMsg = async function (m) {
    const row = await _rm6(m);
    const acts = row.querySelector && row.querySelector('.msg-actions');
    if (acts && !acts.querySelector('[data-act="remind"]')) {
      const b1 = document.createElement('button'); b1.dataset.act = 'remind'; b1.textContent = '提醒';
      b1.onclick = () => msgAction('remind', m, row);
      const b2 = document.createElement('button'); b2.dataset.act = 'note'; b2.textContent = '存笔记';
      b2.onclick = () => msgAction('note', m, row);
      acts.appendChild(b1); acts.appendChild(b2);
    }
    return row;
  };
  /* 好友标签/备注信息：资料卡注入 */
  const _sp6 = showProfile;
  showProfile = async function (uid) {
    await _sp6(uid);
    const card = $('profileCard'); if (!card || uid === me.id || card.querySelector('.fm-btn')) return;
    const meta = await f6('/friend-meta/' + uid);
    const b = document.createElement('button'); b.className = 'ghost small fm-btn'; b.textContent = '🏷 标签/备注';
    b.onclick = async () => {
      const tags = await uiPrompt('好友标签（逗号分隔，可多个）', { def: meta ? meta.tags : '' }); if (tags === null) return;
      const note = await uiPrompt('备注信息（电话/地址等）', { def: meta ? meta.remark_note : '' }); if (note === null) return;
      await f6('/friend-meta', { method: 'POST', body: { friendId: uid, tags, note } });
      toast('🏷 已保存');
    };
    card.appendChild(b);
    if (meta && (meta.tags || meta.remark_note)) {
      const d = document.createElement('div'); d.className = 'p-line';
      d.textContent = (meta.tags ? '🏷 ' + meta.tags : '') + (meta.remark_note ? ' · 📝 ' + meta.remark_note : '');
      card.appendChild(d);
    }
  };
})();
