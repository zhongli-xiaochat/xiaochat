/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R5) 班级：班级列表/建班/邀请码入班/班级公告（已读统计）/作业（布置·提交·批改）。
   后端 /api/classes；班级聊天复用绑定的普通群（group_id），此处只做班级专属事务。 */
(function () {
  'use strict';
  const esc62 = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const fmt62 = ts => { try { return fmtTime(ts); } catch { return ts ? new Date(ts).toLocaleString() : ''; } };
  let curClass = null;

  async function openClasses62() {
    const list = await api('/api/classes/mine').catch(() => []);
    openModal(`<h3>🏫 我的班级</h3>
      <div style="max-height:52vh; overflow-y:auto;">
      ${list.map(c => `<div class="list-item" data-cls="${c.id}"><div class="grow"><div class="name">${esc62(c.name)} ${c.my_role === 'teacher' ? '<span class="preview">(老师)</span>' : ''}</div>
        <div class="preview">${esc62(c.grade || '')} ${esc62(c.subject || '')} · ${c.member_count} 人${c.unread_announcements ? ' · 公告未读 ' + c.unread_announcements : ''}${c.my_role !== 'teacher' && c.pending_homeworks ? ' · 待交作业 ' + c.pending_homeworks : ''}</div></div>
        <button class="ghost small">进入</button></div>`).join('') || '<div class="empty-tip">还没有加入任何班级</div>'}
      </div>
      <div class="m-row"><input id="clsJoinCode" placeholder="输入班级邀请码（如 XCAB12CD34）" style="flex:1;"><button class="primary" id="clsJoinBtn">加入班级</button></div>
      <div class="m-row"><button class="ghost" id="clsCreateBtn">＋ 创建班级（我是老师）</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    document.querySelectorAll('[data-cls]').forEach(el => el.onclick = () => openClass62(Number(el.dataset.cls)));
    if (!$('clsJoinBtn') || !$('clsCreateBtn')) return;
    $('clsJoinBtn').onclick = async () => {
      const code = $('clsJoinCode').value.trim();
      if (!code) return toast('请输入邀请码');
      try { const d = await api('/api/classes/join', { method: 'POST', body: { invite_code: code } }); toast('已加入班级 🎉'); openClass62(d.class.id); }
      catch (e) { toast(uiErrText38(e)); }
    };
    $('clsCreateBtn').onclick = () => {
      openModal(`<h3>创建班级</h3>
        <input id="clsName" placeholder="班级名，如 三年级二班" style="width:100%; margin-bottom:8px;">
        <input id="clsGrade" placeholder="年级（可选）" style="width:100%; margin-bottom:8px;">
        <input id="clsSubject" placeholder="科目（可选）" style="width:100%; margin-bottom:8px;">
        <div class="m-row"><button class="primary" id="clsDoCreate">创建</button><button class="ghost" onclick="closeModal()">取消</button></div>`);
      $('clsDoCreate').onclick = async () => {
        try {
          const d = await api('/api/classes', { method: 'POST', body: { name: $('clsName').value, grade: $('clsGrade').value, subject: $('clsSubject').value } });
          toast('班级已创建，邀请码 ' + d.class.invite_code);
          openClass62(d.class.id);
        } catch (e) { toast(uiErrText38(e)); }
      };
    };
  }
  window.openClasses62 = openClasses62;

  async function openClass62(cid) {
    const d = await api('/api/classes/' + cid).catch(e => { toast(uiErrText38(e)); return null; });
    if (!d) return;
    curClass = d.class;
    const c = d.class;
    const isT = c.my_role === 'teacher';
    const [anns, hws, sched] = await Promise.all([
      api('/api/classes/' + cid + '/announcements').catch(() => []),
      api('/api/classes/' + cid + '/homeworks').catch(() => []),
      api('/api/classes/' + cid + '/schedule').catch(() => ({ entries: [] })),
    ]);
    const schedEntries = (sched && sched.entries) || [];
    const cellOf = (w, p) => schedEntries.find(e => e.weekday === w && e.period === p);
    const maxPeriod = Math.max(8, ...schedEntries.map(e => e.period || 0));
    const weekNames = ['一', '二', '三', '四', '五', '六', '日'];
    let schedHtml = '<table class="cls-sched" style="width:100%; border-collapse:collapse; font-size:12px;"><tr><th style="border:1px solid #e5e7eb; padding:3px;"></th>' +
      weekNames.map(n => `<th style="border:1px solid #e5e7eb; padding:3px;">周${n}</th>`).join('') + '</tr>';
    for (let p = 1; p <= maxPeriod; p++) {
      schedHtml += `<tr><td style="border:1px solid #e5e7eb; padding:3px; text-align:center;">${p}</td>`;
      for (let w = 1; w <= 7; w++) {
        const e = cellOf(w, p);
        schedHtml += `<td style="border:1px solid #e5e7eb; padding:3px;">${e ? '<b>' + esc62(e.subject) + '</b>' + (e.note ? '<div class="preview">' + esc62(e.note) + '</div>' : '') : ''}</td>`;
      }
      schedHtml += '</tr>';
    }
    schedHtml += '</table>';
    openModal(`<h3>🏫 ${esc62(c.name)}</h3>
      <div class="preview" style="margin-bottom:6px;">邀请码 <b>${esc62(c.invite_code)}</b> · ${c.member_count} 人 · ${isT ? '老师' : '学生'}${c.group_id ? ` · <a href="#" id="clsGoGroup">进班级群聊天 ›</a>` : ''}</div>
      <div style="max-height:56vh; overflow-y:auto;">
      <h4>📢 班级公告</h4>
      ${isT ? '<button class="ghost small" id="clsNewAnn">＋ 发公告</button>' : ''}
      ${anns.map(a => `<div class="board-item"><div><b>${esc62(a.title || '公告')}</b></div><div>${esc62(a.content)}</div>
        <div class="b-meta">${esc62(a.author_name)} · ${fmt62(a.created_at)} · 已读 ${a.read_count}/${a.member_total}${isT ? ` · <a href="#" data-readers="${a.id}">看未读名单</a>` : (a.read_by_me ? ' · 已读 ✓' : ` · <a href="#" data-read="${a.id}">标记已读</a>`)}</div></div>`).join('') || '<div class="empty-tip">暂无公告</div>'}
      <h4 style="margin-top:14px;">📚 作业</h4>
      ${isT ? '<button class="ghost small" id="clsNewHw">＋ 布置作业</button>' : ''}
      ${hws.map(h => {
        const mine = h.my_submission;
        return `<div class="board-item"><div><b>${esc62(h.title)}</b></div><div>${esc62(h.content || '')}</div>
        <div class="b-meta">${fmt62(h.created_at)}${h.due_at ? ' · 截止 ' + fmt62(h.due_at) : ''} · 已交 ${h.submitted_count}/${h.student_total}
        ${isT ? ` · <a href="#" data-subs="${h.id}">看提交/批改</a>` : (mine ? ` · 我的状态：${mine.status === 'graded' ? '已批改 ' + (mine.score ?? '') + ' 分' + (mine.comment ? '（' + esc62(mine.comment) + '）' : '') : '已提交，待批改'} <a href="#" data-submit="${h.id}">重新提交</a>` : ` · <a href="#" data-submit="${h.id}">提交作业</a>`)}</div></div>`;
      }).join('') || '<div class="empty-tip">暂无作业</div>'}
      <h4 style="margin-top:14px;">🗓 课程表</h4>
      ${isT ? '<button class="ghost small" id="clsEditSched">✏️ 编辑课程表</button>' : ''}
      ${schedHtml}
      <h4 style="margin-top:14px;">👥 成员</h4>
      ${d.members.map(m => `<div class="preview">${m.role === 'teacher' ? '👩‍🏫' : '🧑‍🎓'} ${esc62(m.username)}</div>`).join('')}
      </div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    const go = $('clsGoGroup');
    if (go) go.onclick = e => { e.preventDefault(); closeModal(); if (typeof openGroupChat === 'function') openGroupChat(c.group_id, c.name); else if (typeof openChat === 'function') openChat('group', c.group_id); };
    document.querySelectorAll('[data-read]').forEach(el => el.onclick = async e => { e.preventDefault(); await api(`/api/classes/${cid}/announcements/${el.dataset.read}/read`, { method: 'POST', body: {} }); toast('已标记已读'); openClass62(cid); });
    document.querySelectorAll('[data-readers]').forEach(el => el.onclick = async e => {
      e.preventDefault();
      const r = await api(`/api/classes/${cid}/announcements/${el.dataset.readers}/readers`).catch(() => null);
      if (r) toast(r.unread.length ? '未读：' + r.unread.map(x => x.username).join('、') : '全班都已读 ✓');
    });
    document.querySelectorAll('[data-submit]').forEach(el => el.onclick = e => {
      e.preventDefault();
      openModal(`<h3>提交作业</h3><textarea id="hwContent" rows="5" placeholder="写下你的答案/说明（也可附图片链接）" style="width:100%;"></textarea>
        <div class="m-row"><button class="primary" id="hwDoSubmit">提交</button><button class="ghost" onclick="closeModal()">取消</button></div>`);
      $('hwDoSubmit').onclick = async () => {
        try { const r = await api(`/api/classes/${cid}/homeworks/${el.dataset.submit}/submit`, { method: 'POST', body: { content: $('hwContent').value } }); toast(r.late ? '已提交（已过截止时间）' : '提交成功 ✅'); openClass62(cid); }
        catch (err) { toast(err.message); }
      };
    });
    document.querySelectorAll('[data-subs]').forEach(el => el.onclick = async e => {
      e.preventDefault();
      const hid = el.dataset.subs;
      const r = await api(`/api/classes/${cid}/homeworks/${hid}/submissions`).catch(() => null);
      if (!r) return;
      openModal(`<h3>提交情况</h3><div style="max-height:50vh; overflow-y:auto;">
        ${r.submissions.map(sm => `<div class="board-item"><div><b>${esc62(sm.username)}</b> · ${sm.status === 'graded' ? '已批 ' + sm.score + ' 分' : '待批改'}</div><div>${esc62(sm.content || '')}</div>
          <div class="row" style="gap:6px; margin-top:4px;"><input type="number" min="0" max="100" placeholder="分数" id="grade-${sm.id}" style="width:80px;"><input type="text" placeholder="评语" id="comment-${sm.id}" style="flex:1;"><button class="primary small" data-grade="${sm.id}">批改</button></div></div>`).join('') || '<div class="empty-tip">还没有人提交</div>'}
        ${r.missing.length ? '<div class="preview" style="margin-top:8px;">未交：' + r.missing.map(x => esc62(x.username)).join('、') + '</div>' : ''}
        </div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
      document.querySelectorAll('[data-grade]').forEach(b => b.onclick = async () => {
        const sid = b.dataset.grade;
        try { await api(`/api/classes/${cid}/homeworks/${hid}/grade`, { method: 'POST', body: { submissionId: Number(sid), score: Number($('grade-' + sid).value), comment: $('comment-' + sid).value } }); toast('已批改'); openClass62(cid); }
        catch (err) { toast(err.message); }
      });
    });
    const na = $('clsNewAnn');
    if (na) na.onclick = () => {
      openModal(`<h3>发公告</h3><input id="annTitle" placeholder="标题（可选）" style="width:100%; margin-bottom:8px;"><textarea id="annContent" rows="4" placeholder="公告内容" style="width:100%;"></textarea>
        <div class="m-row"><button class="primary" id="annDo">发布</button><button class="ghost" onclick="closeModal()">取消</button></div>`);
      $('annDo').onclick = async () => { try { await api(`/api/classes/${cid}/announcements`, { method: 'POST', body: { title: $('annTitle').value, content: $('annContent').value } }); toast('公告已发布'); openClass62(cid); } catch (e) { toast(uiErrText38(e)); } };
    };
    const es = $('clsEditSched');
    if (es) es.onclick = () => {
      const wk = ['一', '二', '三', '四', '五', '六', '日'];
      let g = '<table style="width:100%; border-collapse:collapse; font-size:12px;"><tr><th></th>' + wk.map(n => `<th>周${n}</th>`).join('') + '</tr>';
      for (let p = 1; p <= 8; p++) {
        g += `<tr><td style="text-align:center;">${p}</td>`;
        for (let w = 1; w <= 7; w++) {
          const e = cellOf(w, p) || {};
          g += `<td style="border:1px solid #e5e7eb; padding:2px;"><input data-sc="${w}:${p}" value="${esc62(e.subject || '')}" placeholder="科目" style="width:100%; font-size:12px;"><input data-scn="${w}:${p}" value="${esc62(e.note || '')}" placeholder="备注" style="width:100%; font-size:11px;"></td>`;
        }
        g += '</tr>';
      }
      g += '</table>';
      openModal(`<h3>编辑课程表</h3><div style="max-height:56vh; overflow-y:auto;">${g}</div>
        <div class="preview" style="margin-top:6px;">清空某节：把科目和备注都删空即可。保存后全班可见。</div>
        <div class="m-row"><button class="primary" id="schedDo">保存课程表</button><button class="ghost" onclick="closeModal()">取消</button></div>`);
      $('schedDo').onclick = async () => {
        const entries = [];
        document.querySelectorAll('[data-sc]').forEach(inp => {
          const [w, p] = inp.dataset.sc.split(':').map(Number);
          const noteInp = document.querySelector(`[data-scn="${w}:${p}"]`);
          const subject = inp.value.trim(), note = noteInp ? noteInp.value.trim() : '';
          if (subject || note) entries.push({ weekday: w, period: p, subject, note });
        });
        try { await api('/api/classes/' + cid + '/schedule', { method: 'PUT', body: { entries } }); toast('课程表已保存'); openClass62(cid); }
        catch (e) { toast(uiErrText38(e)); }
      };
    };
    const nh = $('clsNewHw');
    if (nh) nh.onclick = () => {
      openModal(`<h3>布置作业</h3><input id="hwTitle" placeholder="作业标题" style="width:100%; margin-bottom:8px;"><textarea id="hwBody" rows="3" placeholder="作业说明" style="width:100%; margin-bottom:8px;"></textarea>
        <label class="preview">截止时间 <input type="datetime-local" id="hwDue"></label>
        <div class="m-row"><button class="primary" id="hwDo">布置</button><button class="ghost" onclick="closeModal()">取消</button></div>`);
      $('hwDo').onclick = async () => {
        const due = $('hwDue').value ? new Date($('hwDue').value).getTime() : 0;
        try { await api(`/api/classes/${cid}/homeworks`, { method: 'POST', body: { title: $('hwTitle').value, content: $('hwBody').value, due_at: due } }); toast('作业已布置'); openClass62(cid); } catch (e) { toast(uiErrText38(e)); }
      };
    };
  }
  window.openClass62 = openClass62;
})();
