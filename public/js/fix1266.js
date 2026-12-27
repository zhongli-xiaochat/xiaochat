/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.35 报告补充：禁止给自己发私信（前端明确提示）。
   服务端 private:send 已以 SELF_DM_FORBIDDEN 拒绝且不落库；这里在打开会话前就拦，
   点自己的头像/资料卡「发消息」/旧「文件传输助手」入口都会看到明确提示，
   不再打开一个发不出去的自聊窗口。历史自发消息仍在库里，只是不能再发新的。 */
(function () {
  'use strict';
  if (window.__xcSelfDm1266) return; window.__xcSelfDm1266 = true;
  var MSG = '不能给自己发私信';
  function myId() {
    try { return (typeof me !== 'undefined' && me && me.id) ? Number(me.id) : 0; } catch (e) { return 0; }
  }
  function say() { if (typeof window.toast === 'function') window.toast(MSG); }
  function wrap() {
    if (typeof window.openChat !== 'function' || window.openChat.__xcSelfDm1266) return false;
    var raw = window.openChat;
    var wrapped = function (kind, id) {
      var mine = myId();
      if (kind === 'private' && mine && Number(id) === mine) { say(); return Promise.resolve(false); }
      return raw.apply(this, arguments);
    };
    wrapped.__xcSelfDm1266 = true;
    window.openChat = wrapped;
    return true;
  }
  /* 旧「文件传输助手」按钮（工具箱/设置页）就是打开自聊，移除入口避免误导；
     动态生成的按钮（弹窗打开时才建）靠 MutationObserver 扫到即删。 */
  function sweep() {
    wrap();
    document.querySelectorAll('button').forEach(function (b) {
      if ((b.textContent || '').indexOf('文件传输助手') >= 0) b.remove();
    });
  }
  var t = null;
  var queue = function () { clearTimeout(t); t = setTimeout(sweep, 30); };
  new MutationObserver(queue).observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sweep);
  else sweep();
  window.__xcSelfDmMsg1266 = MSG;
})();
