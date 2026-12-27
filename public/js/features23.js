/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 本轮前端：粘贴（图片直发 + 粘贴日志上报）/ 转发（单条·逐条·合并聊天记录）/ 收藏升级 /
   全站时间日期（聊天日期分隔、会话列表时间规则、动态完整时间）。 */
(function () {
  const p2 = n => String(n).padStart(2, '0');
  const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  window.fmtDateTime = ts => { if (!ts) return ''; const d = new Date(ts); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
  window.fmtDay = ts => { const d = new Date(ts); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
  const sameDay = (a, b) => { const x = new Date(a), y = new Date(b); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate(); };
  const isYesterday = ts => sameDay(ts, Date.now() - 86400000);
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  window.fmtFullDayLabel = ts => {
    const d = new Date(ts);
    if (sameDay(ts, Date.now())) return '今天';
    if (isYesterday(ts)) return '昨天';
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}`;
  };
  // 会话列表时间规则：今天 HH:mm / 昨天 / 一周内星期X / 更早 M月d日 / 跨年 yyyy年M月d日
  window.fmtConvTime = ts => {
    if (!ts) return '';
    const d = new Date(ts), now = new Date();
    if (sameDay(ts, Date.now())) return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
    if (isYesterday(ts)) return '昨天';
    if (now - ts < 7 * 86400000) return WEEK[d.getDay()];
    if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  };
  const relTime = ts => {
    const diff = Date.now() - ts;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + '分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + '小时前';
    if (diff < 7 * 86400000) return Math.floor(diff / 86400000) + '天前';
    return '';
  };

  /* ---------- 样式 ---------- */
  const style = document.createElement('style');
  style.textContent = `.date-sep23 { text-align:center; margin:12px auto 4px; } .date-sep23 span { background:rgba(127,140,155,.18); color:var(--muted); font-size:11.5px; padding:3px 10px; border-radius:9px; }
  .chatlog-card { cursor:pointer; min-width:190px; } .chatlog-card .cl-title { font-weight:600; margin-bottom:5px; } .chatlog-card .cl-line { font-size:12.5px; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:230px; } .chatlog-card .cl-foot { border-top:1px solid var(--border); margin-top:6px; padding-top:4px; font-size:11.5px; color:var(--muted); }`;
  document.head.appendChild(style);

  /* ---------- 1. 粘贴：图片直发 + 日志上报 ---------- */
  function reportPaste(text, where) {
    if (!text) return;
    api('/api/f23/paste-log', { method: 'POST', body: { text: String(text).slice(0, 2000), where } }).catch(() => {});
  }
  function pasteImageFile(e) {
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const it of items) { if (it.type && it.type.startsWith('image/')) return it.getAsFile(); }
    return null;
  }
  document.addEventListener('DOMContentLoaded', () => {
    const mi = $('msgInput');
    if (mi) mi.addEventListener('paste', async e => {
      const scene = currentChat ? `chat:${currentChat.kind}:${currentChat.id}` : 'chat';
      const img = pasteImageFile(e);
      const text = e.clipboardData ? e.clipboardData.getData('text') : '';
      if (img) {
        e.preventDefault();
        reportPaste('[图片]', scene);
        try { const c = await compressImage(img); const d = await upload('image', c); sendPayload({ type: 'image', content: d.url }); }
        catch (err) { toast(err.message || '粘贴图片发送失败'); }
      } else if (text) reportPaste(text, scene);
    });
    const mo = $('momentInput');
    if (mo) mo.addEventListener('paste', async e => {
      const img = pasteImageFile(e);
      const text = e.clipboardData ? e.clipboardData.getData('text') : '';
      if (img) {
        e.preventDefault();
        reportPaste('[图片]', 'moment');
        try { const c = await compressImage(img); const d = await upload('image', c); momentMedia.images.push(d.url); renderMomentMedia(); toast('粘贴的图片已加入附件'); }
        catch (err) { toast(err.message || '粘贴图片失败'); }
      } else if (text) reportPaste(text, 'moment');
    });
    // 多选栏补「逐条转发 / 合并转发」
    const mb = $('multiBar');
    if (mb && !$('multiFwdBtns')) {
      const wrap = document.createElement('span');
      wrap.id = 'multiFwdBtns';
      wrap.innerHTML = '<button class="ghost small" onclick="multiForward23(\'each\')">逐条转发</button> <button class="ghost small" onclick="multiForward23(\'merge\')">合并转发</button>';
      mb.insertBefore(wrap, mb.lastElementChild);
    }
  });

  /* ---------- 4a. 聊天日期分隔条 ---------- */
  const msgTimes = {};
  let decorating = false;
  function decorateChat() {
    const box = $('msgList');
    if (!box || decorating) return;
    decorating = true;
    try {
      box.querySelectorAll('.date-sep23').forEach(el => el.remove());
      let prevTs = 0, prevDayKey = '';
      [...box.children].forEach(el => {
        const mid = el.dataset && el.dataset.mid;
        if (!mid) return;
        const ts = msgTimes[mid];
        if (!ts) return;
        const dayKey = fmtDay(ts);
        let label = '';
        if (dayKey !== prevDayKey) label = fmtFullDayLabel(ts) + ' ' + p2(new Date(ts).getHours()) + ':' + p2(new Date(ts).getMinutes());
        else if (prevTs && ts - prevTs > 5 * 60000) label = p2(new Date(ts).getHours()) + ':' + p2(new Date(ts).getMinutes());
        if (label) {
          const sep = document.createElement('div');
          sep.className = 'date-sep23';
          sep.innerHTML = `<span>${label}</span>`;
          box.insertBefore(sep, el);
        }
        prevTs = ts; prevDayKey = dayKey;
      });
    } catch {} finally { decorating = false; }
  }
  let decoTimer = null;
  document.addEventListener('DOMContentLoaded', () => {
    const box = $('msgList');
    if (box) new MutationObserver(() => { if (decorating) return; clearTimeout(decoTimer); decoTimer = setTimeout(decorateChat, 60); }).observe(box, { childList: true });
  });

  /* ---------- 2. 转发 ---------- */
  window.pickForwardTarget = cb => {
    const list = (conversations || []).map(c => `<button class="ghost" style="display:block; width:100%; text-align:left; margin:4px 0;" data-xcarg1="${esc(c.kind)}" onclick="window._fwdPick(this.dataset.xcarg1, ${c.id})">${c.kind === 'group' ? '👥 ' : '👤 '}${esc(c.name || '')}</button>`).join('');
    openModal(`<h3>转发到</h3><div style="max-height:46vh; overflow:auto;">${list || '<p class="b-meta">暂无会话</p>'}</div><div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>`);
    window._fwdPick = (kind, id) => { closeModal(); cb(kind, id); };
  };
  window.forwardMsg = function (m) {
    pickForwardTarget(async (tk, tid) => {
      try { await api('/api/f23/forward', { method: 'POST', body: { kind: currentChat.kind, ids: [m.id], targetKind: tk, targetId: tid, mode: 'each' } }); toast('已转发 ↪'); }
      catch (e) { toast(uiErrText38(e)); }
    });
  };
  window.multiForward23 = function (mode) {
    const ids = [...multiSet.keys()];
    if (!ids.length) return toast('先勾选消息');
    pickForwardTarget(async (tk, tid) => {
      try {
        const r = await api('/api/f23/forward', { method: 'POST', body: { kind: currentChat.kind, ids, targetKind: tk, targetId: tid, mode } });
        toast(mode === 'merge' ? '已合并转发 ↪' : `已逐条转发 ${r.sent} 条 ↪`);
        exitMulti();
      } catch (e) { toast(uiErrText38(e)); }
    });
  };
  window.openChatlog23 = function (m) {
    let items = [];
    try { items = JSON.parse(m.extra || '{}').items || []; } catch {}
    openModal(`<h3>💬 聊天记录</h3><div style="max-height:55vh; overflow:auto;">
      ${items.map(i => `<div class="board-item"><b>${esc(i.from_name || '')}</b> <span class="b-meta">${fmtDateTime(i.created_at)}</span><div>${i.type === 'image' ? `<img src="${esc(i.content)}" style="max-width:200px; border-radius:8px;">` : i.type === 'video' ? `<video controls src="${esc(i.content)}" style="max-width:240px;"></video>` : esc(i.type === 'text' ? (i.content || '') : (i.summary || ''))}</div></div>`).join('') || '<p class="b-meta">记录为空</p>'}
      </div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };

  /* renderMsg 包装：记录时间 + 聊天记录卡片渲染 */
  const _rm23 = renderMsg;
  renderMsg = async function (m) {
    if (m && m.id && m.created_at) msgTimes[m.id] = m.created_at;
    if (m && m.type === 'chatlog' && !m.recalled) {
      const isMe = m.from_id === me.id;
      let items = [];
      try { items = JSON.parse(m.extra || '{}').items || []; } catch {}
      const row = document.createElement('div');
      row.className = 'msg-row' + (isMe ? ' me' : '');
      row.dataset.mid = m.id;
      let senderName = '', senderAvatar = me.avatar;
      if (!isMe) { const u = await getUserCard(m.from_id).catch(() => null); senderName = u ? u.username : ''; senderAvatar = u ? u.avatar : null; }
      row.innerHTML = `<img class="avatar" src="${avatarUrl(isMe ? me.avatar : senderAvatar, isMe ? me.username : senderName)}">
        <div class="bubble-wrap">
          ${senderName && currentChat && currentChat.kind === 'group' ? `<div class="sender-name">${esc(senderName)}</div>` : ''}
          <div class="bubble"><div class="chatlog-card" onclick="openChatlog23(window._chatlogCache[${m.id}])">
            <div class="cl-title">${esc(m.content || '聊天记录')}</div>
            ${items.slice(0, 3).map(i => `<div class="cl-line">${esc(i.from_name || '')}：${esc(i.summary || '')}</div>`).join('')}
            <div class="cl-foot">聊天记录 · 共 ${items.length} 条</div></div></div>
          <div class="msg-meta"><span>${fmtTime(m.created_at)}</span></div>
          <div class="msg-actions"><button data-act="fav">收藏</button><button data-act="forward">转发</button><button data-act="multi">多选</button>${isMe ? '<button data-act="recall">撤回</button>' : ''}</div>
        </div>`;
      window._chatlogCache = window._chatlogCache || {};
      window._chatlogCache[m.id] = m;
      row.querySelectorAll('.msg-actions button').forEach(b => b.onclick = () => msgAction(b.dataset.act, m, row));
      return row;
    }
    return _rm23(m);
  };

  /* 收藏：闪照拦截（前端先拦，后端也拦） */
  const _ma23 = msgAction;
  msgAction = function (act, m, row) {
    if (act === 'fav' && m && m.type === 'flash') { toast('闪照不能收藏 📸'); return; }
    return _ma23(act, m, row);
  };

  /* ---------- 4b. 会话列表时间规则 ---------- */
  const _rsl23 = renderSideList;
  renderSideList = function () {
    _rsl23();
    try {
      document.querySelectorAll('#sideList .list-item[data-kind][data-id]').forEach(item => {
        const c = (conversations || []).find(x => x.kind === item.dataset.kind && x.id === Number(item.dataset.id));
        const t = item.querySelector('.time');
        if (c && t && c.last_time) t.textContent = fmtConvTime(c.last_time);
      });
    } catch {}
  };

  /* ---------- 4c. 动态完整时间 ---------- */
  const _mh23 = momentHtml;
  momentHtml = function (m) {
    const html = _mh23(m);
    try {
      const rel = relTime(m.created_at);
      return html.replace(fmtTime(m.created_at), fmtDateTime(m.created_at).slice(0, 16) + (rel ? ' · ' + rel : ''));
    } catch { return html; }
  };

  /* ---------- 动态转发给好友（复用 /api/share-moment，改用好友选择器） ---------- */
  window.shareMomentToChat = function (mid) {
    const friends = (friendsData && friendsData.friends) || [];
    if (!friends.length) return toast('暂无好友可分享');
    openModal(`<h3>转发给好友</h3><div style="max-height:46vh; overflow:auto;">${friends.map(f => `<button class="ghost" style="display:block; width:100%; text-align:left; margin:4px 0;" onclick="window._sharePick(${f.friend_id}, ${mid})">👤 ${esc(f.remark || f.username)}</button>`).join('')}</div><div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>`);
    window._sharePick = async (fid, id) => {
      closeModal();
      try { await api('/api/share-moment', { method: 'POST', body: { to: fid, momentId: id } }); toast('已转发给好友 📤'); }
      catch (e) { toast(uiErrText38(e)); }
    };
  };

  /* ---------- 3. 收藏页升级：分类 + 搜索 + 转发 + 跳回原会话 ---------- */
  let favFilter = { type: 'all', keyword: '' };
  window._favMap = {};
  window.loadFavorites = async function () {
    const page = $('pageFavorites');
    if (page && !$('favFilterBar')) {
      const bar = document.createElement('div');
      bar.id = 'favFilterBar';
      bar.style.cssText = 'display:flex; gap:8px; margin:10px 0; flex-wrap:wrap;';
      bar.innerHTML = `<select id="favTypeSel" style="padding:7px; border-radius:9px;">
          <option value="all">全部分类</option><option value="text">💬 文本</option><option value="image">🖼 图片</option>
          <option value="video">🎬 视频</option><option value="audio">🎙 语音</option><option value="file">📎 文件</option><option value="moment">🌍 动态</option></select>
        <input id="favKw" placeholder="搜索收藏内容…" style="flex:1; min-width:140px; padding:7px 10px; border-radius:9px;">
        <button class="ghost small" id="favSearchBtn">搜索</button>`;
      $('favList').before(bar);
      $('favTypeSel').onchange = () => { favFilter.type = $('favTypeSel').value; loadFavorites(); };
      $('favSearchBtn').onclick = () => { favFilter.keyword = $('favKw').value.trim(); loadFavorites(); };
      $('favKw').addEventListener('keydown', e => { if (e.key === 'Enter') { favFilter.keyword = e.target.value.trim(); loadFavorites(); } });
    }
    const qs = `?type=${encodeURIComponent(favFilter.type)}&keyword=${encodeURIComponent(favFilter.keyword)}`;
    const list = await api('/api/favorites' + qs);
    window._favMap = {};
    $('favList').innerHTML = list.map(f => {
      window._favMap[f.id] = f;
      const s = f.snapshot || {};
      let body = '';
      if (s.type === 'image') body = `<img src="${esc(s.content)}" style="max-width:200px; border-radius:8px;">`;
      else if (s.type === 'video') body = `<video controls src="${esc(s.content)}" style="max-width:260px;"></video>`;
      else if (s.type === 'audio') body = `<div class="voice-bubble" style="width:120px" data-xcarg1="${esc(s.content)}" onclick="playVoice(this, this.dataset.xcarg1, 0)"><span class="v-ico">📢</span><span class="v-sec">语音</span></div>`;
      else if (s.type === 'file') body = `📎 ${esc(s.file_name || '文件')}`;
      else if (s.type === 'moment') body = esc(s.content) + (s.images && s.images.length ? `<div class="moment-imgs">${s.images.map(u => `<img src="${esc(u)}">`).join('')}</div>` : '');
      else body = esc(s.content);
      const src = f.kind === 'moment' ? '动态' : f.kind === 'group' ? `群聊${s.group_name ? '「' + esc(s.group_name) + '」' : ''}` : `私聊${s.peer_name ? ' · ' + esc(s.peer_name) : ''}`;
      return `<div class="fav-card"><div style="font-size:12px; color:var(--muted)">${src}${s.from_name ? ' · ' + esc(s.from_name) : ''} · 收藏于 ${fmtDateTime(f.created_at)}</div>
        <div style="margin-top:6px;">${body}</div>
        <div style="margin-top:8px; display:flex; gap:6px;">
          <button class="ghost small" onclick="favForward23(${f.id})">↪ 转发</button>
          <button class="ghost small" onclick="favJump23(${f.id})">↩ 跳回原会话</button>
          <button class="ghost small" onclick="unfav(${f.id})">取消收藏</button>
        </div></div>`;
    }).join('') || '<div class="empty-tip xc-empty-state"><b>暂无收藏</b><span>在消息上长按点「收藏」，重要内容会出现在这里</span></div>';
  };
  window.favForward23 = function (fid) {
    const f = window._favMap[fid];
    if (!f) return;
    const s = f.snapshot || {};
    pickForwardTarget(async (tk, tid) => {
      if (f.kind === 'moment') {
        if (tk !== 'private') return toast('动态只能转发给好友私聊');
        try { await api('/api/share-moment', { method: 'POST', body: { to: tid, momentId: f.ref_id } }); toast('已转发 📤'); }
        catch (e) { toast(uiErrText38(e)); }
        return;
      }
      try {
        await api('/api/f23/forward', { method: 'POST', body: { kind: f.kind, ids: [f.ref_id], targetKind: tk, targetId: tid, mode: 'each' } });
        toast('已转发 ↪');
      } catch (e) {
        // 原消息已被删除：用收藏快照兜底发送
        try {
          if (tk === 'private') socket.emit('private:send', { to: tid, type: s.type, content: s.content, fileName: s.file_name });
          else socket.emit('group:send', { groupId: tid, type: s.type, content: s.content, fileName: s.file_name });
          toast('原消息已删除，已用收藏快照转发 ↪');
        } catch { toast(uiErrText38(e)); }
      }
    });
  };
  window.favJump23 = function (fid) {
    const f = window._favMap[fid];
    if (!f) return;
    const s = f.snapshot || {};
    if (f.kind === 'moment') { switchNav('moments'); return; }
    if (f.kind === 'group' && s.group_id) { openChat('group', s.group_id); return; }
    if (f.kind === 'private' && s.peer_id) { openChat('private', s.peer_id); return; }
    toast('原会话信息不完整，无法跳转');
  };
})();
