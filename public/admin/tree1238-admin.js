/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.9 后台圣诞树活动（挂件/拆开时间）+ v1.23.8：开关/节日文案/留言审核/敏感词/过期/邀请奖励/数据看板 */
(function () {
'use strict';
if (window.__xcTreeAdmin) return; window.__xcTreeAdmin = true;
var TAB = 'tree1238';
function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function tok() { try { return localStorage.getItem('xc_admin_token') || ''; } catch (e) { return ''; } }
function req(path, opt) {
  opt = opt || {};
  return fetch('/admin/api/tree1238' + path, {
    method: opt.method || 'GET',
    headers: opt.form ? { Authorization: 'Bearer ' + tok() } : { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok() },
    body: opt.form ? opt.form : (opt.body ? JSON.stringify(opt.body) : undefined),
  }).then(function (r) {
    return r.json().then(function (j) {
      if (!r.ok || (j.code && j.code !== 0)) throw new Error(j.msg || '请求失败');
      return j.data;
    });
  });
}
function sw(id, on, label) {
  return '<label style="display:flex;align-items:center;gap:10px;margin:8px 0"><span style="flex:1">' + label + '</span>' +
    '<input type="checkbox" id="' + id + '"' + (on ? ' checked' : '') + ' style="width:20px;height:20px"></label>';
}
function openPage() {
  document.querySelectorAll('.side button[data-tab]').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === TAB); });
  var host = $('tabContent'); if (!host) return;
  host.innerHTML = '<h2>圣诞树活动</h2><div class="card">加载中…</div>';
  req('/state').then(function (s) {
    var c = s.config, st = s.stats;
    var msgRows = s.messages.map(function (m) {
      var status = m.status === 'visible' ? '展示中' : (m.status === 'hidden' ? '已隐藏' : '已删除');
      return '<tr><td>' + m.id + '</td><td>' + esc(m.code) + '<br>' + esc(m.owner_name) + '</td><td>' + esc(m.nickname) +
        (m.from_user_id ? ' (#' + m.from_user_id + ')' : '（未登录）') + '</td><td>' + esc(m.content) + '</td><td>' + m.likes +
        '</td><td>' + status + '</td><td>' + new Date(m.created_at).toLocaleString() + '</td>' +
        '<td><button data-hide="' + m.id + '">隐藏</button> <button data-restore="' + m.id + '">恢复</button> <button data-del="' + m.id + '">删除</button></td></tr>';
    }).join('');
    var wallRows = (s.wall || []).map(function (m) {
      var status = m.status === 'visible' ? '展示中' : (m.status === 'hidden' ? '已隐藏' : '已删除');
      return '<tr><td>' + m.id + '</td><td>' + esc(m.nickname) +
        (m.user_id ? ' (#' + m.user_id + ')' : '（未登录）') + '</td><td>' + esc(m.content) + '</td><td>' + m.likes +
        '</td><td>' + status + '</td><td>' + new Date(m.created_at).toLocaleString() + '</td>' +
        '<td><button data-wall-hide="' + m.id + '">隐藏</button> <button data-wall-restore="' + m.id + '">恢复</button> <button data-wall-del="' + m.id + '">删除</button></td></tr>';
    }).join('');
    var treeRows = s.trees.map(function (t) {
      return '<tr><td>' + esc(t.code) + '</td><td>' + esc(t.title) + '</td><td>' + esc(t.owner_name) + ' (#' + t.owner_id +
        ')</td><td>' + t.views + '</td><td>' + (t.is_public ? '公开' : '私密') + '</td><td>' + new Date(t.created_at).toLocaleString() + '</td></tr>';
    }).join('');
    var mediaRows = (s.media || []).map(function (m) {
      var preview = m.kind === 'img' ? '<img src="' + esc(m.thumb || m.url) + '" style="width:56px;height:56px;object-fit:cover;border-radius:50%">' :
        m.kind === 'video' ? '<video src="' + esc(m.url) + '" poster="' + esc(m.thumb || '') + '" controls preload="none" style="width:120px"></video>' :
        '<audio src="' + esc(m.url) + '" controls preload="none"></audio>';
      var st = m.status === 'ok' ? '已通过' : (m.status === 'reject' ? '未通过' : '待审核');
      return '<tr><td>' + m.id + '</td><td>' + preview + '</td><td>' + ({img:'图片',video:'视频',audio:'音乐'}[m.kind]||m.kind) + '<br>' + esc(m.orig_name||'') + '</td><td>' + esc(m.owner_name) + ' (#' + m.owner_id + ')</td><td>' + st + '<br>' + esc(m.transcode||'') + '</td><td>' + new Date(m.created_at).toLocaleString() + '</td>' +
        '<td>' + (m.status === 'pending' ? '<label><input type="checkbox" class="xtMediaPick" value="' + m.id + '"> 选</label> ' : '') +
        '<button data-media-approve="' + m.id + '">通过</button> <button data-media-reject="' + m.id + '">拒绝</button></td></tr>';
    }).join('');
    host.innerHTML = '<h2>圣诞树活动</h2>' +
      '<div class="card"><h3>数据看板</h3><p>建树 <b>' + st.trees + '</b> 棵 · 留言 <b>' + st.messages + '</b> 条（今日 ' + st.messages_today +
      '）· 分享页围观 <b>' + st.views + '</b> 次 · 邀请注册 <b>' + st.invite_registers + '</b> 人 · 转化率 <b>' + st.conversion +
      '%</b> · 已发奖励 ¥' + (st.reward_cents / 100).toFixed(2) + '（站内虚拟权益）</p></div>' +
      '<div class="card"><h3>活动配置</h3>' +
      sw('xtEnabled', c.enabled, '活动总开关（关掉后入口卡和圣诞树页面全部停用）') +
      sw('xtGuest', c.guest_enabled, '允许未登录留言（带验证码+限流防刷）') +
      sw('xtReward', c.reward_enabled, '邀请双向奖励开关') +
      '<label style="display:block;margin:10px 0">节日文案 <select id="xtFestival">' +
      '<option value="christmas"' + (c.festival === 'christmas' ? ' selected' : '') + '>圣诞快乐</option>' +
      '<option value="newyear"' + (c.festival === 'newyear' ? ' selected' : '') + '>新年快乐（春节切换）</option></select></label>' +
      '<label style="display:block;margin:10px 0">留言保留天数（0=永久）<input id="xtExpire" type="number" min="0" value="' + c.expire_days + '" style="width:110px"></label>' +
      '<label style="display:block;margin:10px 0">邀请人奖励（分）<input id="xtRInviter" type="number" min="0" value="' + c.reward_inviter_cents + '" style="width:110px"> 新人奖励（分）<input id="xtRInvitee" type="number" min="0" value="' + c.reward_invitee_cents + '" style="width:110px"> 每人每日邀请上限<input id="xtRCap" type="number" min="0" value="' + c.reward_daily_cap + '" style="width:90px"></label>' +
      '<label style="display:block;margin:10px 0">额外敏感词（逗号分隔，命中拒绝留言）<input id="xtWords" value="' + esc(c.extra_words) + '" style="width:100%"></label>' +
      '<button id="xtSave">保存配置</button> <button id="xtCleanup">清理过期留言</button></div>' +
      '<div class="card"><h3>圣诞树音乐（后台换歌）</h3>' +
      sw('xtMusicEnabled', c.music_enabled, '音乐总开关（关掉后前台播放器停用）') +
      '<label style="display:block;margin:10px 0">默认曲目 <select id="xtMusicTrack">' +
      [['jingle','铃儿响叮当'],['silent','平安夜'],['wish','圣诞愿望'],['lastchristmas','Last Christmas'],['custom','自定义上传曲'],['off','关闭']].map(function(x){return '<option value="'+x[0]+'"'+(c.music_track===x[0]?' selected':'')+'>'+x[1]+'</option>';}).join('') + '</select></label>' +
      '<label style="display:block;margin:10px 0">从已审核音乐选曲 <select id="xtMusicCustom"><option value="0">未选</option>' +
      (s.music_options||[]).map(function(m){return '<option value="'+m.id+'"'+(c.music_custom_id===m.id?' selected':'')+'>'+esc(m.orig_name||('音乐#'+m.id))+'</option>';}).join('') + '</select></label>' +
      '<label style="display:block;margin:10px 0">上传新歌（无大小/时长限制，上传即设为默认并同步前台）<input id="xtMusicFile" type="file" accept="audio/*"></label>' +
      '<button id="xtMusicSave">保存音乐设置</button> <button id="xtMusicUploadBtn">上传并换歌</button>' +
      '<p>当前：' + esc((s.music&&s.music.custom&&s.music.custom.name)||c.music_track||'jingle') + '。用户也可在前台设置里上传自己的音乐（无限制，上传直接播）。</p></div>' +
      '<div class="card"><h3>挂件审核（待审 ' + (st.media_pending || 0) + ' / 共 ' + (st.media_total || 0) + '）</h3>' +
      '<p>' + esc((s.aliyun && s.aliyun.note) || '') + '。入库先 pending，人工过审后朋友才能看到。</p>' +
      '<button id="xtMediaBatch">批量通过勾选</button><div style="overflow:auto"><table><thead><tr><th>ID</th><th>预览</th><th>类型</th><th>上传者</th><th>状态</th><th>时间</th><th>操作</th></tr></thead><tbody>' +
      (mediaRows || '<tr><td colspan="7">暂无挂件</td></tr>') + '</tbody></table></div></div>' +
      '<div class="card"><h3>圣诞树留言审核（最新 100 条，站长/管理员可隐藏/删除）</h3><div style="overflow:auto"><table><thead><tr><th>ID</th><th>树</th><th>留言者</th><th>内容</th><th>赞</th><th>状态</th><th>时间</th><th>操作</th></tr></thead><tbody>' +
      (msgRows || '<tr><td colspan="8">暂无留言</td></tr>') + '</tbody></table></div></div>' +
      '<div class="card"><h3>跨年墙留言审核（最新 100 条，站长/管理员可隐藏/删除）</h3><div style="overflow:auto"><table><thead><tr><th>ID</th><th>留言者</th><th>内容</th><th>赞</th><th>状态</th><th>时间</th><th>操作</th></tr></thead><tbody>' +
      (wallRows || '<tr><td colspan="7">暂无留言</td></tr>') + '</tbody></table></div></div>' +
      '<div class="card"><h3>圣诞树列表（最新 50 棵）</h3><div style="overflow:auto"><table><thead><tr><th>邀请码</th><th>树名</th><th>树主</th><th>围观</th><th>公开</th><th>创建时间</th></tr></thead><tbody>' +
      (treeRows || '<tr><td colspan="6">暂无</td></tr>') + '</tbody></table></div></div>';
    $('xtSave').onclick = function () {
      req('/config', {
        method: 'POST',
        body: {
          enabled: $('xtEnabled').checked, guest_enabled: $('xtGuest').checked, reward_enabled: $('xtReward').checked,
          festival: $('xtFestival').value, expire_days: Number($('xtExpire').value),
          reward_inviter_cents: Number($('xtRInviter').value), reward_invitee_cents: Number($('xtRInvitee').value),
          reward_daily_cap: Number($('xtRCap').value), extra_words: $('xtWords').value,
        },
      }).then(function () { alert('圣诞树配置已保存，立即生效'); openPage(); }).catch(function (e) { alert(e.message); });
    };
    if ($('xtMusicSave')) $('xtMusicSave').onclick = function () {
      var sel=$('xtMusicCustom'); var opt=sel&&sel.options[sel.selectedIndex];
      req('/config', { method:'POST', body:{ music_enabled:$('xtMusicEnabled').checked, music_track:$('xtMusicTrack').value,
        music_custom_id:Number(sel?sel.value:0), music_custom_name:opt?opt.textContent:'' } })
        .then(function(){alert('音乐设置已保存，前台立即生效');openPage();}).catch(function(e){alert(e.message);});
    };
    if ($('xtMusicUploadBtn')) $('xtMusicUploadBtn').onclick = function () {
      var f=$('xtMusicFile').files&&$('xtMusicFile').files[0]; if(!f){alert('先选音乐文件');return;}
      /* v1.23.40 音乐无限制 */
      var fd=new FormData(); fd.append('file',f); fd.append('name',f.name);
      var au=document.createElement('audio'); au.preload='metadata'; au.src=URL.createObjectURL(f);
      au.onloadedmetadata=au.onerror=function(){ fd.append('duration',String(au.duration||0));
        req('/music/upload',{method:'POST',form:fd}).then(function(){alert('已上传并换歌，前台播放器已同步');openPage();}).catch(function(e){alert(e.message);}); };
    };
    $('xtCleanup').onclick = function () {
      req('/cleanup', { method: 'POST', body: {} }).then(function (r) { alert('已清理过期留言 ' + r.cleaned + ' 条'); openPage(); })
        .catch(function (e) { alert(e.message); });
    };
    function act(id, action) {
      req('/messages/' + id + '/' + action, { method: 'POST', body: {} }).then(openPage).catch(function (e) { alert(e.message); });
    }
    host.querySelectorAll('[data-media-approve]').forEach(function (b) { b.onclick = function () { req('/media/' + b.dataset.mediaApprove + '/approve', { method: 'POST', body: {} }).then(openPage).catch(function (e) { alert(e.message); }); }; });
    host.querySelectorAll('[data-media-reject]').forEach(function (b) { b.onclick = async function () { if (await confirm('拒绝这个挂件？')) req('/media/' + b.dataset.mediaReject + '/reject', { method: 'POST', body: {} }).then(openPage).catch(function (e) { alert(e.message); }); }; });
    if ($('xtMediaBatch')) $('xtMediaBatch').onclick = function () {
      var ids = Array.from(host.querySelectorAll('.xtMediaPick:checked')).map(function (x) { return Number(x.value); });
      if (!ids.length) { alert('先勾选待审挂件'); return; }
      req('/media-batch-approve', { method: 'POST', body: { ids: ids } }).then(function (r) { alert('已通过 ' + r.approved + ' 个'); openPage(); }).catch(function (e) { alert(e.message); });
    };
    host.querySelectorAll('[data-del]').forEach(function (b) { b.onclick = async function () { if (await confirm('删除这条圣诞树留言？删除后前台不再展示。')) act(b.dataset.del, 'delete'); }; });
    host.querySelectorAll('[data-hide]').forEach(function (b) { b.onclick = function () { act(b.dataset.hide, 'hide'); }; });
    host.querySelectorAll('[data-restore]').forEach(function (b) { b.onclick = function () { act(b.dataset.restore, 'restore'); }; });
    function wallAct(id, action) {
      req('/wall/' + id + '/' + action, { method: 'POST', body: {} }).then(openPage).catch(function (e) { alert(e.message); });
    }
    host.querySelectorAll('[data-wall-del]').forEach(function (b) { b.onclick = async function () { if (await confirm('删除这条跨年墙留言？删除后前台不再展示。')) wallAct(b.dataset.wallDel, 'delete'); }; });
    host.querySelectorAll('[data-wall-hide]').forEach(function (b) { b.onclick = function () { wallAct(b.dataset.wallHide, 'hide'); }; });
    host.querySelectorAll('[data-wall-restore]').forEach(function (b) { b.onclick = function () { wallAct(b.dataset.wallRestore, 'restore'); }; });
  }).catch(function (e) { host.innerHTML = '<h2>圣诞树活动</h2><div class="card">' + esc(e.message) + '</div>'; });
}
window.tabTree1238 = openPage;
function inject() {
  var nav = document.querySelector('.side'); if (!nav) return false;
  if (!nav.querySelector('button[data-tab="' + TAB + '"]')) {
    var b = document.createElement('button'); b.dataset.tab = TAB; b.id = 'nav-' + TAB;
    b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l5 7h-3l4.5 6h-13L10 10H7z"/><path d="M12 16v5"/></svg>圣诞树活动';
    b.onclick = openPage;
    var who = nav.querySelector('.who'); if (who) nav.insertBefore(b, who); else nav.appendChild(b);
  }
  return true;
}
function wrap() {
  if (window.__xcTreeWrapped) return true;
  var raw = window.switchTab; if (typeof raw !== 'function') return false;
  window.__xcTreeWrapped = true;
  window.switchTab = function (tab) { if (tab === TAB) return openPage(); return raw(tab); };
  return true;
}
var tries = 0;
(function boot() { inject(); wrap(); if (tries++ < 5) setTimeout(boot, 2000); })();
})();
