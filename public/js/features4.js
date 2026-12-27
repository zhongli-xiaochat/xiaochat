/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 本轮前端：时光胶囊/漂流瓶/悄悄话/友情报告/足迹/故事条/变声/摘要/心情天气/实验室 */
(function () {
  const F4 = '/api/f4';
  async function f4(path, opts) { try { return await api(F4 + path, opts); } catch (e) { toast(uiErrText38(e)); return null; } }
  /* ---------- 时光胶囊气泡 ---------- */
  const _renderMsg = renderMsg;
  renderMsg = async function (m) {
    if (m.type !== 'capsule') return _renderMsg(m);
    const row = document.createElement('div');
    const isMe = m.from_id === me.id;
    row.className = 'msg-row' + (isMe ? ' me' : '');
    row.dataset.mid = m.id;
    const unlockAt = Number(m.extra || 0);
    const locked = !isMe && unlockAt > Date.now();
    const inner = locked
      ? `🔒 <b>时光胶囊</b><br><span class="rp-sub">${new Date(unlockAt).toLocaleString('zh-CN')} 解锁，敬请期待</span>`
      : `💊 <b>时光胶囊</b><br>${esc(m.content)}<br><span class="rp-sub">${new Date(unlockAt).toLocaleString('zh-CN')} 已解锁</span>`;
    row.innerHTML = `<img class="avatar" src="${avatarUrl(isMe ? me.avatar : '', isMe ? me.username : '')}">
      <div class="bubble-wrap"><div class="bubble capsule-b">${inner}</div>
      <div class="msg-meta"><span>${fmtTime(m.created_at)}</span></div></div>`;
    return row;
  };
  /* 聊天页加胶囊 + 变声按钮（进入聊天时注入工具行） */
  const _openChat = openChat;
  openChat = async function (kind, id, name) {
    await _openChat(kind, id, name);
    const bar = document.querySelector('.composer-tools');
    if (bar && !$('btnCapsuleF4')) {
      const b = document.createElement('button');
      b.id = 'btnCapsuleF4'; b.className = 'ghost small'; b.textContent = '胶囊';
      b.onclick = sendCapsule;
      bar.appendChild(b);
      const v = document.createElement('button');
      v.id = 'btnFxF4'; v.className = 'ghost small'; v.textContent = '变声：原声';
      v.onclick = () => { window._voiceFx = ((window._voiceFx || 0) + 1) % 3; v.textContent = '🎭 变声：' + ['原声', '萝莉音', '大叔音'][window._voiceFx]; toast('之后播放的语音会变声'); };
      bar.appendChild(v);
    }
  };
  async function sendCapsule() {
    if (!currentChat || currentChat.kind !== 'private') return toast('时光胶囊只能在好友私聊里发');
    const content = await uiPrompt('写给未来的 TA（到点前对方看不到内容）：'); if (!content) return;
    const hours = Number(await uiPrompt('多少小时后解锁？（测试可填 0.02）', { def: '24' })); if (!hours) return;
    const r = await f4('/capsules/send', { method: 'POST', body: { to: currentChat.id, content, unlockAt: Date.now() + hours * 3600000 } });
    if (r && r.id) { toast('💊 胶囊已埋下，到点自动解锁'); loadHistory(true); }
  }
  /* ---------- 语音变声（改播放速率实现音调变化） ---------- */
  const _playVoice = playVoice;
  playVoice = function (el, url, mid) {
    _playVoice(el, url, mid);
    if (curAudio) curAudio.playbackRate = voiceSpeed * [1, 1.45, 0.72][window._voiceFx || 0];
  };
  /* ---------- 工具箱扩展 ---------- */
  const _openTools = openTools;
  openTools = function () {
    _openTools();
    const box = document.querySelector('#modalBox .row');
    if (!box) return;
    const add = (label, fn) => { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = label; b.onclick = fn; box.appendChild(b); };
    add('🍾 漂流瓶', openBottles);
    add('🤫 匿名悄悄话', openWhispers);
    add('🧪 实验室', openLab);
    add('📊 聊天摘要', chatSummary);
    add('📖 友情报告', friendReport);
  };
  async function openBottles() {
    const mine = await f4('/bottles/mine'); if (!mine) return;
    openModal(`<h3>🍾 漂流瓶</h3>
      <div class="field"><textarea id="btText" rows="2" placeholder="写点什么，扔进大海…" style="width:100%;"></textarea></div>
      <div class="row"><button class="ghost" id="btPick">🎣 捞一个</button><button class="primary" id="btThrow">扔出瓶子</button></div>
      <div id="btResult" style="margin-top:10px;"></div>
      <h4 style="margin:12px 0 6px;">我收到的回信</h4>${(mine.replies || []).map(r => `<div class="board-item">💌 ${esc(r.content)}<div class="b-meta">回应你的瓶子：「${esc((r.bottle_content || '').slice(0, 30))}」</div></div>`).join('') || '<div class="empty-tip">还没有回信</div>'}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('btThrow').onclick = async () => { const r = await f4('/bottles/throw', { method: 'POST', body: { content: $('btText').value } }); if (r) toast('🍾 瓶子漂走了'); };
    $('btPick').onclick = async () => {
      const r = await f4('/bottles/pick', { method: 'POST', body: {} }); if (!r) return;
      $('btResult').innerHTML = r.bottle ? `<div class="board-item">🍾 捞到啦：「${esc(r.bottle.content)}」<div class="row" style="margin-top:6px;"><button class="primary small" id="btReply">回信（匿名）</button></div></div>` : '<div class="empty-tip">海里暂时没瓶子</div>';
      const rb = $('btReply'); if (rb) rb.onclick = async () => { const c = await uiPrompt('写回信（对方不知道你是谁）：'); if (c) { await f4('/bottles/' + r.bottle.id + '/reply', { method: 'POST', body: { content: c } }); toast('💌 回信寄出'); } };
    };
  }
  async function openWhispers() {
    const d = await f4('/whispers'); if (!d) return;
    const opts = ((typeof friendsData !== 'undefined' && friendsData && friendsData.friends) || []).map(f => `<option value="${f.friend_id}">${esc(f.remark || f.username)}</option>`).join('');
    openModal(`<h3>🤫 匿名悄悄话</h3>
      <div class="field"><label>发给好友（对方不知道是你）</label><select id="wpTo">${opts}</select></div>
      <div class="field"><textarea id="wpText" rows="2" placeholder="说句悄悄话…" style="width:100%;"></textarea></div>
      <div class="row"><button class="primary" id="wpSend">匿名发送</button></div>
      <h4 style="margin:12px 0 6px;">我收到的</h4>${(d.inbox || []).map(w => `<div class="board-item">🕵️ 匿名：${esc(w.content)}<div class="row" style="margin-top:5px;"><button class="ghost small" onclick="wpReplyF4(${w.id})">匿名回复</button></div></div>`).join('') || '<div class="empty-tip">暂无</div>'}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('wpSend').onclick = async () => { const r = await f4('/whispers', { method: 'POST', body: { to: Number($('wpTo').value), content: $('wpText').value } }); if (r) { toast('🤫 已匿名送达'); closeModal(); } };
  }
  window.wpReplyF4 = async (id) => { const c = await uiPrompt('匿名回复：'); if (c) { const r = await f4('/whispers/' + id + '/reply', { method: 'POST', body: { content: c } }); if (r) toast('已回复'); } };
  async function openLab() {
    const flags = await f4('/flags/me'); if (!flags) return;
    openModal(`<h3>🧪 实验室（灰度功能）</h3>${(flags || []).map(f => `<div class="board-item">${f.on ? '✅' : '🔒'} ${esc(f.name)}<div class="b-meta">${f.on ? '你已在灰度名单里' : '还没轮到你，管理员可调放量比例'}</div></div>`).join('') || '<div class="empty-tip">管理员还没发布灰度功能</div>'}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  }
  function chatSummary() {
    const rows = [...document.querySelectorAll('#msgList .msg-row')];
    const mine = rows.filter(r => r.classList.contains('me')).length;
    openModal(`<h3>📊 本页聊天摘要</h3><div class="board-item">已加载 ${rows.length} 条 · 我发的 ${mine} 条 · 对方 ${rows.length - mine} 条<br>语音 ${document.querySelectorAll('#msgList .voice-bubble').length} 条 · 图片 ${document.querySelectorAll('#msgList .chat-img').length} 张</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  }
  async function friendReport() {
    if (!currentChat || currentChat.kind !== 'private') return toast('在好友私聊里打开友情报告');
    const r = await f4('/friend-report/' + currentChat.id); if (!r) return;
    openModal(`<h3>📖 友情报告</h3><div class="board-item" style="text-align:center; padding:18px;">🌱 认识 <b style="font-size:20px;">${r.days}</b> 天<br>💬 一共聊了 <b>${r.totalMessages}</b> 条消息<br>🤝 共同群聊 ${r.commonGroups} 个<br><span class="b-meta">第一次聊天：${r.firstChatAt ? new Date(r.firstChatAt).toLocaleDateString('zh-CN') : '—'}</span></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  }
  /* ---------- 发现页故事条 ---------- */
  const _loadDiscover = loadDiscover;
  loadDiscover = async function (reset) {
    await _loadDiscover(reset);
    const box = $('storiesBar'); if (!box) return;
    const stories = await api('/api/moments/stories').catch(() => []);
    box.innerHTML = (stories || []).map(m => `<div class="story-cell"><img src="${avatarUrl(m.avatar, m.username)}"><span>${esc(m.username)}</span></div>`).join('');
    box.style.display = stories && stories.length ? 'flex' : 'none';
  };
  /* ---------- 资料卡：心情天气 + 足迹 ---------- */
  const MOOD_WX = [['开心', '☀️ 晴空万里'], ['难过', '🌧 绵绵细雨'], ['累', '🌫 薄雾'], ['生气', '⛈ 雷阵雨'], ['平静', '🌤 多云转晴'], ['兴奋', '🌈 雨后彩虹'], ['想你', '🌙 星空']];
  const _showProfile = showProfile;
  showProfile = async function (uid) {
    await _showProfile(uid);
    try {
      const u = await api('/api/auth/users/' + uid);
      const card = $('profileCard'); if (!card) return;
      const hit = MOOD_WX.find(([k]) => (u.mood || u.presence_text || '').includes(k));
      let extra = '';
      if (hit) extra += `<div class="p-line">今日心情天气：${hit[1]}</div>`;
      const fp = await f4('/users/' + uid + '/footprints');
      if (fp && fp.length) extra += `<div class="p-line">👣 足迹：${fp.map(esc).join(' · ')}</div>`;
      if (extra) card.insertAdjacentHTML('beforeend', extra);
    } catch {}
  };
})();
