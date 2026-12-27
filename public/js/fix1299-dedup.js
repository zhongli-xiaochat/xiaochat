/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 入口去重兜底（运行时）：装扮/会员/转盘/拍卖/直播同名重复入口只留一个显眼入口。
 * 静态入口与各模块注入已在源头合并（index.html / features21/30/35 / v1170 / app）；
 * 本层只清后来注入的同名行（如旧模块往发现页/我的页/工具箱再塞一份），不删功能：
 * 被清掉的旧实现都已收进 canonical 页子入口（SVIP 专属在会员中心内、旧版拍品在拍卖行内、
 * 文字直播间在直播内、每日一抽在幸运转盘内、装扮统一进 dressup-mall）。 */
(function () {
  'use strict';
  if (window.__fix1299Dedup) return;
  window.__fix1299Dedup = 1;

  var GROUPS = [
    { key: 'dressup', canon: '装扮中心', labels: ['装扮中心', '个性装扮', '装扮商城', '头像装扮中心'] },
    { key: 'membership', canon: '会员中心', labels: ['会员中心', 'VIP权益中心', 'SVIP中心', 'VIP/SVIP', '开通会员'] },
    { key: 'wheel', canon: '幸运转盘', labels: ['幸运转盘'] },
    { key: 'auction', canon: '拍卖行', labels: ['拍卖行', '拍卖行·仓库', '拍卖行/仓库', '拍卖'] },
    { key: 'live', canon: '直播', labels: ['直播', '直播间'] },
  ];
  var LABEL2GROUP = {};
  GROUPS.forEach(function (g) { g.labels.forEach(function (l) { LABEL2GROUP[l] = g; }); });

  function labelOf(el) {
    var clone = el.cloneNode(true);
    clone.querySelectorAll('svg, i, .wx-entry-sub, .wx-arr, .hub34-ic, .wx-ico, small').forEach(function (n) { n.remove(); });
    return (clone.textContent || '')
      .replace(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu, '')
      .replace(/[\s›>·・]/g, function (c) { return c === '·' || c === '・' ? '·' : ''; })
      .replace(/（.*$/, '')
      .trim();
  }

  function dedupIn(container, selector) {
    if (!container) return;
    var byKey = {};
    container.querySelectorAll(selector).forEach(function (el) {
      if (el.closest('#featureHub')) return; /* 功能广场自带去重，不动 */
      var label = labelOf(el);
      var g = LABEL2GROUP[label];
      if (!g) return;
      (byKey[g.key] = byKey[g.key] || []).push({ el: el, label: label, canon: g.canon });
    });
    Object.keys(byKey).forEach(function (k) {
      var list = byKey[k];
      if (list.length < 2) return;
      var keep = list.filter(function (x) { return x.label === x.canon; })[0] || list[0];
      list.forEach(function (x) { if (x !== keep) x.el.remove(); });
    });
  }

  var running = false;
  function sweep() {
    if (running) return;
    running = true;
    try {
      dedupIn(document.getElementById('pageWxdiscover'), '.wx-entry');
      dedupIn(document.getElementById('pageSettings'), '.wx-entry2');
      dedupIn(document.getElementById('pageSettingsDetail'), '.wx-entry2');
      var modal = document.getElementById('modalBox');
      if (modal && modal.querySelector('.row')) dedupIn(modal, '.row > button');
    } catch (e) { /* 去重失败不影响页面 */ }
    running = false;
  }

  var timer = 0;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = 0; sweep(); }, 250);
  }
  function start() {
    sweep();
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
  window.xcDedupEntries1299 = sweep;
})();

/* ===== fix1301 孤儿路由补入口中心 =====
 * 背景：docs/orphan-routes-1299.md 判定「补入口」94 条 + 疑似孤儿 2 条此前前端无入口。
 * 本模块在发现页加唯一显眼入口「更多功能」，分组表单逐个真调 API（点了真生效）；
 * 资金类走平台支付密码键盘 + 幂等键 + 二次确认；删除类二次确认（人脸另验支付密码）。
 * 未补入口并登记合理保留的 5 条：/api/f14/wallet/fin-auto（无消费端、自动划转规则未定）、
 * /api/f16/ann-ack（无公告下发消费端）、/api/mod/media-flag（内部审核上报通道）、
 * /api/trade118/amm/liquidity（amm/add+remove 已有入口的兼容别名）、
 * /api/chat/send-location（与已接线的 /api/f26/send-location 同功能且门更严，避免重复入口）。
 * 聊天背景/屏蔽词在此真正应用到聊天页（此前只落库无消费端）。 */
(function () {
  'use strict';
  if (window.__fix1301Hub) return;
  window.__fix1301Hub = 1;
  var E = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var $id = function (id) { return document.getElementById(id); };
  function errText(e) { try { if (typeof uiErrText38 === 'function') return uiErrText38(e); } catch (_) {} return (e && e.message) || '操作失败，请重试'; }
  function call(path, opts) { return api(path, opts || {}); }
  function post(path, body, idem) { return call(path, { method: 'POST', body: body || {}, idem: idem ? true : undefined }); }
  function yuanToCents(v) { var n = Math.round(Number(v) * 100); return Number.isFinite(n) ? n : 0; }
  function confirmDo(msg, danger) {
    if (typeof uiConfirm === 'function') return uiConfirm(msg, { danger: !!danger, okText: danger ? '确认删除' : '确认' });
    return Promise.resolve(window.confirm(msg));
  }
  function pin(title) {
    if (typeof pinPadAsk === 'function') return pinPadAsk({ title: title || '请输入支付密码' });
    return Promise.resolve(null);
  }
  /* 结果人话呈现：数组/对象逐行展开，不甩原始 JSON */
  function pretty(v, depth) {
    depth = depth || 0;
    if (v == null || v === '') return '<span class="b-meta">（无数据）</span>';
    if (typeof v !== 'object') return E(v);
    if (Array.isArray(v)) {
      if (!v.length) return '<span class="b-meta">暂无记录</span>';
      return v.slice(0, 50).map(function (x) {
        return '<div class="board-item" style="padding:8px 10px;margin:6px 0;">' + pretty(x, depth + 1) + '</div>';
      }).join('') + (v.length > 50 ? '<div class="b-meta">共 ' + v.length + ' 条，只显示前 50 条</div>' : '');
    }
    var keys = Object.keys(v).filter(function (k) { return !/^(code|virtual|notice)$/.test(k) && v[k] !== '' && v[k] != null; });
    if (!keys.length) return '<span class="b-meta">操作成功</span>';
    return keys.slice(0, 40).map(function (k) {
      var val = v[k];
      var shown = (val && typeof val === 'object') ? (depth < 2 ? pretty(val, depth + 1) : E(JSON.stringify(val).slice(0, 200))) : E(val);
      return '<div style="display:flex;gap:8px;padding:3px 0;"><span class="b-meta" style="flex:0 0 38%;word-break:break-all;">' + E(k) + '</span><span style="flex:1;word-break:break-all;">' + shown + '</span></div>';
    }).join('');
  }
  function showResult(title, data) {
    var d = (data && typeof data === 'object' && data.data !== undefined && (data.code === 0 || data.msg)) ? data.data : data;
    openModal('<h3>' + E(title) + '</h3><div style="max-height:62vh;overflow:auto;">' + pretty(d) + '</div>' +
      '<div class="m-row"><button class="primary" onclick="openMoreHub1301()">返回更多功能</button></div>');
  }
  function curConvKey() {
    try { if (typeof currentChat !== 'undefined' && currentChat) return currentChat.kind + ':' + currentChat.id; } catch (_) {}
    return '';
  }
  function curGroupId() {
    try { if (typeof currentChat !== 'undefined' && currentChat && currentChat.kind === 'group') return String(currentChat.id); } catch (_) {}
    return '';
  }

  /* 聊天背景 + 屏蔽词真应用 */
  var blockWords1301 = [];
  function applyChatBg(bg) {
    var el = $id('msgList'); if (!el) return;
    bg = String(bg || '').trim();
    if (!bg) { el.style.background = ''; return; }
    if (/^#[0-9a-fA-F]{3,8}$/.test(bg) || /^rgba?\([\d.,\s%]+\)$/.test(bg) || /^linear-gradient\([\w\s,%.#()-]+\)$/.test(bg)) el.style.background = bg;
    else if (/^https:\/\//.test(bg)) { el.style.backgroundImage = 'url("' + bg.replace(/"/g, '') + '")'; el.style.backgroundSize = 'cover'; }
  }
  var masking1301 = false;
  function applyBlockWords() {
    var el = $id('msgList'); if (!el || !blockWords1301.length || masking1301) return;
    masking1301 = true;
    try {
      var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      var nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach(function (n) {
        var t = n.nodeValue, orig = t;
        blockWords1301.forEach(function (w) { if (w) t = t.split(w).join('***'); });
        if (t !== orig) n.nodeValue = t;
      });
    } catch (_) {}
    masking1301 = false;
  }
  var prefsLoaded1301 = false;
  function loadPrefs1301() {
    if (prefsLoaded1301 || typeof api !== 'function') return;
    Promise.all([
      call('/api/f16/chat-bg').catch(function () { return null; }),
      call('/api/f16/block-words').catch(function () { return null; }),
    ]).then(function (r) {
      if (!r[0] && !r[1]) return; /* 未登录，下轮再试 */
      prefsLoaded1301 = true;
      if (r[0]) applyChatBg(r[0].bg);
      if (r[1]) { blockWords1301 = String(r[1].words || '').split(/[,，\n]/).map(function (s) { return s.trim(); }).filter(Boolean); applyBlockWords(); }
    }).catch(function () {});
  }

  /* 动作表：f=字段，b=[按钮文案, 执行函数(字段值)]，执行返回数据即展示 */
  function F(k, label, type, ph, def, options) { return { k: k, label: label, type: type || 'text', ph: ph || '', def: def || '', options: options || null }; }
  var SECTIONS = [
    ['社交与会话', [
      { t: '会话置顶（云同步）', d: '置顶/取消置顶某个会话，换设备同步。会话标识格式 private:对方ID 或 group:群ID，进过会话会自动带出。',
        f: [F('key', '会话标识', 'text', 'private:123', ''), F('on', '状态', 'select', '', '1', [['1', '置顶'], ['0', '取消置顶']])],
        b: [['保存', function (v) { return post('/api/f18/conv-pin', { key: v.key, on: v.on === '1' }); }],
            ['查看已置顶', function () { return call('/api/f18/conv-pins'); }]] },
      { t: '会话免打扰（云同步）', d: '对某个会话开/关免打扰并同步到云端。',
        f: [F('convKey', '会话标识', 'text', 'private:123', ''), F('muted', '状态', 'select', '', '1', [['1', '免打扰'], ['0', '恢复提醒']])],
        b: [['保存', function (v) { return call('/api/f22/conv-mute', { method: 'PUT', body: { convKey: v.convKey, muted: v.muted === '1' } }); }],
            ['查看免打扰列表', function () { return call('/api/f22/conv-mutes'); }]] },
      { t: '单个会话背景', d: '给某个会话单独设背景（颜色值如 #f5f6f8，或 https 图片地址），留空清除。',
        f: [F('convKey', '会话标识', 'text', 'private:123', ''), F('bg', '背景', 'text', '#f5f6f8 或 https://…', '')],
        b: [['保存', function (v) { return call('/api/f22/conv-bg', { method: 'PUT', body: { convKey: v.convKey, bg: v.bg } }); }],
            ['查看当前', function (v) { return call('/api/f22/conv-bg?convKey=' + encodeURIComponent(v.convKey)); }]] },
      { t: '收藏一条消息', d: '按消息 ID 收藏（在聊天里长按消息可看到 ID 时填入）。',
        f: [F('kind', '类型', 'select', '', 'private', [['private', '私聊'], ['group', '群聊']]), F('msgId', '消息 ID', 'number', '', '')],
        b: [['收藏', function (v) { return post('/api/f18/msg-fav', { kind: v.kind, msgId: Number(v.msgId) }); }]] },
      { t: '群成员搜索', d: '在自己所在的群里按昵称搜成员。',
        f: [F('gid', '群 ID', 'number', '', ''), F('q', '昵称关键词', 'text', '', '')],
        b: [['搜索', function (v) { return call('/api/f22/groups/' + encodeURIComponent(v.gid) + '/members/search?q=' + encodeURIComponent(v.q)); }]] },
      { t: '邀请码入群', d: '填群二维码里的邀请码直接入群（过期码会被拒绝）。',
        f: [F('code', '邀请码', 'text', '', '')],
        b: [['入群', function (v) { return confirmDo('确认用这个邀请码加入群聊？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/f38/join-by-code', { code: v.code }); }); }]] },
      { t: '最近联系好友', d: '按最近聊天时间排序的好友列表。', f: [],
        b: [['查看', function () { return call('/api/f22/friends/recent'); }]] },
      { t: '在线好友', d: '当前在线且允许显示在线状态的好友。', f: [],
        b: [['查看', function () { return call('/api/f22/privacy/online-friends'); }]] },
      { t: '陌生人盒子', d: '非好友发来的会话集中在这里。', f: [],
        b: [['查看', function () { return call('/api/f22/privacy/stranger-box'); }]] },
      { t: '搜索历史（云同步）', d: '查看、添加或清空云端搜索历史。',
        f: [F('keyword', '关键词', 'text', '', '')],
        b: [['查看', function () { return call('/api/f22/search-history'); }],
            ['添加', function (v) { return post('/api/f22/search-history', { keyword: v.keyword }); }],
            ['清空', function () { return confirmDo('清空全部搜索历史？', true).then(function (ok) { if (!ok) throw new Error('已取消'); return call('/api/f22/search-history', { method: 'DELETE' }); }); }]] },
      { t: '记录一次主页访问', d: '访问某位用户主页时留一条访客记录（隐身设置开启时按隐身口径，每天上限 20 次）。',
        f: [F('hostId', '对方用户 ID', 'number', '', '')],
        b: [['记录访问', function (v) { return confirmDo('对方可能会看到你的访问记录（隐身开启时除外），确认记录？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/f22/visit', { hostId: Number(v.hostId) }); }); }]] },
      { t: '真人认证接受', d: '收到真人认证邀请后，填邀请 ID 接受；双方同意后各看 10 秒、看完即焚。',
        f: [F('id', '邀请 ID', 'number', '', ''), F('image', '我的照片（图片地址，可空）', 'text', 'https://…', '')],
        b: [['接受', function (v) { return confirmDo('接受后对方将看到你提交的照片 10 秒，确认？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/f22/trueface/accept', { id: Number(v.id), image: v.image }); }); }]] },
      { t: '我的火花', d: '和好友的连续聊天火花天数。', f: [],
        b: [['查看', function () { return call('/api/f7/my-sparks'); }]] },
      { t: '话题列表', d: '站内话题（发动态带 #话题 可归入）。', f: [],
        b: [['查看', function () { return call('/api/topics'); }]] },
      { t: '我的推荐画像', d: '系统根据你的互动生成的兴趣画像（只看自己的）。', f: [],
        b: [['查看', function () { return call('/api/f27/rec/profile'); }]] },
      { t: '我的主页数据', d: '主页访问、获赞、粉丝统计。', f: [],
        b: [['查看', function () { return call('/api/f22/profile/stats'); }]] },
    ]],
    ['动态与隐私', [
      { t: '定时动态', d: '还没到发布时间的定时动态。', f: [],
        b: [['查看', function () { return call('/api/f3/moments/scheduled'); }]] },
      { t: '动态可见范围（天数）', d: '只让别人看到最近多少天的动态。',
        f: [F('days', '可见天数', 'select', '', '0', [['0', '全部可见'], ['3', '最近 3 天'], ['30', '最近 30 天'], ['180', '最近 180 天']])],
        b: [['保存', function (v) { return post('/api/f14/moments/visibility-days', { days: Number(v.days) }); }]] },
      { t: '动态评论权限', d: '谁可以评论你的动态。',
        f: [F('mode', '评论权限', 'select', '', 'all', [['all', '所有人'], ['friends', '仅好友'], ['none', '不许评论']])],
        b: [['保存', function (v) { return call('/api/f3/privacy/comment-mode', { method: 'PUT', body: { mode: v.mode } }); }]] },
      { t: '屏蔽词', d: '聊天里出现这些词会被打码成 ***（逗号分隔，保存后立即生效）。',
        f: [F('words', '屏蔽词', 'text', '词1,词2', '')],
        b: [['查看当前', function () { return call('/api/f16/block-words'); }],
            ['保存并生效', function (v) { return post('/api/f16/block-words', { words: v.words }).then(function (r) { blockWords1301 = String(v.words || '').split(/[,，\n]/).map(function (s) { return s.trim(); }).filter(Boolean); applyBlockWords(); return r; }); }]] },
      { t: '聊天背景（全局）', d: '所有聊天页的背景（颜色值或 https 图片地址），保存后立即应用，留空恢复默认。',
        f: [F('bg', '背景', 'text', '#f5f6f8 或 https://…', '')],
        b: [['查看当前', function () { return call('/api/f16/chat-bg'); }],
            ['保存并应用', function (v) { return post('/api/f16/chat-bg', { bg: v.bg }).then(function (r) { applyChatBg(v.bg); return r; }); }]] },
    ]],
    ['账号与安全', [
      { t: '登录设备记录', d: '最近登录的 IP 与时间。', f: [],
        b: [['查看', function () { return call('/api/f16/devices'); }]] },
      { t: '可信设备', d: '已标记为可信的设备列表。', f: [],
        b: [['查看', function () { return call('/api/f22/devices/trusted'); }]] },
      { t: '我的安全事件', d: '账号相关的安全事件记录。', f: [],
        b: [['查看', function () { return call('/api/f22/security/my-events'); }]] },
      { t: '密码强度检测', d: '只测强度，不要填正在使用的真实密码。',
        f: [F('password', '待测密码', 'password', '', '')],
        b: [['检测', function (v) { return post('/api/f22/security/password-score', { password: v.password }); }]] },
      { t: '账号注销状态 / 取消注销', d: '查看注销冷静期状态，或取消已提交的注销申请。', f: [],
        b: [['查看状态', function () { return call('/api/del34/status'); }],
            ['取消注销', function () { return confirmDo('确认取消注销申请？账号将恢复正常使用。').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/del34/cancel', {}); }); }]] },
      { t: '删除人脸模板', d: '删除全部人脸模板与照片（含备份），扫脸登录/支付立即失效，不可恢复。需支付密码。', f: [],
        b: [['删除', function () { return confirmDo('删除后所有人脸功能立即失效且不可恢复，确认删除？', true).then(function (ok) { if (!ok) throw new Error('已取消'); return pin('删除人脸模板'); }).then(function (pw) { if (pw === null) throw new Error('已取消'); return post('/api/face/template/delete', { pay_password: pw }); }); }]] },
      { t: '删除人脸照片', d: '删除四姿态人脸原图与特征，需支付密码，不可恢复。', f: [],
        b: [['删除', function () { return confirmDo('删除后扫脸登录/支付失效，需重新录入，确认删除？', true).then(function (ok) { if (!ok) throw new Error('已取消'); return pin('删除人脸照片'); }).then(function (pw) { if (pw === null) throw new Error('已取消'); return post('/api/v113/face/photos/delete', { pay_password: pw }); }); }]] },
      { t: '加速档位', d: '选择网络加速档位（节能/均衡/流畅/性能）。',
        f: [F('tier', '档位', 'select', '', 'balanced', [['eco', '节能'], ['balanced', '均衡'], ['smooth', '流畅'], ['performance', '性能']])],
        b: [['保存', function (v) { return post('/api/v113/accel/tier', { tier: v.tier }); }]] },
    ]],
  ];
  SECTIONS.push(
    ['钱包与支付', [
      { t: '钱包锁', d: '开启后消费扣款被拦截（还款/退款不受影响），解锁需支付密码。',
        f: [F('on', '状态', 'select', '', '1', [['1', '开启钱包锁'], ['0', '关闭（需支付密码）']])],
        b: [['保存', function (v) {
          if (v.on === '1') return confirmDo('开启后所有消费扣款将被拦截，确认开启？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/f14/wallet/lock', { on: true }); });
          return pin('关闭钱包锁').then(function (pw) { if (pw === null) throw new Error('已取消'); return post('/api/f14/wallet/lock', { on: false, pay_password: pw }); });
        }]] },
      { t: '支付通道', d: '站内支付通道清单与配置（站内币口径）。', f: [],
        b: [['查看', function () { return call('/api/vpay/channels'); }]] },
      { t: '我的资金流水', d: '只查本人的钱包与分桶流水。', f: [],
        b: [['查看', function () { return call('/api/vpay/ledger'); }]] },
      { t: '即时付款', d: '向站内用户付款（扣金额+手续费），需支付密码，重复提交不会重复扣款。',
        f: [F('to', '收款人用户 ID', 'number', '', ''), F('yuan', '金额（元）', 'number', '', ''), F('note', '备注', 'text', '', '')],
        b: [['付款', function (v) {
          var cents = yuanToCents(v.yuan); if (!(cents > 0)) throw new Error('金额不对');
          return confirmDo('确认向用户 ' + v.to + ' 付款 ¥' + (cents / 100).toFixed(2) + '（另含手续费）？')
            .then(function (ok) { if (!ok) throw new Error('已取消'); return pin('即时付款'); })
            .then(function (pw) { if (pw === null) throw new Error('已取消'); return post('/api/vpay/pay', { to: Number(v.to), amount_cents: cents, note: v.note, pay_password: pw }, true); });
        }]] },
      { t: '收款订单详情', d: '按订单 ID 查看自己参与的收款订单。',
        f: [F('id', '订单 ID', 'number', '', '')],
        b: [['查看', function (v) { return call('/api/pay/order-detail?id=' + encodeURIComponent(v.id)); }]] },
      { t: '我的优惠券 / 核销', d: '查看优惠券；核销须填真实订单流水号（钱包账单里的流水 ref 或 ID），抵扣以返现入账。',
        f: [F('grantId', '券 ID（核销时填）', 'number', '', ''), F('yuan', '订单金额（元）', 'number', '', ''), F('ref', '真实订单流水 ref', 'text', '', '')],
        b: [['查看我的券', function () { return call('/api/ops4/coupons/mine'); }],
            ['核销', function (v) { return confirmDo('确认用这张券核销该订单？核销后不可撤销。').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/ops4/coupons/' + encodeURIComponent(v.grantId) + '/use', { amountCents: yuanToCents(v.yuan), ref: v.ref }, true); }); }]] },
      { t: '活动中心', d: '进行中的活动；填活动 ID 可领取奖励。',
        f: [F('actId', '活动 ID（领取时填）', 'number', '', '')],
        b: [['查看活动', function () { return call('/api/ops4/activities'); }],
            ['领取奖励', function (v) { return post('/api/ops4/activities/' + encodeURIComponent(v.actId) + '/claim', {}, true); }]] },
      { t: '生成税单', d: '生成某个月的税单（月份须已结束，格式 2026-11；已缴月份不能重复生成）。',
        f: [F('period', '月份', 'text', '2026-11', '')],
        b: [['生成', function (v) { return confirmDo('确认生成 ' + v.period + ' 的税单？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/tax/bills/generate', { period: v.period }); }); }]] },
      { t: '我的等级', d: '成长等级、经验与可领取的升级奖励。', f: [],
        b: [['查看', function () { return call('/api/retention/level'); }]] },
      { t: '我的留言与回复', d: '给站长的留言及回复记录。', f: [],
        b: [['查看', function () { return call('/api/owner-inbox/mine'); }]] },
      { t: '免费领装扮', d: '只允许实付 0 元的装扮（SVIP 免费/活动款），付费件请走装扮商城。',
        f: [F('item_id', '装扮 ID', 'number', '', '')],
        b: [['领取', function (v) { return post('/api/dressup/claim', { item_id: Number(v.item_id) }, true); }]] },
      { t: '转盘次数兑换', d: '从抽奖账户按单次价兑换转盘次数（1–50 次），重复提交不会重复扣款。',
        f: [F('count', '兑换次数', 'number', '1', '1')],
        b: [['兑换', function (v) { return confirmDo('确认兑换 ' + v.count + ' 次转盘次数？将从抽奖账户扣款。').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/f16/wheel/exchange', { count: Number(v.count) }, true); }); }]] },
      { t: '转盘历史', d: '我的转盘抽奖记录与奖池。', f: [],
        b: [['查看', function () { return call('/api/v113/wheel/history'); }]] },
      { t: '彩蛋列表', d: '站内彩蛋及领取状态。', f: [],
        b: [['查看', function () { return call('/api/v113/egg/list'); }]] },
    ]],
    ['音乐', [
      { t: '我的歌单', d: '我创建的歌单。', f: [],
        b: [['查看', function () { return call('/api/music113/me/playlists'); }]] },
      { t: '收藏的歌单', d: '我收藏的歌单。', f: [],
        b: [['查看', function () { return call('/api/music113/me/favorite-playlists'); }]] },
      { t: '歌单排序', d: '按歌曲 ID 顺序重排自己歌单（逗号分隔，排在前面的先播）。',
        f: [F('pid', '歌单 ID', 'number', '', ''), F('ids', '歌曲 ID 顺序', 'text', '12,5,9', '')],
        b: [['保存排序', function (v) { var ids = String(v.ids || '').split(/[,，\s]+/).map(Number).filter(function (n) { return n > 0; }); return call('/api/music113/playlists/' + encodeURIComponent(v.pid) + '/items/order', { method: 'PUT', body: { song_ids: ids } }); }]] },
    ]],
    ['算力 · 加密 · 竞速', [
      { t: '算力激励', d: '我的算力积分、成就与每日任务。', f: [],
        b: [['查看', function () { return call('/api/compute1284/incentive'); }]] },
      { t: '算力排行榜', d: '算力贡献排行与我的名次。', f: [],
        b: [['查看', function () { return call('/api/compute1284/leaderboard'); }]] },
      { t: '杠杆爆仓/盈亏榜', d: '高波动杠杆的爆仓与盈亏榜单。', f: [],
        b: [['查看', function () { return call('/api/arena1186/leverage/board'); }]] },
      { t: '竞速回放', d: '按场次 ID 查看自己的竞速回放。',
        f: [F('race_id', '场次 ID', 'number', '', '')],
        b: [['查看回放', function (v) { return call('/api/arena1186/race/replay?race_id=' + encodeURIComponent(v.race_id)); }]] },
    ]],
    ['彩票与存储', [
      { t: '彩票祝福语', d: '彩票页祝福语与公告。', f: [],
        b: [['查看', function () { return call('/api/lottery1183/blessings'); }]] },
      { t: '大奖墙', d: '近期大奖记录。', f: [],
        b: [['查看', function () { return call('/api/f29/bigwins'); }]] },
      { t: '彩票保证金', d: '我的彩票保证金账户状态。', f: [],
        b: [['查看', function () { return call('/api/f29/margin'); }]] },
      { t: '我的存储空间', d: '存储配额与用量。', f: [],
        b: [['查看', function () { return call('/api/f29/storage/me'); }]] },
    ]],
    ['AI 代付（需先开启授权与限额）', [
      { t: 'AI 代付买商城商品', d: '在你设定的单笔/每日限额内由 AI 代付标准商城商品，超限会被拒绝；每笔有审计与通知。',
        f: [F('item_id', '商品 ID', 'text', '', '')],
        b: [['代付购买', function (v) { return confirmDo('确认让 AI 代付购买商品 ' + v.item_id + '？将按限额校验后扣款。').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/ai/agent/pay-shop', { item_id: v.item_id }, true); }); }]] },
      { t: 'AI 代付炒股', d: '在限额内由 AI 代付买卖站内模拟股票。',
        f: [F('code_key', '股票代码', 'text', '如 A:600519', ''), F('side', '方向', 'select', '', 'buy', [['buy', '买入'], ['sell', '卖出']]), F('shares', '股数', 'number', '', '')],
        b: [['代付交易', function (v) { return confirmDo('确认让 AI 代付' + (v.side === 'sell' ? '卖出' : '买入') + ' ' + v.code_key + ' ' + v.shares + ' 股？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/ai/agent/pay-stock', { code_key: v.code_key, side: v.side, shares: Number(v.shares) }, true); }); }]] },
    ]]
  );
  var TRADE_FIELDS = [F('code', '标的代码', 'text', '如 BTC', 'BTC'), F('side', '方向', 'select', '', 'long', [['long', '做多/买入'], ['short', '做空/卖出']]),
    F('qty', '数量', 'number', '', ''), F('price', '价格（空=现价）', 'number', '', ''), F('lev', '杠杆倍数', 'number', '1', '1')];
  function tradeBody(v, extra) {
    var b = { code: v.code, side: v.side, qty: Number(v.qty), lev: Number(v.lev) || 1 };
    if (Number(v.price) > 0) b.price = Number(v.price);
    return Object.assign(b, extra || {});
  }
  function tradeConfirm(text) { return confirmDo(text + '（站内模拟，保证金账户结算，可能强平）'); }
  SECTIONS.push(
    ['高级交易（站内模拟）', [
      { t: '取消要约收购', d: '只有收购方能取消，且已有股东预受时不可取消；冻结资金按规则退回。',
        f: [F('tender_id', '要约 ID', 'number', '', '')],
        b: [['取消要约', function (v) { return confirmDo('确认取消要约 ' + v.tender_id + '？', true).then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/equity/tender/cancel', { tender_id: Number(v.tender_id) }, true); }); }]] },
      { t: 'AMM 领取收益', d: '领取某标的 AMM 流动性收益。',
        f: [F('code', '标的代码', 'text', '如 BTC', 'BTC')],
        b: [['领取', function (v) { return post('/api/trade118/amm/claim', { code: v.code }, true); }]] },
      { t: '对手盘委托', d: '限价挂单进对手盘撮合，冻结保证金。', f: TRADE_FIELDS,
        b: [['下单', function (v) { return tradeConfirm('确认对手盘委托 ' + v.code + ' ' + v.qty + '？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/trade118/book/order', tradeBody(v), true); }); }]] },
      { t: '冰山委托', d: '只显示一部分数量的限价委托。',
        f: TRADE_FIELDS.concat([F('display_qty', '显示数量', 'number', '', '')]),
        b: [['下单', function (v) { return tradeConfirm('确认冰山委托 ' + v.code + ' ' + v.qty + '？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/trade118/iceberg/order', tradeBody(v, { display_qty: Number(v.display_qty) || undefined }), true); }); }]] },
      { t: '集合竞价委托', d: '进入集合竞价队列统一撮合。', f: TRADE_FIELDS,
        b: [['下单', function (v) { return tradeConfirm('确认集合竞价委托 ' + v.code + ' ' + v.qty + '？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/trade118/auction/order', tradeBody(v), true); }); }]] },
      { t: '竞价队列', d: '查看集合竞价排队情况（可按标的过滤）。',
        f: [F('code', '标的代码（可空）', 'text', '', '')],
        b: [['查看', function (v) { return call('/api/trade118/auction/queue' + (v.code ? '?code=' + encodeURIComponent(v.code) : '')); }]] },
      { t: '期货合约列表', d: '可交易的期货合约与到期天数。', f: [],
        b: [['查看', function () { return call('/api/trade118/futures/contracts'); }]] },
      { t: '期货移仓', d: '把期货持仓移到目标合约/月份（先平后开，盈亏落账）。',
        f: [F('position_id', '持仓 ID', 'number', '', ''), F('to_code', '目标合约代码（可空）', 'text', '', ''), F('to_month', '目标月份 YYYYMM（可空）', 'text', '202701', '')],
        b: [['移仓', function (v) { return tradeConfirm('确认移仓持仓 ' + v.position_id + '？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/trade118/futures/roll', { position_id: Number(v.position_id), to_code: v.to_code || undefined, to_month: v.to_month || undefined }, true); }); }]] },
      { t: '我的 IEO 认购', d: '我的 IEO 认购记录。', f: [],
        b: [['查看', function () { return call('/api/trade118/ieo/my'); }]] },
      { t: '保证金模式切换', d: '持仓逐仓/全仓切换（穿仓仓位不可切换）。',
        f: [F('position_id', '持仓 ID', 'number', '', ''), F('margin_mode', '模式', 'select', '', 'isolated', [['isolated', '逐仓'], ['cross', '全仓']])],
        b: [['切换', function (v) { return post('/api/trade118/margin-mode', { position_id: Number(v.position_id), margin_mode: v.margin_mode }, true); }]] },
      { t: '期权组合', d: '我的期权组合与各腿持仓。', f: [],
        b: [['查看', function () { return call('/api/trade118/option/combos'); }]] },
      { t: '关闭期权组合', d: '平掉整个期权组合并结算。',
        f: [F('combo_id', '组合 ID', 'text', '', '')],
        b: [['关闭组合', function (v) { return tradeConfirm('确认关闭期权组合 ' + v.combo_id + '？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/trade118/option/combo/close', { combo_id: v.combo_id }, true); }); }]] },
      { t: '永续合约下单', d: '永续合约开仓（保证金账户结算）。', f: TRADE_FIELDS,
        b: [['下单', function (v) { return tradeConfirm('确认永续开仓 ' + v.code + ' ' + v.qty + '？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/trade118/perp/order', tradeBody(v), true); }); }]] },
      { t: '排队委托', d: '进入撮合队列串行处理，返回队列 ID 可在交易页查状态。',
        f: TRADE_FIELDS.concat([F('type', '类型', 'select', '', 'market', [['market', '市价'], ['limit', '限价'], ['book', '对手盘']])]),
        b: [['入队', function (v) { return tradeConfirm('确认排队委托 ' + v.code + ' ' + v.qty + '？').then(function (ok) { if (!ok) throw new Error('已取消'); return post('/api/trade118/queue/order', tradeBody(v, { type: v.type }), true); }); }]] },
      { t: '追踪止盈设置', d: '给持仓设置追踪止盈（回撤比例 %，激活价可空；比例填 0 关闭）。',
        f: [F('position_id', '持仓 ID', 'number', '', ''), F('trail_pct', '回撤比例 %', 'number', '如 2', ''), F('trail_activation', '激活价（可空）', 'number', '', '')],
        b: [['保存', function (v) { return post('/api/trade118/trailing', { position_id: Number(v.position_id), trail_pct: Number(v.trail_pct), trail_activation: Number(v.trail_activation) || undefined }, true); }]] },
    ]],
    ['NFC 与蓝牙', [
      { t: '蓝牙配对记录', d: '我的蓝牙配对日志。', f: [],
        b: [['查看', function () { return call('/api/v114/bluetooth/pairings'); }]] },
      { t: '蓝牙传输记录', d: '我的蓝牙文件传输日志。', f: [],
        b: [['查看', function () { return call('/api/v114/bluetooth/transfers'); }]] },
      { t: 'NFC 名片凭证', d: '生成 5 分钟有效的名片凭证，对方碰一碰/粘贴凭证即可加好友。', f: [],
        b: [['生成凭证', function () { return post('/api/v114/nfc/card/credential', {}); }]] },
      { t: 'NFC 碰一碰加好友', d: '粘贴对方的名片凭证加好友。',
        f: [F('credential', '对方名片凭证', 'text', '', '')],
        b: [['加好友', function (v) { return post('/api/v114/nfc/friend/touch', { credential: v.credential }); }]] },
      { t: 'NFC 打卡', d: '在 NFC 标签处打卡（填地点名或标签 UID，每天每处一次）。',
        f: [F('place', '地点名', 'text', '', ''), F('tag_uid', '标签 UID（可空）', 'text', '', '')],
        b: [['打卡', function (v) { return post('/api/v114/nfc/checkin', { place: v.place, tag_uid: v.tag_uid || undefined }); }],
            ['打卡记录', function () { return call('/api/v114/nfc/checkins'); }]] },
      { t: 'NFC 载荷签名 / 验证', d: '给一段内容签名生成凭证，或验证别人给的载荷凭证。',
        f: [F('kind', '类型', 'select', '', 'custom', [['custom', '自定义'], ['theme', '主题'], ['wifi', 'WiFi'], ['homepage', '主页'], ['checkin', '打卡']]),
            F('text', '内容（签名时填）', 'text', '', ''), F('credential', '凭证（验证时填）', 'text', '', '')],
        b: [['签名', function (v) { return post('/api/v114/nfc/payload/sign', { kind: v.kind, payload: { text: v.text } }); }],
            ['验证', function (v) { return post('/api/v114/nfc/payload/verify', { credential: v.credential }); }]] },
      { t: 'NFC 红包', d: '发红包需支付密码、扣款托管，生成凭证给对方领取；领取粘贴凭证。重复提交不会重复扣款。',
        f: [F('yuan', '金额（元，发包时填）', 'number', '', ''), F('blessing', '祝福语', 'text', '恭喜发财，大吉大利', ''), F('credential', '红包凭证（领取时填）', 'text', '', '')],
        b: [['发红包', function (v) {
              var cents = yuanToCents(v.yuan); if (!(cents > 0)) throw new Error('金额不对');
              return confirmDo('确认发 NFC 红包 ¥' + (cents / 100).toFixed(2) + '？过期未领自动退回。')
                .then(function (ok) { if (!ok) throw new Error('已取消'); return pin('发 NFC 红包'); })
                .then(function (pw) { if (pw === null) throw new Error('已取消'); return post('/api/v114/nfc/redpacket/create', { amount_cents: cents, blessing: v.blessing, pay_password: pw }, true); });
            }],
            ['领红包', function (v) { return post('/api/v114/nfc/redpacket/claim', { credential: v.credential }, true); }]] },
      { t: '我的 NFC 标签', d: '登记标签或查看已登记标签（载荷加密存储）。',
        f: [F('tag_uid', '标签 UID（登记时填）', 'text', '', ''), F('name', '标签名', 'text', '', ''),
            F('kind', '类型', 'select', '', 'custom', [['custom', '自定义'], ['theme', '主题'], ['wifi', 'WiFi'], ['homepage', '主页'], ['checkin', '打卡']]),
            F('text', '载荷内容', 'text', '', '')],
        b: [['登记标签', function (v) { return post('/api/v114/nfc/tags', { tag_uid: v.tag_uid, name: v.name, kind: v.kind, payload: { text: v.text } }); }],
            ['查看标签', function () { return call('/api/v114/nfc/tags'); }]] },
    ]]
  );

  var flat1301 = [];
  SECTIONS.forEach(function (sec) { sec[1].forEach(function (a) { a.sec = sec[0]; flat1301.push(a); }); });

  window.openMoreHub1301 = function () {
    var html = '<h3>更多功能</h3><div class="b-meta" style="margin-bottom:8px;">以前没入口的功能都在这里，点开即可用；资金类会验支付密码且不会重复扣款。</div>' +
      '<div style="max-height:66vh;overflow:auto;">' +
      SECTIONS.map(function (sec) {
        return '<div class="wx-glabel" style="margin:12px 0 4px;">' + E(sec[0]) + '</div>' +
          sec[1].map(function (a) {
            var idx = flat1301.indexOf(a);
            return '<div class="board-item" style="cursor:pointer;padding:10px 12px;margin:6px 0;" onclick="openMoreAction1301(' + idx + ')"><b>' + E(a.t) + '</b><div class="b-meta">' + E(a.d) + '</div></div>';
          }).join('');
      }).join('') + '</div>';
    openModal(html);
  };
  window.openMoreAction1301 = function (idx) {
    var a = flat1301[idx]; if (!a) return;
    var conv = curConvKey(), gid = curGroupId();
    var fields = (a.f || []).map(function (f, i) {
      var def = f.def || '';
      if (!def && (f.k === 'key' || f.k === 'convKey')) def = conv;
      if (!def && f.k === 'gid') def = gid;
      var input = f.type === 'select'
        ? '<select id="mh1301f' + i + '">' + (f.options || []).map(function (o) { return '<option value="' + E(o[0]) + '"' + (String(o[0]) === String(def) ? ' selected' : '') + '>' + E(o[1]) + '</option>'; }).join('') + '</select>'
        : '<input id="mh1301f' + i + '" type="' + E(f.type) + '" placeholder="' + E(f.ph) + '" value="' + E(def) + '" autocomplete="off">';
      return '<div class="field"><label>' + E(f.label) + '</label>' + input + '</div>';
    }).join('');
    openModal('<h3>' + E(a.t) + '</h3><div class="b-meta" style="margin-bottom:8px;">' + E(a.d) + '</div>' + fields +
      '<div id="mh1301msg" class="b-meta" style="min-height:18px;"></div>' +
      '<div class="m-row" style="flex-wrap:wrap;gap:8px;">' +
      a.b.map(function (btn, bi) { return '<button class="' + (bi === 0 ? 'primary' : 'ghost') + '" onclick="runMoreAction1301(' + idx + ',' + bi + ')">' + E(btn[0]) + '</button>'; }).join('') +
      '<button class="ghost" onclick="openMoreHub1301()">返回</button></div>');
  };
  window.runMoreAction1301 = function (idx, bi) {
    var a = flat1301[idx]; if (!a || !a.b[bi]) return;
    var v = {};
    (a.f || []).forEach(function (f, i) { var el = $id('mh1301f' + i); v[f.k] = el ? el.value.trim() : ''; });
    var msg = $id('mh1301msg'); if (msg) msg.textContent = '处理中…';
    Promise.resolve().then(function () { return a.b[bi][1](v); })
      .then(function (data) { showResult(a.t + ' · ' + a.b[bi][0], data); })
      .catch(function (e) { if (msg) msg.textContent = errText(e); if (typeof toast === 'function') toast(errText(e)); });
  };

  /* 发现页唯一显眼入口（不重复注入） */
  function injectEntry1301() {
    var page = $id('pageWxdiscover'); if (!page || $id('moreHubEntry1301')) return;
    var wrap = document.createElement('div');
    wrap.className = 'wx-group'; wrap.id = 'moreHubEntry1301';
    wrap.innerHTML = '<div class="wx-entry" onclick="openMoreHub1301()"><span class="wx-ico"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></span>更多功能<span class="wx-entry-sub">钱包锁 · 优惠券 · 高级交易 · NFC 等全部功能</span><i>›</i></div>';
    var hot = $id('discHot1292');
    if (hot && hot.parentNode === page) page.insertBefore(wrap, hot.nextSibling);
    else page.appendChild(wrap);
  }
  function start1301() {
    injectEntry1301(); loadPrefs1301();
    var tries = 0;
    var timer = setInterval(function () {
      injectEntry1301(); loadPrefs1301(); applyBlockWords();
      if (++tries > 30 && prefsLoaded1301) clearInterval(timer);
    }, 3000);
    var msgList = $id('msgList');
    if (msgList && window.MutationObserver) new MutationObserver(function () { applyBlockWords(); }).observe(msgList, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start1301);
  else start1301();
})();
