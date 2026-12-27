/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.4.0) 用户端配合：客服工单（我的工单 / 客服回复 / 追问）+ 推送已读上报。
   独立小文件，引用方式与 changelog-wall.js / app-update.js 一致（不进 bundle-features，
   避免为一个小功能重打合并包；反馈中心内入口在 features35.js，改后已重打 bundle）。
   接口：GET /api/tickets/mine，POST /api/tickets/:id/reply {content}，POST /api/push/read。
   石墨风、无 emoji、线条图标；接口报错显示后端 msg/message。 */
(function () {
  'use strict';
  var LAYER_ID = 'layerOps2';
  var ST = {
    pending: ['待处理', '#b25e00'], open: ['待处理', '#b25e00'], submitted: ['待处理', '#b25e00'],
    processing: ['处理中', '#2F3440'], replied: ['客服已回复', '#177245'], resolved: ['已解决', '#177245'],
    closed: ['已关闭', '#8b91a1'], done: ['已关闭', '#8b91a1'],
  };
  var detailId = 0, cache = [];

  var style = document.createElement('style');
  style.textContent = [
    '.o2u-card{background:var(--panel,#fff);border:1px solid var(--border,#e8e8ec);border-radius:16px;padding:14px 15px;margin-bottom:12px;box-shadow:0 2px 12px rgba(20,30,60,.05)}',
    '.o2u-card.tap{cursor:pointer}.o2u-card.tap:active{transform:scale(.99)}',
    '.o2u-pill{display:inline-flex;align-items:center;font-size:11px;font-weight:700;border-radius:99px;padding:2.5px 10px}',
    '.o2u-input{width:100%;box-sizing:border-box;border:1.5px solid var(--border,#e2e5ec);border-radius:12px;background:var(--panel,#fff);color:var(--text,#111);padding:10px 12px;font-size:15px;outline:none;resize:vertical;line-height:1.65;min-height:84px}',
    '.o2u-input:focus{border-color:#2F3440}',
    '.o2u-msg{max-width:86%;padding:9px 12px;border-radius:14px;font-size:14px;line-height:1.65;word-break:break-word;white-space:pre-wrap;background:var(--panel2,#f2f4f9);border:1px solid var(--border,#e8e8ec);margin-bottom:10px}',
    '.o2u-msg.me{margin-left:auto;background:#2F3440;color:#fff;border-color:#2F3440}',
    '.o2u-msg .who{font-size:11px;opacity:.75;margin-bottom:3px}',
    '.o2u-send{width:100%;padding:12px;border-radius:13px;font-size:15.5px;font-weight:700;background:#2F3440;color:#fff;border:none;cursor:pointer}',
    '.o2u-send:disabled{opacity:.42}',
  ].join('\n');
  document.head.appendChild(style);

  function unwrap(d) {
    if (Array.isArray(d)) return d;
    if (!d || typeof d !== 'object') return [];
    var keys = ['list', 'rows', 'items', 'tickets', 'data'];
    for (var i = 0; i < keys.length; i++) if (Array.isArray(d[keys[i]])) return d[keys[i]];
    if (d.data && typeof d.data === 'object') return unwrap(d.data);
    return [];
  }
  function pick(o, names, def) {
    if (!o) return def;
    for (var i = 0; i < names.length; i++) if (o[names[i]] !== undefined && o[names[i]] !== null && o[names[i]] !== '') return o[names[i]];
    return def;
  }
  function errText(e) { return (e && e.message) || '请求失败，请稍后再试'; }
  function pill(status) {
    var s = ST[status] || ['处理中', '#2F3440'];
    return '<span class="o2u-pill" style="background:' + s[1] + '1f;color:' + s[1] + ';">' + s[0] + '</span>';
  }
  function openLayer(html) {
    var l = document.getElementById(LAYER_ID);
    if (!l) {
      l = document.createElement('div');
      l.id = LAYER_ID;
      l.style.cssText = 'position:fixed;inset:0;z-index:121;background:var(--bg,#f4f6fb);display:flex;flex-direction:column;';
      document.body.appendChild(l);
    }
    l.style.display = 'flex';
    l.innerHTML = html;
    return l;
  }
  window.closeMyTickets = function () {
    var l = document.getElementById(LAYER_ID);
    if (l) l.style.display = 'none';
  };
  function head(title) {
    return '<div class="wx-topbar"><button type="button" class="pg-back" onclick="closeMyTickets()">‹</button>' +
      '<span class="wx-topbar-title">' + title + '</span><span class="wx-flex"></span>' +
      '<button type="button" class="pg-x" onclick="closeMyTickets()">✕</button></div>';
  }

  window.openMyTickets = function () {
    detailId = 0;
    openLayer(head('客服工单') + '<div style="flex:1;overflow-y:auto;padding:12px;" id="o2uBody"><div class="empty-tip">加载中…</div></div>');
    renderList();
  };

  async function renderList() {
    var body = document.getElementById('o2uBody');
    if (!body) return;
    var d;
    try { d = await api('/api/tickets/mine'); }
    catch (e) {
      body.innerHTML = '<div class="o2u-card" style="text-align:center;color:var(--muted,#6e6e73);">工单加载失败：' + esc(errText(e)) +
        '<div style="margin-top:12px;"><button type="button" class="ghost" onclick="openMyTickets()">重试</button></div></div>';
      return;
    }
    cache = unwrap(d);
    if (detailId) {
      var cur = cache.find(function (t) { return String(pick(t, ['id', 'ticket_id'], '')) === String(detailId); });
      if (cur) return renderDetail(cur);
      detailId = 0;
    }
    body.innerHTML =
      '<div class="o2u-card"><b style="font-size:16px;">我的客服工单</b>' +
      '<div class="b-meta" style="margin-top:5px;line-height:1.65;">通过「意见反馈」或 AI 客服转人工提交的问题会出现在这里，客服回复后点开即可查看并继续追问。</div></div>' +
      (cache.map(function (t) {
        var id = pick(t, ['id', 'ticket_id'], '');
        var lastReply = pick(t, ['reply', 'last_reply', 'last_message'], '');
        return '<div class="o2u-card tap" data-xcarg1="' + esc(String(id)) + '" onclick="o2uOpenTicket(this.dataset.xcarg1)">' +
          '<div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap;">' + pill(t.status) +
          '<span class="b-meta">工单 #' + esc(id) + '</span>' +
          '<span class="b-meta" style="margin-left:auto;">' + new Date(pick(t, ['updated_at', 'created_at'], Date.now())).toLocaleString('zh-CN') + '</span></div>' +
          '<div style="margin-top:7px;font-weight:700;font-size:15px;">' + esc(pick(t, ['title', 'subject'], '客服工单')) + '</div>' +
          '<div style="margin-top:3px;color:var(--text2,#4b5162);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">' +
          esc(pick(t, ['content', 'body', 'desc'], '')) + '</div>' +
          (lastReply ? '<div style="margin-top:9px;border-radius:12px;padding:10px 12px;background:rgba(23,114,69,.07);border:1px solid rgba(23,114,69,.22);"><b>客服回复</b><div style="margin-top:2px;">' + esc(lastReply) + '</div></div>' : '') +
          '<div class="b-meta" style="margin-top:7px;">点开查看对话与追问 ›</div></div>';
      }).join('') || '<div class="empty-tip">还没有客服工单。遇到问题可在「意见反馈」里提交，或找 AI 客服转人工。</div>');
  }

  window.o2uOpenTicket = function (id) {
    detailId = id;
    var t = cache.find(function (x) { return String(pick(x, ['id', 'ticket_id'], '')) === String(id); });
    if (t) renderDetail(t); else renderList();
  };
  window.o2uBackList = function () { detailId = 0; renderList(); };

  function renderDetail(t) {
    var body = document.getElementById('o2uBody');
    if (!body) return;
    var id = pick(t, ['id', 'ticket_id'], '');
    var msgs = [];
    ['messages', 'replies', 'conversation', 'history'].forEach(function (k) { if (!msgs.length && Array.isArray(t[k])) msgs = t[k]; });
    var isAdmin = function (m) {
      return ['admin', 'official', 'agent', 'support', '客服'].indexOf(String(pick(m, ['author', 'sender', 'role', 'from'], '')).toLowerCase()) >= 0 || !!m.is_admin;
    };
    var chat = msgs.length ? msgs.map(function (m) {
      var me = !isAdmin(m);
      return '<div class="o2u-msg' + (me ? ' me' : '') + '"><div class="who">' + (me ? '我' : '客服') + ' · ' +
        new Date(pick(m, ['created_at', 'time'], Date.now())).toLocaleString('zh-CN') + '</div>' +
        esc(pick(m, ['content', 'text', 'body'], '')) + '</div>';
    }).join('') : '<div class="o2u-msg me"><div class="who">我 · ' +
      new Date(pick(t, ['created_at'], Date.now())).toLocaleString('zh-CN') + '</div>' +
      esc(pick(t, ['content', 'body', 'desc'], '（无内容）')) + '</div>' +
      (pick(t, ['reply', 'last_reply'], '') ? '<div class="o2u-msg"><div class="who">客服回复</div>' + esc(pick(t, ['reply', 'last_reply'], '')) + '</div>' : '');
    var closed = t.status === 'closed' || t.status === 'done';
    body.innerHTML =
      '<div style="margin-bottom:10px;"><button type="button" class="ghost small" onclick="o2uBackList()">‹ 返回我的工单</button></div>' +
      '<div class="o2u-card"><div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap;">' + pill(t.status) +
      '<span class="b-meta">工单 #' + esc(id) + '</span></div>' +
      '<div style="margin-top:8px;font-weight:700;font-size:16.5px;">' + esc(pick(t, ['title', 'subject'], '客服工单')) + '</div></div>' +
      '<div class="group-head">对话记录</div>' + chat +
      (closed
        ? '<div class="o2u-card" style="color:var(--muted,#6e6e73);">工单已关闭。如问题还没解决，可在「意见反馈」重新提交。</div>'
        : '<div class="o2u-card"><b>继续追问</b>' +
          '<textarea id="o2uReplyText" class="o2u-input" style="margin-top:9px;" maxlength="2000" placeholder="补充说明或继续提问，客服会看到…" oninput="o2uReplyInput()"></textarea>' +
          '<div style="margin-top:10px;"><button type="button" class="o2u-send" id="o2uReplyBtn" disabled onclick="o2uSendReply(this)">发送追问</button></div></div>');
  }
  window.o2uReplyInput = function () {
    var t = document.getElementById('o2uReplyText'), b = document.getElementById('o2uReplyBtn');
    if (t && b) b.disabled = !t.value.trim();
  };
  window.o2uSendReply = async function (btn) {
    var el = document.getElementById('o2uReplyText');
    var content = el ? el.value.trim() : '';
    if (!content || !detailId) return;
    btn.disabled = true; btn.textContent = '发送中…';
    try {
      await api('/api/tickets/' + encodeURIComponent(detailId) + '/reply', { method: 'POST', body: { content: content } });
      toast('追问已发送，客服回复后会显示在这里');
      renderList();
    } catch (e) {
      toast(errText(e));
      btn.disabled = false; btn.textContent = '发送追问';
    }
  };

  /* ---------- 推送已读上报 ----------
     现有站内通知数据（公告横幅 /api/announcements/latest、socket broadcast）暂无 pushRecordId 字段，
     以下为预埋：后端通知带 pushRecordId / push_record_id 时自动上报，未带则完全跳过、不发请求。
     1) 任意带 data-push-record-id 的通知元素被点开时上报；
     2) 公告横幅数据带该字段时，点横幅（非关闭按钮）上报；
     3) window.xcMarkPushRead(id) 供后续通知列表 / 推送落地页直接调用。 */
  var reported = {};
  window.xcMarkPushRead = function (pushRecordId) {
    if (pushRecordId === undefined || pushRecordId === null || pushRecordId === '') return;
    var key = String(pushRecordId);
    if (reported[key]) return;
    reported[key] = 1;
    var body = { pushRecordId: pushRecordId, push_record_id: pushRecordId, record_id: pushRecordId, id: pushRecordId };
    try { api('/api/push/read', { method: 'POST', body: body }).catch(function () { delete reported[key]; }); }
    catch (e) { delete reported[key]; }
  };
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-push-record-id]') : null;
    if (el) window.xcMarkPushRead(el.getAttribute('data-push-record-id'));
  }, true);
  /* 公告横幅：启动后查一次最新公告，若带 pushRecordId 则挂到横幅上，点开即上报已读 */
  function hookAnnouncementPush() {
    try {
      if (typeof token === 'undefined' || !token) return;
    } catch (e) { return; }
    api('/api/announcements/latest').then(function (d) {
      var a = d && (d.announcement || d);
      var pid = a && (a.pushRecordId !== undefined ? a.pushRecordId : a.push_record_id);
      if (pid === undefined || pid === null || pid === '') return;
      var banner = document.getElementById('announceBanner');
      if (banner) banner.setAttribute('data-push-record-id', String(pid));
    }).catch(function () {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(hookAnnouncementPush, 1500); });
  else setTimeout(hookAnnouncementPush, 1500);
})();
