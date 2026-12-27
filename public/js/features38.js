/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 第 16 轮 features38：群资料/设置页（覆盖 app.js 的 showGroupInfo，做成群枢纽页）
   - 数据主走新接口 /api/f38/groups/:id/hub（并行开发中），失败时自动降级到旧 /api/groups/:id 渲染基础版
   - 本文件在 bundle ORDER 末尾、app.js 之后加载，可安全覆盖全局函数（showGroupInfo / openChat 包装）
   工具入口核查结论（grep 实证）：
   - 群投票：app.js 全局 createPoll(gid) / renderPolls(gid, el) —— 直接调用
   - 群相册：GET /api/albums 返回 {mine, groupAlbums}，卡片走全局 viewAlbum(id,name,inPage) —— 直接调用
   - 群文件：openGroupFiles 由 app.js 全局提供（v1.15 接通，此前恒走「即将上线」假兜底）
   - 群接龙：features5 的 openSolitaireF5 是 IIFE 闭包私有函数（仅 window.solJoinF5 暴露）—— 兜底点聊天工具栏 #btnSolitaireF5，再不行 toast
   - 群待办：features6 的 openTodosF6 同为闭包私有 —— 兜底点 #btnTodosF6，再不行 toast
   - 群打卡：全站无群打卡 UI 入口（只有 features20 情侣打卡 / features26 位置签到，均非群打卡）—— toast 兜底
   - 群直播：features27 的 window.openLiveList27（直播广场）—— 直接调用
   - 群背景：window.openChatBg16 由 features36 提供（未就绪时兜底点 app.js 的 #btnChatBg）
   - 举报：POST /api/reports {targetType:'group', targetId, reason}（app.js 既有口径） */
(function () {
  'use strict';
  const style = document.createElement('style');
  style.textContent = `
  .f38-head{display:flex;gap:14px;align-items:center;margin-bottom:6px}
  .f38-head img{width:64px;height:64px;border-radius:16px;object-fit:cover;flex:none}
  .f38-head .nm{font-size:18px;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
  .f38-head .meta{font-size:12.5px;color:var(--muted);margin-top:3px;line-height:1.6}
  .f38-intro{font-size:13.5px;line-height:1.65;margin:8px 0 2px;white-space:pre-wrap;word-break:break-word}
  .f38-sec{font-size:15px;font-weight:700;margin:18px 0 8px;display:flex;align-items:center;gap:8px}
  .f38-sec .more{margin-left:auto;font-weight:400}
  .gold-chip{display:inline-flex;align-items:center;font-size:10px;font-weight:700;color:#8a6414;background:linear-gradient(135deg,#f7e08a,#e9c44c 55%,#caa12e);border-radius:999px;padding:1px 7px;line-height:1.6;vertical-align:.12em}
  .f38-chip{display:inline-flex;align-items:center;font-size:10px;font-weight:600;border-radius:999px;padding:1px 7px;line-height:1.6;vertical-align:.12em}
  .f38-chip.owner{color:#b8860b;background:rgba(212,175,55,.16);border:1px solid rgba(212,175,55,.55)}
  .f38-chip.admin{color:#1f66d1;background:rgba(31,102,209,.1);border:1px solid rgba(31,102,209,.4)}
  .f38-title{font-size:10.5px;border-radius:6px;padding:1px 6px;background:var(--panel2,#eef0f4);color:var(--muted);vertical-align:.12em}
  .f38-title.gold{color:#8a6414;background:linear-gradient(135deg,rgba(247,224,138,.55),rgba(233,196,76,.4));border:1px solid rgba(202,161,46,.6);font-weight:700}
  .f38-tools{display:flex;gap:10px;overflow-x:auto;padding:4px 2px 10px;scrollbar-width:none}
  .f38-tools::-webkit-scrollbar{display:none}
  .f38-tool{flex:none;width:64px;text-align:center;cursor:pointer;background:none;border:none;padding:0;color:var(--text)}
  .f38-tool .ic{width:46px;height:46px;margin:0 auto 4px;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:21px;background:color-mix(in srgb, var(--panel2,#eef0f4) 70%, transparent);border:1px solid var(--border,#e6e8ee)}
  .f38-tool .lb{font-size:11.5px;color:var(--muted)}
  .f38-tool:active .ic{transform:scale(.94)}
  .f38-ann{border:1px solid var(--border,#e6e8ee);border-radius:12px;padding:10px 12px;margin-bottom:8px;background:color-mix(in srgb, var(--panel,#fff) 60%, transparent)}
  .f38-ann .ct{font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:break-word}
  .f38-ann .tm{font-size:11.5px;color:var(--muted);margin-top:4px;display:flex;gap:8px;align-items:center}
  .f38-mrow{display:flex;align-items:center;gap:10px;padding:8px 2px;border-bottom:1px solid color-mix(in srgb, var(--border,#e6e8ee) 55%, transparent)}
  .f38-mrow:last-child{border-bottom:none}
  .f38-mrow img{width:40px;height:40px;border-radius:50%;object-fit:cover;flex:none;cursor:pointer}
  .f38-mrow .grow{flex:1;min-width:0}
  .f38-mrow .nm{font-size:14.5px;font-weight:600;display:flex;align-items:center;gap:5px;flex-wrap:wrap}
  .f38-mrow .sub{font-size:11.5px;color:var(--muted);margin-top:1px}
  .f38-setrow{display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid color-mix(in srgb, var(--border,#e6e8ee) 55%, transparent);font-size:14px}
  .f38-setrow:last-child{border-bottom:none}
  .f38-setrow .grow{flex:1}
  .f38-setrow .hint{font-size:11.5px;color:var(--muted);margin-top:2px;line-height:1.5}
  .f38-banner{border:1px solid rgba(212,175,55,.6);background:linear-gradient(135deg,rgba(247,224,138,.25),rgba(233,196,76,.12));border-radius:12px;padding:10px 12px;margin-bottom:12px;font-size:13.5px;line-height:1.6}
  .f38-qr{text-align:center;padding:8px 0}
  .f38-qr img{width:210px;height:210px;border-radius:12px;border:1px solid var(--border,#e6e8ee)}
  .f38-kwrow{display:flex;gap:6px;margin-bottom:6px}
  .f38-kwrow input{flex:1;min-width:0}
  .sys-gold38{background:linear-gradient(90deg,#a87f1e,#d4af37 40%,#f3d97b 55%,#d4af37 70%,#a87f1e);-webkit-background-clip:text;background-clip:text;color:transparent !important;font-weight:700;text-shadow:0 0 14px rgba(212,175,55,.25)}
  `;
  document.head.appendChild(style);

  const F38 = '/api/f38/groups/';
  let HUB = null, GID = null, MEMBER_Q = '';
  const cert38 = (input, size) => { try { return typeof window.certBadgeHtml === 'function' ? window.certBadgeHtml(input, size || 'xs') : ''; } catch { return ''; } };
  const goldChip = '<span class="gold-chip">SVIP</span>';
  const fmt38 = ts => { try { return typeof fmtTime === 'function' ? fmtTime(ts) : new Date(ts).toLocaleString(); } catch { return ''; } };
  // 免打扰起止：后端存分钟整数，time 输入框要 "HH:MM"
  const minToHHMM38 = (v, dft) => {
    if (v == null || v === '') return dft;
    if (typeof v === 'string' && v.includes(':')) return v;
    const n = Number(v); if (!Number.isFinite(n)) return dft;
    return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  };
  const isOff = m => !!(m && (m.official || (Array.isArray(m.badges) && m.badges.length)));
  const dispName = m => (m.nickname && String(m.nickname).trim()) || m.username || ('用户' + m.user_id);

  /* ---------- hub 加载：新接口优先，失败降级旧接口 ---------- */
  async function loadHub(gid) {
    try {
      const h = await api(F38 + gid + '/hub');
      if (h && h.group) return h;
      throw new Error('bad hub');
    } catch (e) {
      const d = await api('/api/groups/' + gid);
      const g = d.group || {};
      return {
        group: { id: g.id, name: g.name, avatar: g.avatar || '', intro: '', member_count: (d.members || []).length, level: g.level || 1, mute_all: g.mute_all ? 1 : 0, join_mode: g.join_mode || 'approve', perm_upload: 1, perm_invite: 1, qr_token: '', qr_expires: 0, transfer_to: 0, official: g.official || 0 },
        members: (d.members || []).map(m => ({ user_id: m.user_id, role: m.role, username: m.username, avatar: m.avatar, nickname: '', title: '', title_gold: 0, muted: m.muted ? 1 : 0, mute_until: 0, vip_level: m.vip_level || 0, official: m.official || 0 })),
        my: { role: d.myRole ? d.myRole.role : 'member', nickname: '', dnd_mode: 'off', dnd_start: '', dnd_end: '', block_atall: 0, hide_preview: 0, sound: '' },
        announcements: g.announcement ? [{ id: 0, content: g.announcement, popup: 0, created_by: 0, created_at: g.created_at || Date.now() }] : [],
        robot: { on: 0, welcome: '', keywords: [] },
        _degraded: true
      };
    }
  }

  /* ---------- 主页面 ---------- */
  showGroupInfo = async function (gid) {
    GID = gid; MEMBER_Q = '';
    let hub;
    try { hub = await loadHub(gid); } catch (e) { toast(e.message || '加载群资料失败'); return; }
    HUB = hub;
    if (currentChat && currentChat.kind === 'group' && Number(currentChat.id) === Number(gid)) {
      const ow = hub.members.find(m => m.role === 'owner');
      window._hubOwnerVip = ow ? (ow.vip_level || 0) : 0;
    }
    renderHub();
  };

  function renderHub() {
    const hub = HUB, gid = GID, g = hub.group, my = hub.my || {};
    const myRole = my.role || 'member';
    const canManage = myRole === 'owner' || myRole === 'admin';
    const isOwner = myRole === 'owner';
    const anns = hub.announcements || [];
    const latest = anns[0];
    const kwList = normKw(hub.robot);
    const transferBanner = Number(g.transfer_to) === Number(me.id)
      ? `<div class="f38-banner">👑 群主想把本群转让给你，接受后你将成为新群主。
           <div class="m-row" style="justify-content:flex-start;margin-top:6px;">
             <button class="primary small" id="f38TrAccept">接受转让</button>
             <button class="ghost small" id="f38TrReject">拒绝</button></div></div>` : '';
    openModal(`
    ${transferBanner}
    <div class="f38-head">
      <img src="${avatarUrl(g.avatar, g.name)}" alt="">
      <div class="grow" style="flex:1;min-width:0;">
        <div class="nm">${esc(g.name || '群聊')} ${g.official ? cert38({ official: 1 }, 'md') : ''}</div>
        <div class="meta">群号：${g.id} · Lv.${g.level || 1} · ${g.member_count != null ? g.member_count : hub.members.length} 位成员</div>
      </div>
      ${canManage ? '<button class="ghost small" id="f38EditProfile">编辑资料</button>' : ''}
    </div>
    ${g.intro ? `<div class="f38-intro">${esc(g.intro)}</div>` : '<div class="f38-intro" style="color:var(--muted);">暂无群简介</div>'}
    <div id="f38EditBox"></div>

    <div class="f38-sec">📢 群公告</div>
    ${latest ? `<div class="f38-ann"><div class="ct">${esc(latest.content)}</div><div class="tm"><span>${fmt38(latest.created_at)}</span>${latest.popup ? '<span class="f38-chip admin">弹窗提醒</span>' : ''}${canManage && latest.id ? `<button class="ghost small" style="margin-left:auto;" onclick="f38DelAnn(${latest.id})">删除</button>` : ''}</div></div>` : '<div class="preview">暂无公告</div>'}
    ${anns.length > 1 ? `<div>${anns.slice(1).map(a => annHtml(a, canManage)).join('')}</div>` : ''}
    ${canManage ? `<textarea id="f38AnnText" rows="2" style="width:100%" placeholder="发布新公告…"></textarea>
      <div class="m-row" style="justify-content:flex-start;">
        <label class="check-row" style="font-size:13px;"><input type="checkbox" id="f38AnnPopup" class="ios-sw"> 弹窗提醒成员</label>
        <button class="primary small" id="f38AnnPub">发布公告</button></div>` : ''}

    <div class="f38-sec">👥 成员 <span class="preview">${hub.members.length} 人</span>
      ${(g.perm_invite || canManage) ? '<button class="ghost small more" id="f38Invite">邀请成员</button>' : ''}</div>
    <input id="f38MemSearch" placeholder="搜索成员昵称 / 群名片 / 头衔" style="width:100%" value="${esc(MEMBER_Q)}">
    <div id="f38MemList" style="margin-top:6px;">${memberListHtml()}</div>

    <div class="f38-sec">群工具</div>
    <div class="f38-tools">
      ${toolBtn(ic20('chart', 22), '群投票', 'poll')}${toolBtn(ic20('image', 22), '群相册', 'album')}${toolBtn(ic20('folder', 22), '群文件', 'files')}
      ${toolBtn(ic20('link', 22), '群接龙', 'solitaire')}${toolBtn(ic20('check', 22), '群打卡', 'checkin')}${toolBtn(ic20('list', 22), '群待办', 'todos')}
      ${toolBtn(ic20('chat', 22), '群话题', 'topics')}${toolBtn(ic20('star', 22), '群收藏', 'favs')}${toolBtn(ic20('tv', 22), '群直播', 'live')}
    </div>

    <div class="f38-sec">🎨 群外观与我的名片</div>
    <div class="f38-setrow"><div class="grow">聊天背景<div class="hint">为当前群单独设置背景图</div></div><button class="ghost small" id="f38ChatBg">去设置</button></div>
    <div class="f38-setrow"><div class="grow">我的群名片</div><input id="f38MyNick" value="${esc(my.nickname || '')}" placeholder="在本群显示的昵称" style="flex:1;max-width:180px;"><button class="primary small" id="f38MyNickSave">保存</button></div>

    <div class="f38-sec">🔔 我的通知设置</div>
    <div class="f38-setrow"><div class="grow">消息免打扰</div>
      <label style="font-size:13px;"><input type="radio" name="f38dnd" value="off" ${!my.dnd_mode || my.dnd_mode === 'off' ? 'checked' : ''} style="width:auto;"> 正常</label>
      <label style="font-size:13px;"><input type="radio" name="f38dnd" value="atonly" ${my.dnd_mode === 'atonly' ? 'checked' : ''} style="width:auto;"> 只接收@我</label>
      <label style="font-size:13px;"><input type="radio" name="f38dnd" value="scheduled" ${my.dnd_mode === 'scheduled' ? 'checked' : ''} style="width:auto;"> 定时</label></div>
    <div class="f38-setrow"><div class="grow">定时免打扰时段</div>
      <input type="time" id="f38DndStart" value="${esc(minToHHMM38(my.dnd_start, '22:00'))}"> – <input type="time" id="f38DndEnd" value="${esc(minToHHMM38(my.dnd_end, '08:00'))}"></div>
    <div class="f38-setrow"><div class="grow">屏蔽 @全体消息提醒</div><input type="checkbox" id="f38BlockAtall" class="ios-sw" ${my.block_atall ? 'checked' : ''}></div>
    <div class="f38-setrow"><div class="grow">不展示消息预览<div class="hint">通知与列表中隐藏消息内容</div></div><input type="checkbox" id="f38HidePreview" class="ios-sw" ${my.hide_preview ? 'checked' : ''}></div>
    <div class="f38-setrow"><div class="grow">群提示音<div class="hint">实际响铃取决于手机系统通知设置</div></div>
      <select id="f38Sound">
        <option value="" ${!my.sound ? 'selected' : ''}>跟随系统</option>
        <option value="ding" ${my.sound === 'ding' ? 'selected' : ''}>叮咚</option>
        <option value="water" ${my.sound === 'water' ? 'selected' : ''}>水滴</option>
        <option value="bell" ${my.sound === 'bell' ? 'selected' : ''}>铃声</option>
        <option value="none" ${my.sound === 'none' ? 'selected' : ''}>静音</option>
      </select></div>
    <div class="m-row" style="justify-content:flex-start;"><button class="primary small" id="f38SaveMe">保存我的设置</button></div>

    ${isOwner ? `
    <div class="f38-sec">🛡 权限管理</div>
    <div class="f38-setrow"><div class="grow">全员禁言</div><input type="checkbox" id="f38MuteAll" class="ios-sw" ${g.mute_all ? 'checked' : ''}></div>
    <div class="f38-setrow"><div class="grow">普通成员可上传文件 / 图片</div><input type="checkbox" id="f38PermUpload" class="ios-sw" ${g.perm_upload ? 'checked' : ''}></div>
    <div class="f38-setrow"><div class="grow">普通成员可邀请好友入群</div><input type="checkbox" id="f38PermInvite" class="ios-sw" ${g.perm_invite ? 'checked' : ''}></div>
    <div class="f38-setrow"><div class="grow">入群方式</div>
      <select id="f38JoinMode"><option value="approve" ${g.join_mode === 'approve' ? 'selected' : ''}>需审批</option><option value="open" ${g.join_mode === 'open' ? 'selected' : ''}>直接入群</option></select>
      <button class="ghost small" id="f38Reqs">入群申请</button></div>` : ''}

    ${canManage ? `
    <div class="f38-sec">🤖 群机器人</div>
    <div class="f38-setrow"><div class="grow">开启机器人<div class="hint">自动欢迎新成员、关键词自动回复</div></div><input type="checkbox" id="f38RobotOn" class="ios-sw" ${hub.robot && hub.robot.on ? 'checked' : ''}></div>
    <textarea id="f38RobotWelcome" rows="2" style="width:100%" placeholder="新成员欢迎语，如：欢迎加入本群 🎉">${esc((hub.robot && hub.robot.welcome) || '')}</textarea>
    <div style="font-size:13px;margin:8px 0 4px;">关键词自动回复（消息含左词 → 回复右词）</div>
    <div id="f38KwList">${kwList.map((r, i) => kwRowHtml(r)).join('')}</div>
    <div class="m-row" style="justify-content:flex-start;"><button class="ghost small" id="f38KwAdd">＋ 添加规则</button><button class="primary small" id="f38RobotSave">保存机器人设置</button></div>

    <div class="f38-sec">🔗 群二维码</div>
    <div class="f38-qr" id="f38QrBox">${qrHtml(g)}</div>
    <div class="m-row"><span style="font-size:13px;">有效期</span>
      <select id="f38QrDays"><option value="1">1 天</option><option value="7" selected>7 天</option><option value="30">30 天</option></select>
      <button class="ghost small" id="f38QrGen">重新生成</button></div>` : `
    <div class="f38-sec">🔗 群号</div><div class="preview">把群号 <b>${g.id}</b> 发给好友，即可申请入群。</div>`}

    <div class="f38-sec" style="color:var(--badge);">⚠️ 危险区</div>
    <div class="m-row" style="justify-content:flex-start;flex-wrap:wrap;">
      ${isOwner ? '<button class="ghost small" id="f38Transfer">转让群主</button>' : ''}
      <button class="ghost small" id="f38Report">举报群聊</button>
      ${isOwner ? '<button class="ghost small" style="color:var(--badge)" id="f38Dissolve">解散群聊</button>' : '<button class="ghost small" style="color:var(--badge)" id="f38Quit">退出群聊</button>'}
      <button class="ghost" onclick="closeModal()">关闭</button>
    </div>`);
    bindHub();
  }

  function annHtml(a, canManage, hideDel) {
    return `<div class="f38-ann"><div class="ct">${esc(a.content)}</div>
      <div class="tm"><span>${fmt38(a.created_at)}</span>${a.popup ? '<span class="f38-chip admin">弹窗提醒</span>' : ''}
      ${canManage && a.id && !hideDel ? `<button class="ghost small" style="margin-left:auto;" onclick="f38DelAnn(${a.id})">删除</button>` : ''}</div></div>`;
  }
  window.f38DelAnn = async aid => {
    if (!await uiConfirm('删除这条公告？')) return;
    try { await api(F38 + GID + '/announcements/' + aid, { method: 'DELETE' }); toast('已删除'); showGroupInfo(GID); }
    catch (e) { toast(uiErrText38(e)); }
  };

  function memberListHtml() {
    const hub = HUB, myRole = (hub.my || {}).role || 'member';
    const q = MEMBER_Q.trim().toLowerCase();
    const list = hub.members.filter(m => !q || dispName(m).toLowerCase().includes(q) || (m.username || '').toLowerCase().includes(q) || (m.title || '').toLowerCase().includes(q));
    if (!list.length) return '<div class="preview">没有匹配的成员</div>';
    return list.map(m => {
      const chips = [
        m.role === 'owner' ? '<span class="f38-chip owner">群主</span>' : m.role === 'admin' ? '<span class="f38-chip admin">管理员</span>' : '',
        m.title ? `<span class="f38-title${m.title_gold ? ' gold' : ''}">${esc(m.title)}</span>` : '',
        (m.vip_level || 0) >= 2 ? goldChip : '',
        isOff(m) ? cert38(m, 'xs') : ''
      ].join(' ');
      const muted = m.muted || (m.mute_until && Number(m.mute_until) > Date.now());
      const canAct = m.user_id !== me.id && ((myRole === 'owner' && m.role !== 'owner') || (myRole === 'admin' && m.role === 'member'));
      return `<div class="f38-mrow">
        <img src="${avatarUrl(m.avatar, m.username)}" onclick="closeModal(); showProfile(${m.user_id})">
        <div class="grow"><div class="nm">${esc(dispName(m))} ${chips}</div>
        <div class="sub">@${esc(m.username || '')}${muted ? ' · 🔇 禁言中' : ''}</div></div>
        ${canAct ? `<button class="ghost small" onclick="f38MemberMenu(${m.user_id})">管理</button>` : ''}
        <button class="ghost small" onclick="closeModal(); showProfile(${m.user_id})">资料</button>
      </div>`;
    }).join('');
  }

  /* 成员管理菜单：权限矩阵与后端一致（owner 全权；admin 只能动普通成员） */
  window.f38MemberMenu = uid => {
    const hub = HUB, m = hub.members.find(x => x.user_id === uid); if (!m) return;
    const myRole = (hub.my || {}).role || 'member';
    const muted = m.muted || (m.mute_until && Number(m.mute_until) > Date.now());
    openModal(`<h3>管理成员 · ${esc(dispName(m))}</h3>
      <div class="m-row" style="justify-content:flex-start;flex-wrap:wrap;">
      ${myRole === 'owner' ? `<button class="ghost small" data-xcarg1="${esc(m.role === 'admin' ? 'member' : 'admin')}" onclick="f38SetRole(${uid}, this.dataset.xcarg1)">${m.role === 'admin' ? '取消管理员' : '设为管理员'}</button>
      <button class="ghost small" onclick="f38SetTitle(${uid})">设置头衔</button>` : ''}
      <button class="ghost small" onclick="f38MuteMenu(${uid})">${muted ? '解除禁言' : '禁言…'}</button>
      <button class="ghost small" style="color:var(--badge)" onclick="f38Kick(${uid})">踢出群聊</button>
      <button class="ghost small" onclick="showGroupInfo(${GID})">返回</button></div>`);
  };
  window.f38SetRole = async (uid, role) => {
    try { await api('/api/groups/' + GID + '/set-role', { method: 'POST', body: { userId: uid, role } }); toast('已更新'); showGroupInfo(GID); }
    catch (e) { toast(uiErrText38(e)); }
  };
  window.f38Kick = async uid => {
    if (typeof kickMember === 'function') { kickMember(GID, uid); return; } // app.js 全局：自带二次确认，完成后会回调 showGroupInfo
    if (!await uiConfirm('确定踢出该成员？')) return;
    try { await api('/api/groups/' + GID + '/kick', { method: 'POST', body: { userId: uid } }); showGroupInfo(GID); } catch (e) { toast(uiErrText38(e)); }
  };
  window.f38MuteMenu = uid => {
    const opts = [[10, '10 分钟'], [60, '1 小时'], [1440, '1 天'], [10080, '7 天'], [-1, '永久禁言'], [0, '解除禁言']];
    openModal(`<h3>禁言时长</h3><div class="m-row" style="justify-content:flex-start;flex-wrap:wrap;">
      ${opts.map(o => `<button class="ghost small" onclick="f38DoMute(${uid}, ${o[0]})">${o[1]}</button>`).join('')}
      <button class="ghost small" onclick="showGroupInfo(${GID})">返回</button></div>`);
  };
  window.f38DoMute = async (uid, minutes) => {
    try { await api(F38 + GID + '/mute2', { method: 'POST', body: { userId: uid, minutes } }); toast(minutes === 0 ? '已解除禁言' : '已禁言'); showGroupInfo(GID); }
    catch (e) { toast(uiErrText38(e)); }
  };
  window.f38SetTitle = uid => {
    const m = HUB.members.find(x => x.user_id === uid);
    openModal(`<h3>设置头衔 · ${esc(m ? dispName(m) : '')}</h3>
      <input id="f38TitleText" style="width:100%" maxlength="12" placeholder="头衔文字（留空清除）" value="${esc(m && m.title ? m.title : '')}">
      <div class="m-row" style="justify-content:flex-start;">
        <label class="check-row" style="font-size:13px;"><input type="checkbox" id="f38TitleGold" class="ios-sw" ${m && m.title_gold ? 'checked' : ''}> 鎏金头衔</label>
        <button class="primary small" id="f38TitleSave">保存</button>
        <button class="ghost small" onclick="showGroupInfo(${GID})">返回</button></div>`);
    $('f38TitleSave').onclick = async () => {
      try { await api(F38 + GID + '/title', { method: 'POST', body: { userId: uid, title: $('f38TitleText').value.trim(), gold: $('f38TitleGold').checked ? 1 : 0 } }); toast('头衔已更新'); showGroupInfo(GID); }
      catch (e) { toast(uiErrText38(e)); }
    };
  };

  function toolBtn(ic, lb, key) { return `<button class="f38-tool" data-xcarg1="${esc(key)}" onclick="f38Tool(this.dataset.xcarg1)"><span class="ic">${ic}</span><span class="lb">${lb}</span></button>`; }

  function normKw(robot) {
    const kw = robot && robot.keywords;
    if (!kw) return [];
    if (Array.isArray(kw)) return kw.map(r => ({ k: r.k || r.keyword || '', r: r.r || r.reply || '' }));
    if (typeof kw === 'object') return Object.keys(kw).map(k => ({ k, r: kw[k] }));
    return [];
  }
  function kwRowHtml(r) {
    return `<div class="f38-kwrow"><input class="f38-kw-k" placeholder="关键词" value="${esc(r.k || '')}"><input class="f38-kw-r" placeholder="自动回复" value="${esc(r.r || '')}"><button class="ghost small" onclick="this.parentElement.remove()">删</button></div>`;
  }
  function qrHtml(g) {
    if (!g.qr_token) return '<div class="preview">尚未生成二维码，点下方「重新生成」创建。</div>';
    const exp = g.qr_expires ? `<div class="preview" style="margin-top:6px;">有效期至 ${fmt38(Number(g.qr_expires) > 1e12 ? Number(g.qr_expires) : Number(g.qr_expires) * 1000)}</div>` : '';
    // (R1) 本地生成：群 token 不再发给第三方 qrserver
    return `<canvas class="xc-local-qr" data-qr-text="${esc('XIAOCHAT-GROUP:' + g.qr_token)}" width="210" height="210" role="img" aria-label="群二维码"></canvas>${exp}`;
  }

  /* ---------- 主页面事件绑定 ---------- */
  function bindHub() {
    const hub = HUB, gid = GID, g = hub.group;
    const myRole = (hub.my || {}).role || 'member';
    const canManage = myRole === 'owner' || myRole === 'admin';
    const isOwner = myRole === 'owner';
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };

    const trA = $('f38TrAccept'), trR = $('f38TrReject');
    if (trA) trA.onclick = () => f38TransferRespond(true);
    if (trR) trR.onclick = () => f38TransferRespond(false);

    on('f38EditProfile', () => {
      $('f38EditBox').innerHTML = `<div class="f38-ann">
        <input id="f38EpName" style="width:100%;margin-bottom:8px;" value="${esc(g.name || '')}" placeholder="群名称">
        <textarea id="f38EpIntro" rows="3" style="width:100%" placeholder="群简介">${esc(g.intro || '')}</textarea>
        <input id="f38EpAvatar" style="width:100%;margin-top:8px;" value="${esc(g.avatar || '')}" placeholder="群头像图片地址（可留空不改）">
        <div class="m-row" style="justify-content:flex-start;margin-top:8px;"><button class="primary small" id="f38EpSave">保存资料</button></div></div>`;
      $('f38EpSave').onclick = async () => {
        const body = { name: $('f38EpName').value.trim(), intro: $('f38EpIntro').value.trim(), avatar: $('f38EpAvatar').value.trim() };
        if (!body.name) return toast('群名称不能为空');
        try { await api(F38 + gid + '/profile', { method: 'PUT', body }); toast('群资料已更新'); if (typeof loadGroups === 'function') loadGroups(); showGroupInfo(gid); }
        catch (e) { toast(uiErrText38(e)); }
      };
    });

    on('f38AnnPub', async () => {
      const content = $('f38AnnText').value.trim(); if (!content) return toast('先写公告内容');
      try { await api(F38 + gid + '/announcements', { method: 'POST', body: { content, popup: $('f38AnnPopup').checked ? 1 : 0 } }); toast('公告已发布'); showGroupInfo(gid); }
      catch (e) { toast(uiErrText38(e)); }
    });

    const ms = $('f38MemSearch');
    if (ms) ms.oninput = () => { MEMBER_Q = ms.value; const el = $('f38MemList'); if (el) el.innerHTML = memberListHtml(); };

    on('f38Invite', async () => {
      const txt = '来加我的小聊群吧，群号：' + gid;
      try { await navigator.clipboard.writeText(txt); toast('群号已复制，发给好友即可邀请'); }
      catch { toast('群号是 ' + gid + '，把群号发给好友即可邀请入群'); }
    });

    on('f38ChatBg', () => {
      if (typeof window.openChatBg16 === 'function') { window.openChatBg16(); return; } // features36 提供
      const b = $('btnChatBg'); if (b) { b.click(); return; } // 兜底：app.js 既有聊天背景入口
      toast('聊天背景入口暂不可用');
    });
    on('f38MyNickSave', async () => {
      try { await api(F38 + gid + '/me', { method: 'PUT', body: { nickname: $('f38MyNick').value.trim() } }); toast('群名片已保存'); showGroupInfo(gid); }
      catch (e) { toast(uiErrText38(e)); }
    });
    on('f38SaveMe', async () => {
      const mode = (document.querySelector('input[name="f38dnd"]:checked') || {}).value || 'off';
      const body = {
        nickname: ($('f38MyNick') || {}).value != null ? $('f38MyNick').value.trim() : ((hub.my || {}).nickname || ''),
        dnd_mode: mode, dnd_start: $('f38DndStart').value || '', dnd_end: $('f38DndEnd').value || '',
        block_atall: $('f38BlockAtall').checked ? 1 : 0, hide_preview: $('f38HidePreview').checked ? 1 : 0, sound: $('f38Sound').value
      };
      try { await api(F38 + gid + '/me', { method: 'PUT', body }); toast('通知设置已保存'); }
      catch (e) { toast(uiErrText38(e)); }
    });

    if (isOwner) {
      on('f38MuteAll', null); // checkbox 用 onchange
      $('f38MuteAll').onchange = async e => {
        try { await api('/api/groups/' + gid, { method: 'PUT', body: { muteAll: e.target.checked } }); toast(e.target.checked ? '已开启全员禁言' : '已关闭全员禁言'); HUB.group.mute_all = e.target.checked ? 1 : 0; }
        catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
      };
      const permSave = async () => {
        try { await api(F38 + gid + '/perms', { method: 'POST', body: { perm_upload: $('f38PermUpload').checked ? 1 : 0, perm_invite: $('f38PermInvite').checked ? 1 : 0 } }); toast('权限已保存'); HUB.group.perm_upload = $('f38PermUpload').checked ? 1 : 0; HUB.group.perm_invite = $('f38PermInvite').checked ? 1 : 0; renderHub(); }
        catch (e) { toast(uiErrText38(e)); }
      };
      $('f38PermUpload').onchange = permSave;
      $('f38PermInvite').onchange = permSave;
      $('f38JoinMode').onchange = async e => {
        try { await api('/api/groups/' + gid, { method: 'PUT', body: { joinMode: e.target.value } }); toast('入群方式已更新'); HUB.group.join_mode = e.target.value; }
        catch (err) { toast(err.message); }
      };
      on('f38Reqs', async () => {
        let reqs = [];
        try { reqs = await api('/api/groups/' + gid + '/requests'); } catch (e) { return toast(uiErrText38(e)); }
        openModal(`<h3>入群申请</h3>${(reqs || []).map(r => `
          <div class="list-item"><img class="avatar" src="${avatarUrl(r.avatar, r.username)}">
            <div class="grow"><div class="name">${esc(r.username)}</div><div class="preview">${esc(r.message || '')}</div></div>
            <button class="primary small" onclick="handleGroupReq(${gid}, ${r.id}, 'accept')">同意</button>
            <button class="ghost small" onclick="handleGroupReq(${gid}, ${r.id}, 'reject')">拒绝</button></div>`).join('') || '<div class="preview">暂无申请</div>'}
          <div class="m-row"><button class="ghost" onclick="showGroupInfo(${gid})">返回</button></div>`);
      });
    }

    if (canManage) {
      on('f38KwAdd', () => { $('f38KwList').insertAdjacentHTML('beforeend', kwRowHtml({})); });
      on('f38RobotSave', async () => {
        const keywords = [...document.querySelectorAll('#f38KwList .f38-kwrow')].map(row => {
          const k = row.querySelector('.f38-kw-k').value.trim(), r = row.querySelector('.f38-kw-r').value.trim();
          return k ? { k, r } : null;
        }).filter(Boolean);
        try { await api(F38 + gid + '/robot', { method: 'PUT', body: { on: $('f38RobotOn').checked ? 1 : 0, welcome: $('f38RobotWelcome').value.trim(), keywords } }); toast('机器人设置已保存'); }
        catch (e) { toast(uiErrText38(e)); }
      });
      on('f38QrGen', async () => {
        try {
          const r = await api(F38 + gid + '/qr', { method: 'POST', body: { days: Number($('f38QrDays').value || 7) } });
          HUB.group.qr_token = r.token; HUB.group.qr_expires = r.expires;
          $('f38QrBox').innerHTML = qrHtml(HUB.group); toast('二维码已重新生成');
        } catch (e) { toast(uiErrText38(e)); }
      });
    }

    if (isOwner) on('f38Transfer', () => {
      const others = HUB.members.filter(m => m.user_id !== me.id);
      openModal(`<h3>转让群主</h3><div class="preview" style="margin-bottom:8px;">转让后你将变为普通成员，对方接受后生效。</div>
        ${others.map(m => `<div class="f38-mrow"><img src="${avatarUrl(m.avatar, m.username)}"><div class="grow"><div class="nm">${esc(dispName(m))}</div></div><button class="primary small" onclick="f38DoTransfer(${m.user_id})">转让给他</button></div>`).join('') || '<div class="preview">群里暂无其他成员</div>'}
        <div class="m-row"><button class="ghost" onclick="showGroupInfo(${gid})">返回</button></div>`);
    });
    on('f38Report', async () => {
      const reason = await uiPrompt('举报理由', { def: '' });
      if (reason == null) return;
      try { await api('/api/reports', { method: 'POST', body: { targetType: 'group', targetId: gid, reason: reason || '违规群聊' } }); toast('举报已提交，我们会尽快核查'); }
      catch (e) { toast(e.message || '举报提交失败'); }
    });
    const q = $('f38Quit'); if (q) q.onclick = () => { if (typeof quitGroup === 'function') quitGroup(gid); };
    const ds = $('f38Dissolve'); if (ds) ds.onclick = async () => {
      if (!await uiConfirm('解散后群聊与消息将全部删除，确定解散？')) return;
      if (!await uiConfirm('再次确认：真的要解散这个群吗？此操作不可恢复。')) return;
      if (typeof dissolveGroup === 'function') { dissolveGroup(gid); return; }
      try { await api('/api/groups/' + gid, { method: 'DELETE' }); closeModal(); if (typeof loadGroups === 'function') loadGroups(); if (typeof loadConversations === 'function') loadConversations(); }
      catch (e) { toast(uiErrText38(e)); }
    };
  }

  window.f38DoTransfer = async uid => {
    if (!await uiConfirm('确定把群主转让给该成员？对方接受后生效。')) return;
    try { await api(F38 + GID + '/transfer', { method: 'POST', body: { userId: uid } }); toast('已发出转让请求，等对方接受'); showGroupInfo(GID); }
    catch (e) { toast(uiErrText38(e)); }
  };
  async function f38TransferRespond(accept) {
    try { await api(F38 + GID + '/transfer/respond', { method: 'POST', body: { accept } }); toast(accept ? '你已成为新群主 👑' : '已拒绝转让'); if (typeof loadGroups === 'function') loadGroups(); showGroupInfo(GID); }
    catch (e) { toast(uiErrText38(e)); }
  }

  /* ---------- 工具区入口 ---------- */
  window.f38Tool = key => {
    const gid = GID;
    if (key === 'poll') {
      openModal(`<h3>群投票 <button class="ghost small" style="float:right;" onclick="createPoll(${gid})">＋ 发起投票</button></h3>
        <div id="pollBox38"></div><div class="m-row"><button class="ghost" onclick="showGroupInfo(${gid})">返回</button></div>`);
      if (typeof renderPolls === 'function') renderPolls(gid, $('pollBox38'));
      return;
    }
    if (key === 'album') return openGroupAlbums38(gid);
    if (key === 'files') { openGroupFiles(gid); return; } // (v1.15) app.js 已提供全局实现，后端接口早已存在，不再假装未上线
    if (key === 'solitaire') {
      // openSolitaireF5 是 features5 闭包私有函数，无法直接调用；兜底点击其注入在聊天工具栏的按钮
      const b = $('btnSolitaireF5');
      if (b && currentChat && currentChat.kind === 'group' && Number(currentChat.id) === Number(gid)) { closeModal(); b.click(); return; }
      toast('请在群聊天页底部的「🔗 接龙」按钮打开群接龙');
      return;
    }
    if (key === 'checkin') { openGroupCheckin38(gid); return; } // (16) 接通 extras2 群签到+发言榜（此前只有后端无 UI）
    if (key === 'todos') {
      // openTodosF6 是 features6 闭包私有函数；兜底点击其注入的 #btnTodosF6
      const b = $('btnTodosF6');
      if (b && currentChat && currentChat.kind === 'group' && Number(currentChat.id) === Number(gid)) { closeModal(); b.click(); return; }
      toast('请在群聊天页底部的「✅ 待办」按钮打开群待办');
      return;
    }
    if (key === 'topics') return openTopics38(gid);
    if (key === 'favs') return openFavs38(gid);
    if (key === 'live') {
      if (typeof window.openLiveList27 === 'function') { closeModal(); window.openLiveList27(); return; } // features27 直播广场
      toast('直播广场暂不可用');
    }
  };

  async function openGroupAlbums38(gid) {
    let albums = [];
    try { const d = await api('/api/albums'); albums = (d.groupAlbums || []).filter(a => !a.group_id || Number(a.group_id) === Number(gid)); }
    catch (e) { toast(uiErrText38(e)); return; }
    openModal(`<h3>🖼 群相册</h3>
      <div class="album-grid">${albums.map(a => `
        <div class="album-card" data-xcarg1="${esc(a.name)}" onclick="viewAlbum(${a.id}, this.dataset.xcarg1, false)">
          ${a.cover ? `<img src="${esc(a.cover)}">` : '<img>'}
          <div class="a-info"><b>${esc(a.name)}</b><br><span class="preview">${a.photo_count || 0} 张</span></div></div>`).join('') || '<div class="preview">本群暂无相册</div>'}</div>
      <div class="m-row"><button class="ghost" id="f38NewAlbum">＋ 新建群相册</button><button class="ghost" onclick="showGroupInfo(${gid})">返回</button></div>`);
    $('f38NewAlbum').onclick = async () => {
      const name = await uiPrompt('群相册名称', { def: '群相册' });
      if (!name) return;
      try { await api('/api/albums', { method: 'POST', body: { name: name.trim(), isGroup: true, groupId: gid } }); toast('群相册已创建'); openGroupAlbums38(gid); }
      catch (e) { toast(uiErrText38(e)); }
    };
  }

  /* ---------- 群话题（f38 topics） ---------- */
  async function openTopics38(gid) {
    let topics = [];
    try { const r = await api(F38 + gid + '/topics'); topics = Array.isArray(r) ? r : (r.list || r.topics || []); }
    catch (e) { toast(e.message || '话题加载失败'); return; }
    openModal(`<h3>💬 群话题</h3>
      ${topics.map(t => `<div class="f38-ann" style="cursor:pointer;" data-xcarg1="${esc(t.name || t.title || '话题')}" onclick="f38OpenTopic(${t.id}, this.dataset.xcarg1)"><div class="ct"><b>${esc(t.name || t.title || '话题')}</b></div>
        <div class="tm"><span>${esc(t.nickname || t.username || '')}</span><span>${fmt38(t.created_at)}</span>${t.post_count != null ? `<span>${t.post_count} 条讨论</span>` : ''}</div></div>`).join('') || '<div class="preview">暂无话题，来发起第一个吧</div>'}
      <input id="f38TopicTitle" style="width:100%;margin-bottom:8px;" placeholder="话题标题">
      <textarea id="f38TopicBody" rows="2" style="width:100%" placeholder="话题内容（可选）"></textarea>
      <div class="m-row"><button class="primary small" id="f38TopicNew">发起话题</button><button class="ghost" onclick="showGroupInfo(${gid})">返回</button></div>`);
    $('f38TopicNew').onclick = async () => {
      const title = $('f38TopicTitle').value.trim(); if (!title) return toast('先写话题标题');
      try { const r = await api(F38 + gid + '/topics', { method: 'POST', body: { name: title } }); const first = $('f38TopicBody').value.trim(); const newTid = r && ((r.topic && r.topic.id) || r.id); if (first && newTid) await api('/api/f38/topics/' + newTid + '/posts', { method: 'POST', body: { content: first } }).catch(() => {}); toast('话题已发起'); openTopics38(gid); }
      catch (e) { toast(uiErrText38(e)); }
    };
  }
  window.f38OpenTopic = async (tid, title) => {
    let posts = [];
    try { const r = await api('/api/f38/topics/' + tid + '/posts'); posts = Array.isArray(r) ? r : (r.list || r.posts || []); }
    catch (e) { toast(e.message || '讨论加载失败'); return; }
    openModal(`<h3>💬 ${esc(title)}</h3>
      ${posts.map(p => `<div class="f38-mrow"><img src="${avatarUrl(p.avatar, p.username)}"><div class="grow"><div class="nm">${esc(p.nickname || p.username || '')}</div><div style="font-size:14px;line-height:1.55;">${esc(p.content || '')}</div><div class="sub">${fmt38(p.created_at)}</div></div></div>`).join('') || '<div class="preview">暂无讨论</div>'}
      <div class="row" style="display:flex;gap:8px;margin-top:10px;"><input id="f38PostText" placeholder="参与讨论…" style="flex:1;"><button class="primary" id="f38PostSend">发送</button></div>
      <div class="m-row"><button class="ghost" onclick="f38BackTopics()">返回话题列表</button></div>`);
    $('f38PostSend').onclick = async () => {
      const content = $('f38PostText').value.trim(); if (!content) return;
      try { await api('/api/f38/topics/' + tid + '/posts', { method: 'POST', body: { content } }); window.f38OpenTopic(tid, title); }
      catch (e) { toast(uiErrText38(e)); }
    };
  };
  window.f38BackTopics = () => openTopics38(GID);

  /* ---------- 群打卡（extras2 群签到 + 今日签到数 + 发言榜） ---------- */
  async function openGroupCheckin38(gid) {
    let stats = { todayCheckins: 0, talkRank: [] };
    try { stats = await api('/api/groups/' + gid + '/stats'); } catch (e) { toast(e.message || '打卡加载失败'); return; }
    openModal(`<h3>✅ 群打卡</h3>
      <div class="preview" style="margin-bottom:10px;">今日已有 ${stats.todayCheckins || 0} 人打卡</div>
      <button class="primary" id="f38CheckinBtn" style="width:100%;">今日打卡</button>
      <h4 style="margin:16px 0 6px;">发言排行榜</h4>
      ${(stats.talkRank || []).map((r, i) => `<div class="f38-mrow"><img src="${avatarUrl(r.avatar, r.username)}"><div class="grow"><div class="nm">${i + 1}. ${esc(r.username || '')}</div></div><span class="preview">${r.c} 条</span></div>`).join('') || '<div class="preview">暂无发言记录</div>'}
      <div class="m-row"><button class="ghost" onclick="showGroupInfo(${gid})">返回</button></div>`);
    $('f38CheckinBtn').onclick = async () => {
      try {
        const r = await api('/api/groups/' + gid + '/checkin', { method: 'POST' });
        toast(r && r.first ? '打卡成功 ✅' : '今天已经打过卡啦');
        openGroupCheckin38(gid);
      } catch (e) { toast(uiErrText38(e)); }
    };
  }

  /* ---------- 群收藏（f38 favorites） ---------- */
  async function openFavs38(gid) {
    let favs = [];
    try { const r = await api(F38 + gid + '/favorites'); favs = Array.isArray(r) ? r : (r.list || r.favorites || []); }
    catch (e) { toast(e.message || '收藏加载失败'); return; }
    const canManage = HUB && ((HUB.my || {}).role === 'owner' || (HUB.my || {}).role === 'admin');
    const favHtml = favs.map(f => {
      let snap = {}; try { snap = typeof f.snapshot === 'string' ? JSON.parse(f.snapshot || '{}') : (f.snapshot || {}); } catch {}
      return `<div class="f38-ann"><div class="ct">${esc(snap.content || f.content || '[消息]')}</div>
        <div class="tm"><span>${esc(snap.from_name || f.nickname || f.username || '')}</span><span>${fmt38(f.created_at)}</span>
        ${canManage || f.user_id === me.id ? `<button class="ghost small" style="margin-left:auto;" onclick="f38DelFav(${f.id})">移除</button>` : ''}</div></div>`;
    }).join('');
    openModal(`<h3>⭐ 群收藏</h3>
      ${favHtml || '<div class="preview">暂无群收藏，在群聊里多选消息可「存入群收藏」</div>'}
      <div class="m-row"><button class="ghost" onclick="showGroupInfo(${gid})">返回</button></div>`);
  }
  window.f38DelFav = async fid => {
    try { await api(F38 + GID + '/favorites/' + fid, { method: 'DELETE' }); toast('已移除'); openFavs38(GID); }
    catch (e) { toast(uiErrText38(e)); }
  };

  /* ---------- 多选栏扩展：存入群收藏 / 删除所选（本地隐藏） ---------- */
  const hiddenKey38 = () => (currentChat ? 'xc_hidden_' + currentChat.kind + ':' + currentChat.id : null);
  function hiddenSet38() {
    const k = hiddenKey38(); if (!k) return new Set();
    try { return new Set(JSON.parse(localStorage.getItem(k) || '[]').map(Number)); } catch { return new Set(); }
  }
  function sweepHidden38() {
    if (!currentChat) return;
    const set = hiddenSet38(); if (!set.size) return;
    document.querySelectorAll('#msgList .msg-row[data-mid]').forEach(row => { if (set.has(Number(row.dataset.mid))) row.remove(); });
  }
  (function extendMultiBar38() {
    let tries = 0;
    const timer = setInterval(() => {
      const bar = $('multiBar'); tries++;
      if (!bar) { if (tries > 120) clearInterval(timer); return; }
      clearInterval(timer);
      if ($('btnMultiFav38')) return;
      const b1 = document.createElement('button');
      b1.id = 'btnMultiFav38'; b1.className = 'ghost small'; b1.textContent = '存入群收藏';
      b1.onclick = async () => {
        if (!currentChat || currentChat.kind !== 'group') return toast('仅群聊可存入群收藏');
        if (!multiSet.size) return toast('先选择消息');
        let ok = 0;
        for (const m of multiSet.values()) {
          try {
            await api(F38 + currentChat.id + '/favorites', { method: 'POST', body: { msgId: m.id } });
            ok++;
          } catch { /* 单条失败不阻断其余 */ }
        }
        toast(ok ? '已存入群收藏 ⭐' : '存入失败，请稍后再试');
        exitMulti();
      };
      const b2 = document.createElement('button');
      b2.id = 'btnMultiHide38'; b2.className = 'ghost small'; b2.textContent = '删除所选（本地）';
      b2.onclick = () => {
        const k = hiddenKey38(); if (!k) return;
        const set = hiddenSet38();
        for (const m of multiSet.values()) {
          set.add(Number(m.id));
          const row = document.querySelector('#msgList .msg-row[data-mid="' + m.id + '"]');
          if (row) row.remove();
        }
        try { localStorage.setItem(k, JSON.stringify([...set])); } catch { /* 存储失败不阻断 */ }
        toast('已在本地删除所选消息');
        exitMulti();
      };
      bar.appendChild(b1); bar.appendChild(b2);
    }, 500);
  })();

  /* ---------- #msgList 观察：本地隐藏补扫 + SVIP 群主入场鎏金提示 ---------- */
  function handleRow38(node) {
    if (!node || node.nodeType !== 1) return;
    // 本地隐藏：新加入的行若在 hidden 集合里直接移除
    if (currentChat && node.classList && node.classList.contains('msg-row') && node.dataset && node.dataset.mid) {
      if (hiddenSet38().has(Number(node.dataset.mid))) { node.remove(); return; }
    }
    // SVIP 入场提示：系统行含「加入了群聊」且当前群群主为 SVIP 时鎏金
    if (window._hubOwnerVip >= 2) {
      const lines = [];
      if (node.classList && node.classList.contains('system-line')) lines.push(node);
      if (node.querySelectorAll) lines.push(...node.querySelectorAll('.system-line'));
      for (const ln of lines) if ((ln.textContent || '').includes('加入了群聊')) ln.classList.add('sys-gold38');
    }
  }
  (function observeMsgList38() {
    let tries = 0;
    const timer = setInterval(() => {
      const list = $('msgList'); tries++;
      if (!list) { if (tries > 120) clearInterval(timer); return; }
      clearInterval(timer);
      new MutationObserver(muts => {
        for (const mu of muts) for (const n of mu.addedNodes) handleRow38(n);
      }).observe(list, { childList: true, subtree: false });
    }, 500);
  })();

  /* ---------- 包装 openChat：进群时拉 hub 记录群主档位（供鎏金入场判断）+ 补扫本地隐藏 ---------- */
  const _openChat38 = openChat;
  openChat = async function (kind, id, name) {
    const r = await _openChat38(kind, id, name);
    window._hubOwnerVip = 0;
    if (kind === 'group') {
      api(F38 + id + '/hub').then(h => {
        if (h && h.members && currentChat && currentChat.kind === 'group' && Number(currentChat.id) === Number(id)) {
          const ow = h.members.find(m => m.role === 'owner');
          window._hubOwnerVip = ow ? (ow.vip_level || 0) : 0;
          // hub 回来后把已渲染的入群系统行补上鎏金（若群主是 SVIP）
          if (window._hubOwnerVip >= 2) document.querySelectorAll('#msgList .system-line').forEach(ln => {
            if ((ln.textContent || '').includes('加入了群聊')) ln.classList.add('sys-gold38');
          });
        }
      }).catch(() => { /* hub 未就绪时不鎏金，避免误标 */ });
    }
    setTimeout(sweepHidden38, 60);
    return r;
  };
})();
