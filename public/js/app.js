/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* ================= 基础 ================= */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* fix182：bundle 的 try{} 块使 const $/esc 不再跨脚本可见，显式挂 window 供
   features 与 tier2 子模块裸调用（此前 $ is not a function 连锁崩溃根因）。 */
window.$ = $; window.$id = $; window.esc = esc;
window.api = api; /* 1346: bundle try块内 function api 非全局,显式挂载供 music113/features 裸调用,修 _api26 is not a function */
/* 站长/管理员身份徽章：全站统一渲染，role 由接口下发（owner/admin），其余不显示 */
window.roleBadge = function (role) {
  if (role === 'owner') return ' <span class="role-badge rb-owner">站长</span>';
  if (role === 'admin') return ' <span class="role-badge rb-admin">管理员</span>';
  return '';
};
function peerRoleOf(uid) {
  const fl = (typeof friendsData !== 'undefined' && friendsData.friends) || [];
  const f = fl.find(x => x.friend_id === uid);
  if (f && f.role) return f.role;
  const cl = (typeof conversations !== 'undefined' && conversations) || [];
  const c = cl.find(x => x.kind === 'private' && x.id === uid);
  return (c && c.role) || '';
}

/* (20) 精装修统一图标库：24 网格 / 1.5px 等粗线性 / 圆角端点——全站 UI 图标单一来源，禁止再用 emoji 当图标 */
const IC20 = {"chat":"<path d=\"M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 8.5-8.5 8.38 8.38 0 0 1 8.5 8.5Z\"/>","users":"<path d=\"M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/><path d=\"M23 21v-2a4 4 0 0 0-3-3.87\"/><path d=\"M16 3.13a4 4 0 0 1 0 7.75\"/>","user":"<path d=\"M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2\"/><circle cx=\"12\" cy=\"7\" r=\"4\"/>","compass":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><polygon points=\"16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76\"/>","wallet":"<path d=\"M21 12V7H5a2 2 0 0 1 0-4h14v4\"/><path d=\"M3 5v14a2 2 0 0 0 2 2h16v-5\"/><path d=\"M18 12a2 2 0 0 0 0 4h4v-4Z\"/>","star":"<polygon points=\"12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2\"/>","sliders":"<line x1=\"4\" y1=\"21\" x2=\"4\" y2=\"14\"/><line x1=\"4\" y1=\"10\" x2=\"4\" y2=\"3\"/><line x1=\"12\" y1=\"21\" x2=\"12\" y2=\"12\"/><line x1=\"12\" y1=\"8\" x2=\"12\" y2=\"3\"/><line x1=\"20\" y1=\"21\" x2=\"20\" y2=\"16\"/><line x1=\"20\" y1=\"12\" x2=\"20\" y2=\"3\"/><line x1=\"1\" y1=\"14\" x2=\"7\" y2=\"14\"/><line x1=\"9\" y1=\"8\" x2=\"15\" y2=\"8\"/><line x1=\"17\" y1=\"16\" x2=\"23\" y2=\"16\"/>","moon":"<path d=\"M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z\"/>","sun":"<circle cx=\"12\" cy=\"12\" r=\"4\"/><path d=\"M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41\"/>","ban":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><line x1=\"4.9\" y1=\"4.9\" x2=\"19.1\" y2=\"19.1\"/>","device":"<rect x=\"6\" y=\"2\" width=\"12\" height=\"20\" rx=\"2.5\"/><path d=\"M11 18.5h2\"/>","info":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><line x1=\"12\" y1=\"16\" x2=\"12\" y2=\"12\"/><line x1=\"12\" y1=\"8\" x2=\"12.01\" y2=\"8\"/>","crown":"<path d=\"m3 5 3.6 11h10.8L21 5l-6.2 4.6L12 4.2 9.2 9.6 3 5Z\"/><path d=\"M5.5 20h13\"/>","bag":"<path d=\"M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z\"/><path d=\"M3 6h18\"/><path d=\"M16 10a4 4 0 0 1-8 0\"/>","ticket":"<path d=\"M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2.2a2.8 2.8 0 0 0 0 5.6V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2.2a2.8 2.8 0 0 0 0-5.6V8Z\"/><path d=\"M13.5 7.5v2M13.5 11v2M13.5 15v1.5\" stroke-dasharray=\"0.1 3.4\"/>","sparkles":"<path d=\"M12 3.5 13.8 8.7 19 10.5l-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8L12 3.5Z\"/><path d=\"M18.6 15.4l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2Z\"/>","globe":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M2 12h20\"/><path d=\"M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z\"/>","image":"<rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><circle cx=\"8.5\" cy=\"8.5\" r=\"1.5\"/><path d=\"m21 15-5-5L5 21\"/>","folder":"<path d=\"M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z\"/>","calendar":"<rect x=\"3\" y=\"4\" width=\"18\" height=\"18\" rx=\"2\"/><line x1=\"16\" y1=\"2\" x2=\"16\" y2=\"6\"/><line x1=\"8\" y1=\"2\" x2=\"8\" y2=\"6\"/><line x1=\"3\" y1=\"10\" x2=\"21\" y2=\"10\"/>","camera":"<path d=\"M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z\"/><circle cx=\"12\" cy=\"13\" r=\"4\"/>","pin":"<path d=\"M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z\"/><circle cx=\"12\" cy=\"10\" r=\"3\"/>","mega":"<path d=\"m3 11 18-5v12L3 14v-3z\"/><path d=\"M11.6 16.8a3 3 0 1 1-5.8-1.6\"/>","gamepad":"<line x1=\"6\" y1=\"12\" x2=\"10\" y2=\"12\"/><line x1=\"8\" y1=\"10\" x2=\"8\" y2=\"14\"/><line x1=\"15\" y1=\"13\" x2=\"15.01\" y2=\"13\"/><line x1=\"18\" y1=\"11\" x2=\"18.01\" y2=\"11\"/><path d=\"M17.32 5H6.68a4 4 0 0 0-3.98 3.59C2.61 9.42 2 14.46 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.41-1.41A2 2 0 0 1 9.83 16h4.34a2 2 0 0 1 1.41.59L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.54-.61-6.58-.69-7.26A4 4 0 0 0 17.32 5Z\"/>","tv":"<rect x=\"2\" y=\"7\" width=\"20\" height=\"14\" rx=\"2\"/><polyline points=\"17 2 12 7 7 2\"/>","video":"<polygon points=\"23 7 16 12 23 17 23 7\"/><rect x=\"1\" y=\"5\" width=\"15\" height=\"14\" rx=\"2\"/>","gem":"<path d=\"M6 3h12l4 6-10 13L2 9Z\"/><path d=\"M11 3 8 9l4 13 4-13-3-6\"/><path d=\"M2 9h20\"/>","landmark":"<line x1=\"3\" y1=\"22\" x2=\"21\" y2=\"22\"/><line x1=\"6\" y1=\"18\" x2=\"6\" y2=\"11\"/><line x1=\"10\" y1=\"18\" x2=\"10\" y2=\"11\"/><line x1=\"14\" y1=\"18\" x2=\"14\" y2=\"11\"/><line x1=\"18\" y1=\"18\" x2=\"18\" y2=\"11\"/><polygon points=\"12 2 20 7 4 7\"/>","card":"<rect x=\"1\" y=\"4\" width=\"22\" height=\"16\" rx=\"2\"/><line x1=\"1\" y1=\"10\" x2=\"23\" y2=\"10\"/>","playrect":"<rect x=\"2\" y=\"4\" width=\"20\" height=\"16\" rx=\"2\"/><path d=\"m10 9.5 5 2.5-5 2.5v-5Z\"/>","chart":"<path d=\"M3 3v18h18\"/><polyline points=\"5 15 10 9 13.5 12.5 19 6\"/><polyline points=\"14.5 6 19 6 19 10.5\"/>","flame":"<path d=\"M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z\"/>","award":"<circle cx=\"12\" cy=\"8\" r=\"6\"/><path d=\"M15.48 12.89 17 22l-5-3-5 3 1.52-9.11\"/>","store":"<path d=\"M4 7 5.6 3h12.8L20 7\"/><path d=\"M4.5 7v13h15V7\"/><path d=\"M3.5 7a2.6 2.6 0 0 0 5.2 0 2.6 2.6 0 0 0 5.1 0 2.6 2.6 0 0 0 5.2 0\"/><path d=\"M9.5 20v-5.5h5V20\"/>","banknote":"<rect x=\"2\" y=\"6\" width=\"20\" height=\"12\" rx=\"2\"/><circle cx=\"12\" cy=\"12\" r=\"2.6\"/><path d=\"M6 12h.01M18 12h.01\"/>","music":"<path d=\"M9 18V5l12-2v13\"/><circle cx=\"6\" cy=\"18\" r=\"3\"/><circle cx=\"18\" cy=\"16\" r=\"3\"/>","utensils":"<path d=\"M5 2v6.5A1.5 1.5 0 0 0 6.5 10h0A1.5 1.5 0 0 0 8 8.5V2\"/><path d=\"M6.5 2v20\"/><path d=\"M19.5 15V2.5a4.5 4.5 0 0 0-3.5 4.4V13a2 2 0 0 0 2 2h1.5Zm0 0v6.5\"/>","news":"<path d=\"M4 22h15a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H9a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-9\"/><path d=\"M18 14h-7\"/><path d=\"M15 18h-4\"/><path d=\"M10 6h7v4h-7V6Z\"/>","heart":"<path d=\"M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z\"/>","gift":"<polyline points=\"20 12 20 22 4 22 4 12\"/><rect x=\"2\" y=\"7\" width=\"20\" height=\"5\"/><line x1=\"12\" y1=\"22\" x2=\"12\" y2=\"7\"/><path d=\"M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z\"/><path d=\"M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z\"/>","upload":"<path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/><polyline points=\"17 8 12 3 7 8\"/><line x1=\"12\" y1=\"3\" x2=\"12\" y2=\"15\"/>","lock":"<rect x=\"3\" y=\"11\" width=\"18\" height=\"11\" rx=\"2\"/><path d=\"M7 11V7a5 5 0 0 1 10 0v4\"/>","unlock":"<rect x=\"3\" y=\"11\" width=\"18\" height=\"11\" rx=\"2\"/><path d=\"M7 11V7a5 5 0 0 1 9.9-1\"/>","palette":"<circle cx=\"12\" cy=\"12\" r=\"9.5\"/><circle cx=\"7.8\" cy=\"10.2\" r=\"1.15\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"11.2\" cy=\"6.8\" r=\"1.15\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"15.8\" cy=\"8.2\" r=\"1.15\" fill=\"currentColor\" stroke=\"none\"/><path d=\"M12 21.5a2.6 2.6 0 0 1 0-5.2h2a3.4 3.4 0 0 0 3.4-3.4c0-.5-.07-1-.2-1.4\"/>","map":"<polygon points=\"1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6\"/><line x1=\"8\" y1=\"2\" x2=\"8\" y2=\"18\"/><line x1=\"16\" y1=\"6\" x2=\"16\" y2=\"22\"/>","scan":"<path d=\"M3 7V5a2 2 0 0 1 2-2h2\"/><path d=\"M17 3h2a2 2 0 0 1 2 2v2\"/><path d=\"M21 17v2a2 2 0 0 1-2 2h-2\"/><path d=\"M7 21H5a2 2 0 0 1-2-2v-2\"/><line x1=\"7\" y1=\"12\" x2=\"17\" y2=\"12\"/>","radio":"<circle cx=\"12\" cy=\"12\" r=\"2\"/><path d=\"M7.76 7.76a6 6 0 0 0 0 8.48M16.24 7.76a6 6 0 0 1 0 8.48M4.93 4.93a10 10 0 0 0 0 14.14M19.07 4.93a10 10 0 0 1 0 14.14\"/>","wrench":"<path d=\"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z\"/>","grid":"<rect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/>","qr":"<rect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/><path d=\"M14 14h3.5v3.5H14zM21 14v.5M14 21h.5M18.5 18.5H21V21h-2.5z\"/>","smile":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M8 14s1.5 2 4 2 4-2 4-2\"/><line x1=\"9\" y1=\"9\" x2=\"9.01\" y2=\"9\"/><line x1=\"15\" y1=\"9\" x2=\"15.01\" y2=\"9\"/>","mic":"<path d=\"M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z\"/><path d=\"M19 10v2a7 7 0 0 1-14 0v-2\"/><line x1=\"12\" y1=\"19\" x2=\"12\" y2=\"23\"/><line x1=\"8\" y1=\"23\" x2=\"16\" y2=\"23\"/>","clip":"<path d=\"m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48\"/>","record":"<circle cx=\"12\" cy=\"12\" r=\"8\"/><circle cx=\"12\" cy=\"12\" r=\"3.2\" fill=\"currentColor\" stroke=\"none\"/>","envelope":"<rect x=\"2\" y=\"4\" width=\"20\" height=\"16\" rx=\"2\"/><path d=\"m22 7-10 6L2 7\"/>","exchange":"<path d=\"M17 2.5 21 6.5l-4 4\"/><path d=\"M21 6.5H9a5 5 0 0 0-5 5\"/><path d=\"m7 21.5-4-4 4-4\"/><path d=\"M3 17.5h12a5 5 0 0 0 5-5\"/>","idcard":"<rect x=\"2\" y=\"4\" width=\"20\" height=\"16\" rx=\"2\"/><circle cx=\"8\" cy=\"11\" r=\"2\"/><path d=\"M5.6 16.6c.5-1.3 1.3-1.9 2.4-1.9s1.9.6 2.4 1.9\"/><path d=\"M14.5 9.5H19M14.5 13H19\"/>","layers":"<polygon points=\"12 2 2 7.5 12 13 22 7.5 12 2\"/><polyline points=\"2 12.5 12 18 22 12.5\"/><polyline points=\"2 17.5 12 23 22 17.5\"/>","dice":"<rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"4\"/><circle cx=\"8.3\" cy=\"8.3\" r=\"1.4\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"15.7\" cy=\"8.3\" r=\"1.4\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"8.3\" cy=\"15.7\" r=\"1.4\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"15.7\" cy=\"15.7\" r=\"1.4\" fill=\"currentColor\" stroke=\"none\"/>","wheel":"<circle cx=\"12\" cy=\"12\" r=\"9.5\"/><circle cx=\"12\" cy=\"12\" r=\"2.6\"/><path d=\"M12 2.5v7M22 12h-7.4M12 21.5v-7M2 12h7.4\"/>","shield":"<path d=\"M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z\"/>","clock":"<circle cx=\"12\" cy=\"12\" r=\"10\"/><polyline points=\"12 6 12 12 16 14\"/>","list":"<line x1=\"8\" y1=\"6\" x2=\"21\" y2=\"6\"/><line x1=\"8\" y1=\"12\" x2=\"21\" y2=\"12\"/><line x1=\"8\" y1=\"18\" x2=\"21\" y2=\"18\"/><line x1=\"3.5\" y1=\"6\" x2=\"3.51\" y2=\"6\"/><line x1=\"3.5\" y1=\"12\" x2=\"3.51\" y2=\"12\"/><line x1=\"3.5\" y1=\"18\" x2=\"3.51\" y2=\"18\"/>","pencil":"<path d=\"M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z\"/>","trash":"<path d=\"M3 6h18\"/><path d=\"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6\"/><path d=\"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2\"/>","flag":"<path d=\"M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z\"/><line x1=\"4\" y1=\"22\" x2=\"4\" y2=\"15\"/>","bookmark":"<path d=\"M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z\"/>","send":"<line x1=\"22\" y1=\"2\" x2=\"11\" y2=\"13\"/><polygon points=\"22 2 15 22 11 13 2 9 22 2\"/>","plus":"<path d=\"M12 5v14M5 12h14\"/>","search":"<circle cx=\"11\" cy=\"11\" r=\"7\"/><path d=\"m21 21-4.3-4.3\"/>","cat":"<circle cx=\"12\" cy=\"13.5\" r=\"6.5\"/><path d=\"M6.2 9.2 5.2 4l4.6 2.4M17.8 9.2 18.8 4l-4.6 2.4\"/>","bow":"<circle cx=\"12\" cy=\"12\" r=\"2.1\"/><path d=\"M10.2 10.8 4 6.8v10.4l6.2-4M13.8 10.8 20 6.8v10.4l-6.2-4\"/>","check":"<polyline points=\"20 6 9 17 4 12\"/>","bolt":"<polygon points=\"13 2 3 14 12 14 11 22 21 10 12 10 13 2\"/>","tag":"<path d=\"M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8 8a2 2 0 0 0 2.828 0l7.172-7.172a2 2 0 0 0 0-2.828l-8.172-8.172z\"/><circle cx=\"7\" cy=\"7\" r=\"1.6\"/>","eye":"<path d=\"M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>","leaf":"<path d=\"M11 20A7 7 0 0 1 4.5 13.5C4.5 9 8 5 13.5 4c2.8-.5 5.5-.3 5.5-.3s0 2.7-.5 5.3C17.7 13.5 15 18 11 20Z\"/><path d=\"M4 21c3.5-5.5 7.5-9 12-11\"/>","monitor":"<rect x=\"2\" y=\"3\" width=\"20\" height=\"14\" rx=\"2\"/><path d=\"M8 21h8M12 17v4\"/>","download":"<path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/><polyline points=\"7 10 12 15 17 10\"/><line x1=\"12\" y1=\"15\" x2=\"12\" y2=\"3\"/>","save":"<path d=\"M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z\"/><polyline points=\"17 21 17 13 7 13 7 21\"/><polyline points=\"7 3 7 8 15 8\"/>","heartFill":"<path d=\"M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z\" fill=\"currentColor\" stroke=\"none\"/>","starFill":"<polygon points=\"12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2\" fill=\"currentColor\" stroke=\"none\"/>","volume":"<polygon points=\"11 5 6 9 2 9 2 15 6 15 11 19 11 5\"/><path d=\"M15.54 8.46a5 5 0 0 1 0 7.07\"/>","volumeX":"<polygon points=\"11 5 6 9 2 9 2 15 6 15 11 19 11 5\"/><line x1=\"23\" y1=\"9\" x2=\"17\" y2=\"15\"/><line x1=\"17\" y1=\"9\" x2=\"23\" y2=\"15\"/>"};
window.ic20 = (n, size = 20) => '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (IC20[n] || '') + '</svg>';
const ic20 = window.ic20;
/* 图标 HTML 安全渲染：只放行 ic20() 生成的站内线性 SVG，其余（emoji/用户数据）一律 esc 成文本。
   修复灵动岛 esc(ic20(...)) 把 SVG 源码当文本弹出遮挡页面（5.0.3 真机截图）。 */
window.iconHtml20 = function (icon) {
  const v = String(icon || '');
  if (/^<svg viewBox="0 0 24 24" width="\d+" height="\d+" fill="none" stroke="currentColor" stroke-width="1\.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">[\s\S]*<\/svg>$/.test(v)
      && !/<script|\son\w+\s*=|javascript:/i.test(v)) return v;
  return esc(v);
};
IC20.link = '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>';
IC20.share = '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>';
IC20.play = '<polygon points="7 4 20 12 7 20 7 4" fill="currentColor" stroke="none"/>';
IC20.car = '<path d="M5 11l1.6-4.2A2 2 0 0 1 8.5 5.5h7a2 2 0 0 1 1.9 1.3L19 11"/><path d="M4 11h16a1 1 0 0 1 1 1v5h-2.2"/><path d="M3 12v5h2.2"/><circle cx="7.5" cy="17.5" r="1.8"/><circle cx="16.5" cy="17.5" r="1.8"/><path d="M9.3 17.5h5.4"/>';
IC20.gear = '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>';
/* (32) 补齐本轮用到的线性图标：红包/文件/回退/主页 */
IC20.redpacket = '<rect x="3" y="5" width="18" height="15" rx="2.5"/><path d="M3 8.5 12 14l9-5.5"/><circle cx="12" cy="14.5" r="1.6"/>';
IC20.file = '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>';
IC20.undo = '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>';
IC20.home = '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/>';
IC20.balance = '<path d="M12 3v18"/><path d="M8 21h8"/><path d="m5 7 7-4 7 4"/><path d="M3 13l2-6 2 6a3.2 3.2 0 0 1-4 0Z"/><path d="M17 13l2-6 2 6a3.2 3.2 0 0 1-4 0Z"/>';
IC20.phone = '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>';
IC20.bell = '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>';
IC20.target = '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>';
/* 成长吉祥物（后端 mascot.emoji 是数据）渲染为矢量图标，UI 层不出现 emoji */
window.mascotIc20 = (emoji, size = 15) => ic20(({ '⭐': 'starFill', '🌟': 'starFill', '🌙': 'moon', '☀️': 'sun', '☀': 'sun', '👑': 'crown', '🐱': 'cat', '🎀': 'bow', '🔥': 'flame' })[emoji] || 'starFill', size);
const fmtTime = ts => {
  const d = new Date(ts), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const hh = String(d.getHours()).padStart(2, '0'), mm = String(d.getMinutes()).padStart(2, '0');
  return sameDay ? hh + ':' + mm : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hh + ':' + mm;
};
/* 头像 URL 白名单 + 属性转义（存储型 XSS 防线）：只认站内上传/静态路径与 https 外链，
   且不含空白/引号/尖括号等可跳出属性的字符；不合规的一律降级为首字占位图。
   avatarUrl() 返回值已 esc()，可直接拼进 innerHTML 的 src="..."；
   给 el.src 属性赋值时用 avatarUrlRaw()（属性赋值不经 HTML 解析，不能带 &amp; 实体）。 */
const avatarUrlRaw = (u, name) => {
  const s = String(u || '').trim();
  if (/^(?:\/(?:uploads|img|assets)\/[^\s"'<>`\\]+|https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[^\s"'<>`\\]*)?)$/i.test(s)) return s;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#ffd3e4"/><text x="40" y="52" font-size="34" text-anchor="middle">${esc((name || '?').slice(0, 1))}</text></svg>`);
};
const avatarUrl = (u, name) => esc(avatarUrlRaw(u, name));
window.avatarUrlRaw = avatarUrlRaw; window.avatarUrl = avatarUrl; /* fix182 同上：const 不跨 bundle 块 */
let _toastTimer=null; function toast(t) { const el = $('toast'); el.textContent = t; el.classList.remove('hidden'); clearTimeout(_toastTimer); _toastTimer=setTimeout(() => el.classList.add('hidden'), 2200); }
function openModal(html) {
  const box = $('modalBox');
  /* 结构重构（本轮）：弹窗 = 独立标题栏（右上角玻璃 ✕，热区 40px）+ 内容滚动区。
     旧做法 ✕ 用 sticky+float+负边距浮在内容上，会压住第一行内容（音乐列表首行按钮被压实测）；
     同时剥离「只有关闭按钮」的底部 .m-row 白栏——它与玻璃设计割裂（用户红圈两处），关闭统一走 ✕。
     含其它操作按钮的 .m-row 保留（那是操作区不是关闭栏）。 */
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  tmp.querySelectorAll('.m-row').forEach(row => {
    const btns = [...row.querySelectorAll('button')];
    if (btns.length && btns.every(b => /closeModal\(\)/.test(b.getAttribute('onclick') || '') && b.textContent.trim() === '关闭')) row.remove();
  });
  const noX = !!tmp.querySelector('[data-no-modal-x]');
  box.innerHTML = '';
  if (!noX) {
    const bar = document.createElement('div');
    bar.className = 'modal-xbar';
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'modal-x'; x.title = '关闭'; x.setAttribute('aria-label', '关闭'); x.textContent = '✕';
    x.onclick = () => { /* v1.21.4 新手引导点 ✕ 也算跳过，落标记不再每次冷启动重弹盖页 */
      const ob = box.querySelector('[data-onboard]');
      if (ob && ob.dataset.flag) { try { localStorage.setItem(ob.dataset.flag, '1'); } catch (e) {} }
      closeModal(); };
    bar.appendChild(x);
    box.appendChild(bar);
  }
  const body = document.createElement('div');
  body.className = 'modal-body';
  body.innerHTML = tmp.innerHTML;
  box.appendChild(body);
  $('modalMask').classList.remove('hidden');
}
function closeModal() { $('modalMask').classList.add('hidden'); }

/* ===== 应用内统一弹窗组件（全站唯一口径，替代浏览器原生输入/确认/提示框） =====
   uiPrompt(title, {def, placeholder, multiline, password, numeric, okText}) → Promise<string|null>（取消=null）
   uiConfirm(msg, {title, okText, cancelText, danger}) → Promise<boolean>
   uiAlert(msg, {title, okText}) → Promise<void>
   uiShowValue(title, value, {hint}) → Promise<void>（只读展示 + 一键复制）
   uiPick({title, options:[{value,label,sub}], multiple, def}) → Promise<value|value[]|null>（苹果式点选，禁止手打代码/序号选择）
   弹层走独立 #uiMask（z-index 96 > 弹窗 80 / PIN 盘 90），打开时底部 Tab 自动收起（CSS :has 规则）。 */
let _uiDone = null; let _uiChain = Promise.resolve();
function _uiOpen(cfg) { const run = () => _uiOpenNow(cfg); const p = _uiChain.then(run, run); _uiChain = p.then(()=>{},()=>{}); return p; }
function _uiOpenNow(cfg) {
  return new Promise(resolve => {
    _uiDone = resolve;
    const mask = $('uiMask');
    $('uiTitle').textContent = cfg.title || '';
    $('uiTitle').style.display = cfg.title ? '' : 'none';
    $('uiMsg').textContent = cfg.msg || '';
    $('uiMsg').style.display = cfg.msg ? '' : 'none';
    const inp = $('uiInput'), area = $('uiArea');
    inp.classList.add('hidden'); area.classList.add('hidden');
    let field = null;
    if (cfg.input) {
      field = cfg.multiline ? area : inp;
      field.classList.remove('hidden');
      field.value = cfg.def != null ? String(cfg.def) : '';
      field.placeholder = cfg.placeholder || '';
      if (field === inp) {
        inp.type = cfg.password ? 'password' : 'text';
        inp.inputMode = cfg.numeric ? 'numeric' : '';
      }
    }
    const ok = $('uiOk'), cancel = $('uiCancel');
    ok.textContent = cfg.okText || '确定';
    ok.classList.toggle('danger-btn', !!cfg.danger);
    cancel.textContent = cfg.cancelText || '取消';
    cancel.style.display = cfg.hideCancel ? 'none' : '';
    mask.classList.remove('hidden');
    if (field) setTimeout(() => { field.focus(); if (field === inp) field.select(); }, 60);
    /* (13) 危险确认默认焦点落在「取消」，防回车/误触直接执行删除 */
    else if (cfg.danger) setTimeout(() => { try { cancel.focus(); } catch {} }, 60);
  });
}
function _uiClose(val) {
  $('uiMask').classList.add('hidden');
  const r = _uiDone; _uiDone = null;
  if (r) r(val);
}
function _uiFieldVal() {
  const inp = $('uiInput'), area = $('uiArea');
  if (!area.classList.contains('hidden')) return area.value;
  if (!inp.classList.contains('hidden')) return inp.value;
  return null;
}
document.addEventListener('DOMContentLoaded', () => {
  const ok = $('uiOk'), cancel = $('uiCancel'), mask = $('uiMask');
  if (!ok) return;
  ok.onclick = () => { const v = _uiFieldVal(); _uiClose(v === null ? true : v); };
  cancel.onclick = () => _uiClose(null);
  mask.addEventListener('click', e => { if (e.target === mask) _uiClose(null); });
  [$('uiInput'), $('uiArea')].forEach(f => f && f.addEventListener('keydown', e => {
    if (e.key === 'Enter' && f.tagName === 'INPUT') { e.preventDefault(); ok.click(); }
  }));
});
function uiPrompt(title, opts = {}) {
  return _uiOpen({ title, input: true, def: opts.def, placeholder: opts.placeholder || '', multiline: !!opts.multiline, password: !!opts.password, numeric: !!opts.numeric, okText: opts.okText });
}
function uiConfirm(msg, opts = {}) {
  return _uiOpen({ title: opts.title || '请确认', msg, okText: opts.okText, cancelText: opts.cancelText, danger: !!opts.danger })
    .then(v => v !== null && v !== false);
}
function uiAlert(msg, opts = {}) {
  return _uiOpen({ title: opts.title || '提示', msg, okText: opts.okText || '知道了', hideCancel: true }).then(() => {});
}
function uiShowValue(title, value, opts = {}) {
  return _uiOpen({ title, msg: opts.hint || '', input: true, def: value, okText: '复制' }).then(v => {
    if (v !== null) {
      const txt = String(value);
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(() => toast('已复制到剪贴板')).catch(() => {});
      else toast('请长按上方文本复制');
    }
  });
}

/* uiPick({title, sub, options:[{value,label,sub,danger}], multiple, def, okText, danger, searchable})
   苹果式点选：底部弹层，≤4 项单选走分段控件，其余走选项卡片列表勾选；点选后点「确定」。
   单选 → Promise<value|null>；多选 → Promise<value[]|null>（取消=null）。全站禁止手打代码/序号做选择，一律走这里。 */
function uiPick(opts = {}) {
  const options = (opts.options || []).map(o => (o && typeof o === 'object' && 'value' in o) ? o : { value: o, label: String(o) });
  const multiple = !!opts.multiple;
  const sel = new Set();
  const defs = opts.def === undefined ? [] : (Array.isArray(opts.def) ? opts.def : [opts.def]);
  options.forEach((o, i) => { if (defs.some(d => d === o.value)) sel.add(i); });
  return new Promise(resolve => {
    const mask = document.createElement('div');
    mask.setAttribute('role', 'dialog'); mask.setAttribute('aria-modal', 'true');
    mask.style.cssText = 'position:fixed;inset:0;z-index:192200; /* (v1.23.2) 点选弹层同理盖住业务全屏页 */background:rgba(0,0,0,.45);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:flex;align-items:flex-end;justify-content:center;';
    const card = document.createElement('div');
    card.style.cssText = 'width:min(540px,100%);max-height:88dvh;display:flex;flex-direction:column;box-sizing:border-box;background:var(--panel,#fff);color:var(--text,#111);border-radius:26px 26px 0 0;padding:10px 16px calc(16px + env(safe-area-inset-bottom));box-shadow:0 -12px 40px rgba(0,0,0,.25);';
    const grab = document.createElement('div');
    grab.style.cssText = 'width:40px;height:5px;border-radius:3px;background:var(--border,#d1d1d6);margin:2px auto 12px;flex:none;';
    card.appendChild(grab);
    if (opts.title) { const h = document.createElement('div'); h.textContent = opts.title; h.style.cssText = 'font-size:17px;font-weight:700;text-align:center;margin-bottom:4px;overflow-wrap:anywhere;'; card.appendChild(h); }
    if (opts.sub) { const s = document.createElement('div'); s.textContent = opts.sub; s.style.cssText = 'font-size:13px;color:var(--muted,#8a8a8e);text-align:center;margin-bottom:10px;line-height:1.5;overflow-wrap:anywhere;'; card.appendChild(s); }
    let search = null;
    if (opts.searchable && options.length > 6) {
      search = document.createElement('input');
      search.placeholder = '搜索…'; search.autocomplete = 'off';
      search.style.cssText = 'width:100%;box-sizing:border-box;border:1px solid var(--border,#e5e5ea);border-radius:12px;padding:10px 12px;font-size:15px;margin:6px 0 10px;background:var(--bg,#f2f2f7);color:var(--text,#111);outline:none;flex:none;';
      card.appendChild(search);
    }
    const list = document.createElement('div');
    const seg = !multiple && options.length > 1 && options.length <= 4 && !options.some(o => o.sub);
    list.style.cssText = seg
      ? 'display:flex;gap:4px;background:var(--bg,#f2f2f7);border-radius:14px;padding:4px;margin:8px 0 14px;flex:none;'
      : 'display:flex;flex-direction:column;gap:8px;overflow-y:auto;-webkit-overflow-scrolling:touch;margin:8px 0 14px;padding:2px;';
    card.appendChild(list);
    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;gap:10px;flex:none;';
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = opts.cancelText || '取消';
    cancel.style.cssText = 'flex:1;border:0;border-radius:14px;padding:14px;font-size:16px;font-weight:600;background:var(--bg,#f2f2f7);color:var(--text,#111);cursor:pointer;';
    const ok = document.createElement('button'); ok.type = 'button'; ok.textContent = opts.okText || '确定';
    ok.style.cssText = 'flex:2;border:0;border-radius:14px;padding:14px;font-size:16px;font-weight:700;color:#fff;cursor:pointer;background:' + (opts.danger ? '#ff3b30' : 'var(--accent,#007aff)') + ';';
    btns.appendChild(cancel); btns.appendChild(ok); card.appendChild(btns);
    mask.appendChild(card); document.body.appendChild(mask);
    const rows = [];
    function paint() {
      rows.forEach((r, i) => {
        const on = sel.has(i);
        if (seg) {
          r.style.background = on ? 'var(--panel,#fff)' : 'transparent';
          r.style.color = options[i].danger ? '#ff3b30' : 'var(--text,#111)';
          r.style.boxShadow = on ? '0 1px 5px rgba(0,0,0,.18)' : 'none';
          r.style.fontWeight = on ? '700' : '500';
        } else {
          r.style.borderColor = on ? 'var(--accent,#007aff)' : 'var(--border,#e5e5ea)';
          r.style.background = on ? 'var(--accent-soft,rgba(0,122,255,.10))' : 'var(--card,var(--panel,#fff))';
          const ck = r.querySelector('[data-ck]');
          if (ck) { ck.textContent = on ? '✓' : ''; ck.style.background = on ? 'var(--accent,#007aff)' : 'transparent'; ck.style.borderColor = on ? 'var(--accent,#007aff)' : 'var(--border,#c7c7cc)'; }
        }
        r.setAttribute('aria-checked', on ? 'true' : 'false');
      });
      ok.disabled = !sel.size;
      ok.style.opacity = sel.size ? '1' : '.45';
    }
    options.forEach((o, i) => {
      const r = document.createElement('button'); r.type = 'button'; r.setAttribute('role', multiple ? 'checkbox' : 'radio');
      if (seg) {
        r.textContent = o.label;
        r.style.cssText = 'flex:1;min-width:0;border:0;border-radius:11px;padding:10px 4px;font-size:15px;cursor:pointer;overflow-wrap:anywhere;';
      } else {
        r.style.cssText = 'display:flex;align-items:center;gap:10px;width:100%;box-sizing:border-box;text-align:left;border:1.5px solid var(--border,#e5e5ea);border-radius:16px;padding:13px 14px;cursor:pointer;color:var(--text,#111);';
        const main = document.createElement('span'); main.style.cssText = 'flex:1;min-width:0;';
        const lab = document.createElement('span'); lab.textContent = o.label;
        lab.style.cssText = 'display:block;font-size:16px;font-weight:600;overflow-wrap:anywhere;' + (o.danger ? 'color:#ff3b30;' : '');
        main.appendChild(lab);
        if (o.sub) { const sb = document.createElement('span'); sb.textContent = o.sub; sb.style.cssText = 'display:block;font-size:12.5px;color:var(--muted,#8a8a8e);margin-top:2px;overflow-wrap:anywhere;'; main.appendChild(sb); }
        const ck = document.createElement('span'); ck.dataset.ck = '1';
        ck.style.cssText = 'flex:none;width:24px;height:24px;border-radius:' + (multiple ? '7px' : '50%') + ';border:1.5px solid var(--border,#c7c7cc);color:#fff;font-size:15px;font-weight:700;display:flex;align-items:center;justify-content:center;';
        r.appendChild(main); r.appendChild(ck);
      }
      r.onclick = () => { if (multiple) { sel.has(i) ? sel.delete(i) : sel.add(i); } else { sel.clear(); sel.add(i); } paint(); };
      rows.push(r); list.appendChild(r);
    });
    if (search) search.oninput = () => {
      const q = search.value.trim().toLowerCase();
      rows.forEach((r, i) => { r.style.display = (!q || (options[i].label + ' ' + (options[i].sub || '')).toLowerCase().includes(q)) ? '' : 'none'; });
    };
    let done = false;
    const finish = v => { if (done) return; done = true; document.removeEventListener('keydown', onKey, true); mask.remove(); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); finish(null); } };
    document.addEventListener('keydown', onKey, true);
    mask.addEventListener('mousedown', e => { if (e.target === mask) finish(null); });
    cancel.onclick = () => finish(null);
    ok.onclick = () => { const vals = [...sel].sort((a, b) => a - b).map(i => options[i].value); finish(multiple ? vals : vals[0]); };
    paint();
  });
}
/* uiPickFriend(title) → Promise<friend_id|null>：好友列表点选（替代手打好友 ID），无好友时提示并返回 null */
async function uiPickFriend(title) {
  let fl = (typeof friendsData !== 'undefined' && friendsData && friendsData.friends) || [];
  if (!fl.length && typeof loadFriends === 'function') { try { await loadFriends(); fl = friendsData.friends || []; } catch {} }
  if (!fl.length) { if (typeof toast === 'function') toast('还没有好友，先加好友再来'); return null; }
  return uiPick({
    title: title || '选择好友', searchable: true,
    options: fl.map(f => ({ value: f.friend_id, label: f.remark || f.username || ('用户 ' + f.friend_id), sub: (f.remark && f.username ? f.username + ' · ' : '') + 'ID ' + f.friend_id })),
  });
}
$('modalMask').addEventListener('click', e => { if (e.target === $('modalMask')) closeModal(); });

let token = localStorage.getItem('xc_token') || '';
let me = null;
let socket = null;
/* 幂等键（支付延迟防重复扣款）：
   - 同一笔付费动作（方法+路径+业务参数相同，凭证字段不计入指纹：重试时改用
     密码/扫脸仍是同一笔）在「在途 / 结果未知（超时·断网·5xx）」期间复用同一键，
     后端 wallet_idem 等中间件据此只入账一次、重放返回首次结果；
   - 收到明确成功或明确业务失败（4xx，如密码错误）即清除，下一次同额合法支付
     自动换新键，不吞正常连笔（旧版无条件复用 10 秒会吞第二笔、v1.17.9 改成
     每次新键又让超时重试变成新的一笔——现按结果状态区分）。
   - 带支付凭证（pay_password/payPassword/face_proof）的写请求自动带键，
     调用方没传 idem 的存量支付入口也受保护；不支持幂等的接口忽略该请求头。 */
const _idemStore = {}; // sig -> { key, at }
const _idemInflight = {}; // sig -> Promise（同笔并发重复提交共享同一请求，不发第二遍）
const IDEM_KEEP_MS = 10 * 60 * 1000; // 结果未知时保留键的时长（服务端幂等记录保留 7 天）
function _payBodySig(path, body) {
  const b = {};
  if (body && typeof body === 'object') {
    for (const k of Object.keys(body)) {
      if (/^(pay_?password|payPassword|face_proof|face_ticket|password|idem_key|idempotency_key|idem)$/i.test(k)) continue;
      b[k] = body[k];
    }
  }
  try { return path + '|' + JSON.stringify(b); } catch { return path + '|'; }
}
function _isPayWrite(path, opts) {
  const method = ((opts && opts.method) || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return false;
  if (opts && opts.idem) return true;
  /* v1.23.56 无支付密码的动钱接口同样自动带幂等键（转盘/兑换/存款支取/抽奖账户） */
  if (/\/(wheel\/(spin|exchange|account\/(deposit|withdraw))|v113\/wheel\/draw|compute1284\/redeem|deposit\/\d+\/withdraw|lottery\/(buy|guess|keep\/\d+\/buy|hebuy(\/\d+\/join)?|scratch\/buy|instant\/draw|account\/(recharge|withdraw)))(\?|$)/.test(path || '')) return true;
  const b = (opts && opts.body) || {};
  return !!(b.pay_password || b.payPassword || b.face_proof || b.idem_key || b.idempotency_key || b.idem);
}
function idemKeyFor(path, body, opts) {
  if (opts && typeof opts.idem === 'string' && opts.idem) return opts.idem; // 调用方自管键原样用
  const sig = _payBodySig(path, body);
  const hit = _idemStore[sig];
  if (hit && Date.now() - hit.at < IDEM_KEEP_MS) return hit.key;
  const key = 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  _idemStore[sig] = { key, at: Date.now() };
  return key;
}
function _idemSettle(path, opts, outcome) {
  /* outcome: 'ok' 明确成功 / 'fail' 明确业务失败 → 清键换新；'unknown' → 保留键供重试复用 */
  if (!opts || typeof opts.idem === 'string') return;
  const sig = _payBodySig(path, opts.body);
  if (outcome === 'unknown') {
    if (_idemStore[sig]) _idemStore[sig].at = Date.now();
    /* 记一笔「结果未知」供支付盘判断：超时后不许重弹支付盘，先轮询确认（见 payPasswordModal） */
    const b = (opts && opts.body) || {};
    window.__xcLastPayUnknown = { at: Date.now(), path, amount_cents: (typeof b.amount_cents === 'number' ? b.amount_cents : (typeof b.total_cents === 'number' ? b.total_cents : null)) };
    return;
  }
  delete _idemStore[sig];
}
/* 防卡死硬超时：旧实现 api/refresh 无任何超时，服务端或原生桥挂起时
   Promise 永不 settle——功能页无限转圈、点什么都没反应，令牌过期撞上
   refresh 挂起时全部接口一起冻住（「之前没问题突然卡死」典型形态）。
   用 Promise.race 而非只靠 AbortSignal：APK 原生桥 fetch 不认 signal，
   race 至少保证 UI 拿到明确失败可重试/可切页；聊天发送走 socket 不受影响。 */
function xcFetchTimeout(promise, ms) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { const e = new Error('网络超时，请检查网络后重试'); e.code = 'TIMEOUT'; reject(e); }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
window.xcFetchTimeout = xcFetchTimeout;
let _refreshing = null;
/* (R1) access token 短效（2h）+ refresh 轮换：401 时静默换新令牌对并重试原请求一次；
   refresh 被重放/吊销时后端废全族，这里才登出。并发 401 只发一次 refresh。 */
async function refreshAccess() {
  const rt = localStorage.getItem('xc_refresh') || '';
  /* v1.23.19 网页版 refresh 在 HttpOnly cookie 里（JS 读不到），无 rt 也带 cookie 试刷新；
     APK 本地口径不变（rt 在本地存储）。无会话 hint 时不发无谓请求。 */
  if (!rt && !localStorage.getItem('xc_session_hint')) return false;
  if (!_refreshing) {
    const doRefresh = () => { const rt2 = localStorage.getItem('xc_refresh') || rt; return xcFetchTimeout(fetch('/api/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rt2 ? { refreshToken: rt2 } : {}) }), 12000) /* 5.0.55 锁内重读令牌防跨标签旧令牌重放 */
      .then(async r => {
        if (!r.ok) return false;
        const d = await r.json().catch(() => ({}));
        if (!d.token) return false;
        token = d.token;
        localStorage.setItem('xc_token', d.token);
        if (d.refreshToken) localStorage.setItem('xc_refresh', d.refreshToken);
        try { rememberAccount(); } catch {}
        return true;
      }).catch(() => { window.__xcRefreshNetFail = true; return false; }); };
    /* 5.0.49 跨标签互斥刷新：多标签同时刷新同一令牌曾触发重放整族作废 */
    _refreshing = (navigator.locks && navigator.locks.request)
      ? navigator.locks.request('xc-refresh-5049', doRefresh).catch(() => doRefresh())
      : doRefresh();
    _refreshing = _refreshing.finally(() => { _refreshing = null; });
  }
  return _refreshing;
}
/* (v1.10.2) 发现页功能接口本地缓存（stale-while-revalidate）：
   根因：金融/存款/税务/贷款等入口先 await 接口才开弹窗，云端慢就白等 7-8 秒。
   白名单 GET 命中本地缓存即刻返回渲染，后台静默刷新回填；按账号隔离；
   任何写操作清空该账号功能缓存（余额等敏感数据操作前仍以服务端校验为准，
   缓存只作展示且页面标注数据时间）。 */
const XC_SWR_PREFIXES = ['/api/f9/ledger', '/api/deposit/products', '/api/deposit/mine',
  '/api/tax/archive', '/api/tax/summary', '/api/loan/me', '/api/f27/earn', '/api/f29/state'];
function xcSwrAccount() {
  try { const me = JSON.parse(localStorage.getItem('xc_cache_me_v1') || 'null'); if (me && me.id) return String(me.id); } catch {}
  return 'anon';
}
function xcSwrKey(path) { return 'xc_swr_' + xcSwrAccount() + '_' + path; }
function xcSwrGet(path) {
  try { const v = JSON.parse(localStorage.getItem(xcSwrKey(path)) || 'null'); return v && v.data !== undefined ? v : null; } catch { return null; }
}
function xcSwrSet(path, data) {
  try { const t = JSON.stringify({ t: Date.now(), data }); if (t.length < 300000) localStorage.setItem(xcSwrKey(path), t); } catch {}
}
function xcSwrClear() {
  try {
    const pre = 'xc_swr_' + xcSwrAccount() + '_';
    Object.keys(localStorage).filter(k => k.startsWith(pre)).forEach(k => localStorage.removeItem(k));
  } catch {}
}
window.xcSwrClear = xcSwrClear;
window.xcCacheAgeText = function (path) {
  const c = xcSwrGet(path); if (!c) return '';
  const sec = Math.max(0, Math.round((Date.now() - c.t) / 1000));
  return sec < 5 ? '数据刚刚更新' : sec < 60 ? `数据 ${sec} 秒前更新，后台刷新中` : `数据 ${Math.round(sec / 60)} 分钟前更新，后台刷新中`;
};
async function api(path, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const swr = method === 'GET' && !opts._noCache && XC_SWR_PREFIXES.some(p => path.startsWith(p));
  if (swr) {
    const hit = xcSwrGet(path);
    if (hit) {
      // 后台刷新回填，下次打开即新数据；失败保留旧缓存（离线可进）
      api(path, { ...opts, _noCache: true }).then(d => xcSwrSet(path, d)).catch(() => {});
      return JSON.parse(JSON.stringify(hit.data));
    }
  }
  /* 同笔支付并发防重：相同业务参数的付费写请求在途时，后来者直接共享同一
     Promise（连点/双通道触发只发一遍网络请求），结算后即释放。 */
  const paySig = _isPayWrite(path, opts) && typeof opts.idem !== 'string' ? _payBodySig(path, opts.body) : null;
  if (paySig && _idemInflight[paySig]) return _idemInflight[paySig];
  const run = (async () => {
    const d = await _apiRaw(path, opts);
    if (swr) xcSwrSet(path, d);
    if (method !== 'GET') xcSwrClear();
    return d;
  })();
  if (paySig) {
    _idemInflight[paySig] = run;
    run.then(() => { if (_idemInflight[paySig] === run) delete _idemInflight[paySig]; },
             () => { if (_idemInflight[paySig] === run) delete _idemInflight[paySig]; });
  }
  return run;
}
async function _apiRaw(path, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  /* (v1.17.4) 未登录不抢跑需登录接口：冷启动各模块预拉 svip/state、ai36/contacts、
     moments/hot、face/status 等在无令牌时本地直接拒绝、绝不发请求撞 401。
     公开接口（登录/注册/协议/版本/更新日志/人脸公开挑战）照常放行；
     登录瞬间 token 变量先赋值后 enterApp，令牌就绪后请求正常发出。 */
  if (!token && typeof path === 'string' && path.startsWith('/api/')) {
    const pub = /^\/api\/(auth\/(login|register|forgot|reset|qr|captcha|email|send-code|verify)|agreement\/|version\/|changelog\/|face\/(challenge\/public|login|unlock-login)|app-update\/|site-info)/.test(path); /* teen-mode 等 auth 下需登录接口不在公开名单 */
    if (!pub) { const e = new Error('未登录'); e.status = 401; e.code = 401; e.localUnauth = true; throw e; }
  }
  /* GET 20 秒 / 写 60 秒（AI 生成等慢接口可传 opts.timeout 覆盖） */
  const timeoutMs = opts.timeout || (method === 'GET' ? 20000 : 60000);
  /* 幂等键只解析一次：401 刷新令牌后的自动重试必须带同一个键（旧版重试时
     重新生成新键，服务端可能已扣款却认不出是同一笔）。 */
  const payWrite = _isPayWrite(path, opts);
  const idemKey = payWrite ? (opts._idemKey || idemKeyFor(path, opts.body, opts)) : null;
  /* v1.23.56 body 幂等键改写为稳定键：各页现生成的键在结果未知重试时不换新，
     header 与 body 同键，子账户 body 优先逻辑也拿到跨重试稳定键 */
  let sendBody = opts.body;
  if (payWrite && idemKey && sendBody && typeof sendBody === 'object' &&
      (sendBody.idem_key || sendBody.idempotency_key || sendBody.idem)) {
    sendBody = { ...sendBody, idem_key: idemKey };
    if (sendBody.idempotency_key) sendBody.idempotency_key = idemKey;
    if (sendBody.idem) sendBody.idem = idemKey;
  }
  let r;
  try {
    r = await xcFetchTimeout(fetch(path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(idemKey ? { 'Idempotency-Key': idemKey } : {}), ...(opts._proof ? { 'X-Op-Proof': opts._proof } : {}) },
      body: sendBody !== undefined ? JSON.stringify(sendBody) : undefined,
    }), timeoutMs);
  } catch (e) {
    /* 超时/断网 = 结果未知（服务端可能已扣款）：保留幂等键、打标供支付盘轮询，
       绝不当作明确失败让用户重新输密码再付一遍。 */
    if (payWrite) { _idemSettle(path, opts, 'unknown'); e.unknownOutcome = true; }
    throw e;
  }
  const d = await r.json().catch(() => ({}));
  // 只有鉴权中间件的 401（body 带 code:401）才是登录失效；业务校验（如支付密码错误）返 401 的历史接口
  // 不许再把用户踢下线、也不许冒充「未登录」——(23) 起后端已统一改 400+PAY_PW，这里做双保险区分。
  if (r.status === 401 && token && d && d.code === 401) {
    if (!opts._retried && await refreshAccess()) return _apiRaw(path, { ...opts, _retried: true, _idemKey: idemKey || opts._idemKey });
    if (payWrite) _idemSettle(path, opts, 'fail'); // 未执行到业务层即被鉴权拦下，明确未扣款
    /* 5.0.49 刷新只是网络失败（弱网/超时）时不登出：保留会话提示重试，
       旧版弱网下登录进去立刻被踢回「登录已过期」 */
    if (window.__xcRefreshNetFail) { window.__xcRefreshNetFail = false; const ne = new Error('网络不稳，请稍后重试'); ne.status = 0; throw ne; }
    logout(); throw new Error('登录已过期');
  }
  /* 5.0.182 风控分级前端：429 显示恢复倒计时（不反复点）；428 资金验证→输支付密码换 proof 后原请求重试一次 */
  if (r.status === 428 && d && d.need_verify && !opts._verified428) {
    try {
      const pw = window.prompt('为了你的资金安全，请输入支付密码验证本人后继续');
      if (pw) {
        const vr = await fetch(d.verify_path || '/api/f22/security/verify-paypass', { method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
          body: JSON.stringify({ payPassword: pw, scope: 'risk428' }) });
        const vd = await vr.json().catch(() => ({}));
        if (vr.ok && vd.proof) return _apiRaw(path, { ...opts, _verified428: true, _proof: vd.proof, _idemKey: idemKey || opts._idemKey });
        try { toast(vd.msg || '验证未通过，请稍后再试'); } catch {}
      }
    } catch {}
  }
  if (r.status === 429) {
    const ra = Math.max(1, Number(d.retry_after || d.retryAfter || r.headers.get('Retry-After')) || 60);
    if (payWrite) _idemSettle(path, opts, 'fail'); /* 限流未执行到业务层，明确未扣款 */
    if (!window.__xc429Until || Date.now() > window.__xc429Until) {
      window.__xc429Until = Date.now() + ra * 1000;
      let left = ra;
      const show = () => { try { toast('访问太频繁，' + left + ' 秒后再试（请勿反复点击）'); } catch {} };
      show();
      const iv = setInterval(() => { left--; if (left <= 0) { clearInterval(iv); window.__xc429Until = 0; try { toast('已恢复，可以继续操作了'); } catch {} } else if (left <= 10 || left % 10 === 0) show(); }, 1000);
    }
    const e429 = new Error(d.msg || ('访问太频繁，请 ' + ra + ' 秒后再试'));
    e429.status = 429; e429.code = d.code || 429; e429.retryAfter = ra; e429.data = d;
    throw e429;
  }
  if (!r.ok) {
    /* 5xx/408 = 服务端状态不明，可能已扣款 → 结果未知保留幂等键；
       409 = 幂等占位 pending（同笔正在处理/已提交结果未落）同样结果未知，
       清键重试会换新键绕过 pending 双扣 → 必须保留键（fix1302）；
       其余 4xx 是明确业务拒绝（密码错误/余额不足等）→ 清键，改对了可立即重试。 */
    if (payWrite) _idemSettle(path, opts, (r.status >= 500 || r.status === 408 || r.status === 409) ? 'unknown' : 'fail');
    // (v1.15.2) 贷款冻结全局提示：此前各页 catch 回空状态，用户误判数据丢了
    if (d && d.loan_frozen && !window.__xcLoanFrozenShown) {
      window.__xcLoanFrozenShown = true;
      try { toast('账户因贷款逾期已被冻结：请到 钱包→贷款 还清欠款解冻，或联系管理员'); } catch {}
      setTimeout(() => { window.__xcLoanFrozenShown = false; }, 60000);
    }
    const err = new Error(d.msg || d.message || '请求失败'); err.code = d.code; err.status = r.status; err.data = d; err.loan_frozen = !!(d && d.loan_frozen);
    if (payWrite && (r.status >= 500 || r.status === 408 || r.status === 409)) err.unknownOutcome = true;
    throw err;
  } // (28) 保留业务 code/原始响应供调用方分支处理
  if (payWrite) _idemSettle(path, opts, 'ok'); // 明确成功：清键，下一笔同额支付是新的一笔
  return d;
}
let _upCount = 0;
function _upBar(pct, done) {
  let bar = document.getElementById('upBar');
  if (done) { if (--_upCount <= 0) { _upCount = 0; if (bar) bar.remove(); } return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'upBar';
    bar.style.cssText = 'position:fixed; top:0; left:0; height:3px; background:var(--accent,#0F8FE0); z-index:9999; transition:width .15s; width:0;';
    document.body.appendChild(bar);
  }
  bar.style.width = Math.max(2, Math.min(100, pct)) + '%';
  bar.title = pct >= 100 ? '服务器处理中…' : '上传中 ' + Math.floor(pct) + '%';
}
async function upload(kind, file) {
  // XHR 版：fetch 没有上传进度事件，大视频/慢网络时用户无从知道还在传；进度满格后转「处理中」语义（等服务端转码/落盘）
  const fd = new FormData();
  fd.append('file', file);
  _upCount++; _upBar(2, false);
  try {
    return await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      /* (v1.16.1·③) 在途上传登记：退出/切账号时 conn1161 可真正 abort，
         旧版上传拿旧令牌继续传完、回调把文件发进新账号会话 */
      (window.__xcUploadXhrs = window.__xcUploadXhrs || new Set()).add(xhr);
      const _doneUp = () => { try { window.__xcUploadXhrs.delete(xhr); } catch {} };
      xhr.addEventListener('loadend', _doneUp);
      xhr.open('POST', '/api/upload/' + kind);
      xhr.setRequestHeader('Authorization', 'Bearer ' + token);
      /* 停滞超时：30 秒无上传进度（传完等服务端处理放宽 120 秒）即 abort 并
         reject，调用方走既有失败/重试路径，不再永久挂起。 */
      let stallT = null, timedOut = false;
      const armStall = ms => { clearTimeout(stallT); stallT = setTimeout(() => { timedOut = true; try { xhr.abort(); } catch {} }, ms); };
      armStall(30000);
      xhr.upload.onprogress = e => { if (e.lengthComputable) { _upBar(e.loaded / e.total * 100, false); armStall(e.loaded >= e.total ? 120000 : 30000); } };
      xhr.onload = () => {
        clearTimeout(stallT);
        let d = {}; try { d = JSON.parse(xhr.responseText || '{}'); } catch {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(d);
        else reject(new Error(d.msg || '上传失败'));
      };
      xhr.onerror = () => { clearTimeout(stallT); reject(new Error('上传失败，请检查网络')); };
      xhr.onabort = () => { clearTimeout(stallT); const e = new Error(timedOut ? '上传超时，网络停滞，请重试' : '上传已取消'); e.timeout = timedOut; e.cancelled = !timedOut; reject(e); };
      xhr.send(fd);
    });
  } finally { _upBar(0, true); }
}
function compressImage(file, maxSide = 1280, quality = 0.8) {
  // 动图（GIF / WebP）不压缩：canvas 重绘只会剩第一帧，动画就没了（f22）
  if (file && (file.type === 'image/gif' || file.type === 'image/webp' || /\.gif$/i.test(file.name || ''))) return Promise.resolve(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      if (scale === 1 && file.size < 1.8 * 1024 * 1024 && quality >= 0.95) return resolve(file);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => resolve(new File([b], 'img.jpg', { type: 'image/jpeg' })), 'image/jpeg', quality);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}
/* 画质分级：普通用户压缩更狠；VIP 保留更高清；解锁「原画质」后发原图 */
let myUnlocks = [];
function imageTier() {
  if (myUnlocks.includes('hd')) return { max: 4096, q: 1, label: '原画质' };
  if (me && me.vip) return { max: 2560, q: 0.92, label: 'VIP 高清' };
  return { max: 1280, q: 0.7, label: '普通画质' };
}
async function compressByTier(file) {
  if (file && (file.type === 'image/gif' || file.type === 'image/webp')) return file; // 动图原样发送（f22）
  const t = imageTier();
  if (t.q >= 1) return file;
  return compressImage(file, t.max, t.q);
}

/* ================= 登录/注册 ================= */
/* (34) 首访流程：无凭证的陌生访客默认落在注册表单（注册/登录合一页，老用户可切登录） */
let authMode = window.__xcAuthModeEarly || ((localStorage.getItem('xc_uid') || localStorage.getItem('xc_token')) ? 'login' : 'register'); /* 首屏已切 tab 的以用户点击为准 */ // (v1.15.2) 本机有账号记录默认登录，防老用户误走注册
$('tabLogin').onclick = () => setAuthMode('login');
$('tabRegister').onclick = () => setAuthMode('register');
function setAuthMode(m) {
  authMode = m;
  $('tabLogin').classList.toggle('active', m === 'login');
  $('tabRegister').classList.toggle('active', m === 'register');
  $('authSubmit').textContent = m === 'login' ? '登 录' : '注 册';
  $('authMsg').textContent = '';
}
$('authSubmit').onclick = async () => {
  if ($('authSubmit').disabled) return;
  /* 协议勾选拦截在提交处理内（不只靠 bundle features17 的捕获监听）：
     bundle 懒加载未就绪、回车提交、程序化 click 都绕不过；勾选行静态在 index.html 首屏即有。 */
  const agreeBox = $('agreeBox');
  const agreePrivacy=$('agreePrivacy1242'); if (agreeBox && (!agreeBox.checked || (agreePrivacy && !agreePrivacy.checked))) {
    const row = $('agreeRow');
    if (row) { row.classList.remove('agree-shake'); void row.offsetWidth; row.classList.add('agree-shake'); }
    $('authMsg').textContent = '请先勾选基础协议与隐私政策（生物识别为可选）';
    if (window.toast) toast('请先勾选《用户服务协议》和《小聊隐私政策》'); /* fix182 未勾协议点登录必须有可见反馈，不能装死 */
    if (row) row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  if (agreeBox && agreeBox.checked) {
    try {
      localStorage.setItem('xc_agreed', '1');
      if (!localStorage.getItem('xc_v114_consent')) localStorage.setItem('xc_v114_consent', JSON.stringify({ merged: { agreed_at: Date.now(), via: 'auth' }, face_notice: { merged: true, agreed_at: Date.now() }, device_notice: { merged: true, agreed_at: Date.now() } }));
      if($('agreeBio1242')&&$('agreeBio1242').checked)localStorage.setItem('xc_face_privacy_agreed','1');else localStorage.removeItem('xc_face_privacy_agreed');
      localStorage.setItem('xc_consent1243',JSON.stringify({base:true,privacy:true,face:!!($('agreeBio1242')&&$('agreeBio1242').checked),location:!!($('agreeLoc1243')&&$('agreeLoc1243').checked),device:!!($('agreeDev1243')&&$('agreeDev1243').checked),at:Date.now()}));
      localStorage.setItem('xc_loc_optin',($('agreeLoc1243')&&$('agreeLoc1243').checked)?'1':'0');
      localStorage.setItem('xc_collect_optin',($('agreeDev1243')&&$('agreeDev1243').checked)?'1':'0');
    } catch {}
  }
  const account = $('authAccount').value.trim(), password = $('authPassword').value;
  $('authSubmit').disabled = true;
  const _btn5049 = $('authSubmit'); const _btnTxt5049 = _btn5049.textContent;
  _btn5049.textContent = authMode === 'register' ? '注册中…' : '登录中…'; /* 5.0.49 即时反馈不卡无反应 */
  $('authMsg').textContent = '';
  try {
    let d;
    const isReg = authMode === 'register';
    if (isReg) {
      d = await api('/api/auth/register', { method: 'POST', body: { account, password, channel: (window.__XC_VERSION__ && window.__XC_VERSION__.inApp) ? 'apk' : (new URLSearchParams(location.search).get('from') === 'qr' ? 'qr' : 'web'), device_fp: window.__xcDeviceFp ? window.__xcDeviceFp() : '' } });
    } else {
      d = await api('/api/auth/login', { method: 'POST', body: { account, password, channel: (window.__XC_VERSION__ && window.__XC_VERSION__.inApp) ? 'apk' : (new URLSearchParams(location.search).get('from') === 'qr' ? 'qr' : 'web'), device_fp: window.__xcDeviceFp ? window.__xcDeviceFp() : '' } });
    }
    token = d.token; me = d.user;
    localStorage.setItem('xc_token', token);
    if (d.refreshToken) localStorage.setItem('xc_refresh', d.refreshToken); // (R1) refresh 令牌（轮换制）
    /* (34) 冷静期挽回：登录成功自动取消注销 → 进 App 后弹「欢迎回来」玻璃卡 */
    if (d.restored_from_cooling) sessionStorage.setItem('xc_restored34', '1');
    try { rememberAccount(); } catch {} /* v1.23.42 登录/注册成功自动保存多账号列表 */
    if (isReg) { window.__regLanding35 = true; showOnboarding(); } else enterApp();
  } catch (e) {
    /* (1.12.3) 密码登录与人脸彻底解耦：失败只显示原因，不再被转去强制扫脸 */
    $('authMsg').textContent = uiErrText38(e);
  }
  finally { const b = $('authSubmit'); if (b) { b.disabled = false; if (b.textContent.endsWith('中…')) b.textContent = _btnTxt5049; } }
};
setAuthMode(authMode); // (v1.15.2) 初始 tab 与 authMode 同步
window.__xcAuthReady = true;
/* 首屏 app.js 未就绪时点的登录/注册（index.html 内联脚本排队）在此重放，不丢点击 */
if (window.__xcAuthPendingSubmit) { window.__xcAuthPendingSubmit = false; setTimeout(() => { const b = $('authSubmit'); if (b && !b.disabled) b.click(); }, 0); }
/* 注册成功引导：性别/年龄/兴趣，都可跳过，之后在「设置-资料」里随时改 */
const INTEREST_POOL = ['摄影', '旅行', '音乐', '电影', '阅读', '游戏', '运动', '美食', '绘画', '编程', '宠物', '园艺', '钓鱼', '露营', '舞蹈', '书法'];
function showOnboarding() {
  /* v1.23.60 引导不遮挡游戏：象棋页打开时先不弹，关掉象棋后由 closeChess45 补弹 */
  try { const cp = document.getElementById('chessPage45'); if (cp && !cp.classList.contains('hidden')) { window.__obDeferred1293 = true; return; } } catch {}
  const picked = new Set();
  openModal(`
    <div style="text-align:center; padding:10px 0 4px;">
      
      <h3 style="font-size:22px; letter-spacing:2px; margin:8px 0 4px;">恭喜您注册成功</h3>
      <p style="color:var(--muted); letter-spacing:1px;">欢迎使用小聊，${esc(me.username)}</p>
    </div>
    <div class="field"><label>性别（可跳过）</label>
      <div class="onboard-chips" id="obGender">
        ${['男', '女', '保密'].map(g => `<button type="button" data-g="${g}">${g}</button>`).join('')}
      </div></div>
    <div class="field"><label>年龄（可跳过）</label><input id="obAge" type="number" min="1" max="120" placeholder="岁"></div>
    <div class="field"><label>兴趣爱好（点选，可跳过）</label>
      <div class="onboard-chips" id="obInterests">
        ${INTEREST_POOL.map(t => `<button type="button" data-t="${t}">${t}</button>`).join('')}
      </div></div>
    <div class="row"><button class="primary" id="obSave">保存并进入小聊</button></div>
    <div class="m-row"><button class="ghost" id="obSkip">跳过，稍后再填</button></div>`);
  let gender = '';
  $('obGender').querySelectorAll('button').forEach(b => b.onclick = () => {
    gender = b.dataset.g;
    $('obGender').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  });
  $('obInterests').querySelectorAll('button').forEach(b => b.onclick = () => {
    if (picked.has(b.dataset.t)) { picked.delete(b.dataset.t); b.classList.remove('on'); }
    else { picked.add(b.dataset.t); b.classList.add('on'); }
  });
  const finish = async (save) => {
    if (save) {
      try {
        const r = await api('/api/auth/me', { method: 'PUT', body: { gender, age: Number($('obAge').value || 0), interests: [...picked].join('，') } });
        me = r.user;
      } catch {}
    }
    closeModal();
    enterApp();
  };
  $('obSave').onclick = () => finish(true);
  $('obSkip').onclick = () => finish(false);
}
window.__showOnboarding1293 = showOnboarding;
function logout(keepSavedAccount) { /* v1.23.42 登录另一个账号保留已保存列表一键切换 */
  /* (v1.16.0·①生命周期) 先捕获当前令牌/账号再清空：旧版第一行就 token=''; me=null，
     下面吊销 refresh 的 fetch 因 token 为空永远不发、多账号清理因 curId/token 皆空
     永远清不掉当前账号——退出后 refresh 仍有效、共用设备可免密进号。 */
  const curToken = token, curId0 = me && me.id;
  try { const rt = localStorage.getItem('xc_refresh'); if (curToken && !keepSavedAccount) fetch('/api/auth/logout', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + curToken }, body: JSON.stringify(rt ? { refreshToken: rt } : {}) }).catch(() => {}); } catch {} /* v1.23.19 登出服务端吊销 cookie refresh 整族 */
  token = ''; me = null;
  localStorage.removeItem('xc_refresh');
  localStorage.removeItem('xc_token');
  try { if (window.__xcMusicStop) window.__xcMusicStop(); } catch {} // 停上一账号音乐
  /* 退出即清多账号列表里的当前账号令牌（此前只有切换面板的 doLogout35 清，
     设置页退出/登录失效/「登录另一个账号」都漏清，共用设备下一个人可免密进号）。
     只清当前账号、保留其它已保存账号：多账号快速切换是既有功能，
     每个账号在自己退出时各自清除；me 未加载（启动期被踢）时按令牌匹配。 */
  try {
    const list = JSON.parse(localStorage.getItem('xc_accounts') || '[]');
    if (!keepSavedAccount && Array.isArray(list)) localStorage.setItem('xc_accounts', JSON.stringify(list.filter(a => a && a.id !== curId0 && !(curToken && a.token === curToken))));
  } catch {}
  if (socket) { socket.close(); socket = null; }
  try { ['xc_cache_me_v1', 'xc_cache_convs_v1', 'xc_cache_friends_v1', 'xc_cache_groups_v1'].forEach(k => localStorage.removeItem(k)); } catch {}
  window.__xcEntered = false;
  window.__xcFriendsLoaded = false; friendsData = { groups: [], friends: [] }; myGroups = [];
  $('appView').classList.add('hidden');
  /* v1.23.11 退出后回游客落地页先看先玩，不再撞登录墙 */
  if (window.xcShowGuest) window.xcShowGuest();
  else $('authView').classList.remove('hidden');
  applyLayoutAnim(); // (13) 退出登录立即收起标签栏
  if (window.__xcBootDone) window.__xcBootDone('guest');
}
$('btnLogout').onclick = logout;

/* ================= 进入应用 ================= */
let conversations = [], friendsData = { groups: [], friends: [] }, myGroups = [];
let currentChat = null; // {kind:'private'|'group', id, name}
let currentPage = 1, hasMore = true, quoteMsg = null;
const lsArr1152 = k => { try { const v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }; // (v1.15.2) 老数据损坏不拖死启动
const pinned = new Set(lsArr1152('xc_pinned')); window.__xcPinned235 = pinned;
const mutedConvs = new Set(lsArr1152('xc_muted'));
const convKey = c => c.kind + ':' + c.id;
/* (38·R) 草稿单一事实源：已发送文本墓碑。发送确认（ack 或回声任一先到）即同步落墓碑
 * （localStorage 同步写、杀页不丢）+ 清本地草稿 + 异步清云端草稿；所有恢复路径
 * （restoreDraft / f22 云恢复 / f22 防抖上报）先查墓碑，命中绝不回填/写回。
 * 第 37 轮只修了防抖竞态，没覆盖回声先到时 settleSend 被短路的路径——本轮补齐。 */
function draftTomb38() { try { return JSON.parse(localStorage.getItem('xc_draft_tomb_v38') || '{}'); } catch { return {}; } }
window.draftTombHit38 = function (key, value) {
  if (!value) return false;
  const t = draftTomb38()[key];
  return !!(t && t.text === value && Date.now() - t.at < 24 * 3600 * 1000);
};
window.clearSentDraft38 = function (kind, targetId, plainText) {
  if (!plainText) return;
  const key = kind + ':' + targetId;
  try {
    const tomb = draftTomb38(); tomb[key] = { text: plainText, at: Date.now() };
    localStorage.setItem('xc_draft_tomb_v38', JSON.stringify(tomb));
  } catch {}
  const cur = localStorage.getItem('xc_draft_' + key);
  if (cur === null || cur === '' || cur === plainText) {
    localStorage.removeItem('xc_draft_' + key);
    try { api('/api/f22/drafts', { method: 'PUT', body: { convKey: key, content: '' } }).catch(() => {}); } catch {}
  }
};

/* (v1.10) 秒开缓存：me/会话/好友/群落 localStorage，冷启动先渲染缓存、后台静默同步。
   缓存只存展示所需字段；退出登录即清（logout）。 */
function xcCacheGet(k, fb) { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? fb : v; } catch { return fb; } }
function xcCacheSet(k, v) { try { const t = JSON.stringify(v); if (t && t.length < 400000) localStorage.setItem(k, t); } catch {} }
function xcInNativeApp() {
  return !!(window.__XC_APP__ || (window.__XC_VERSION__ && window.__XC_VERSION__.inApp)
    || window.XCBridge || window.AndroidBridge
    || location.hostname === 'appassets.androidplatform.net');
}
window.xcInNativeApp = xcInNativeApp;
/* 好友缓存瘦身：只存列表渲染字段（签名截断），好友多时也不超 400KB 上限被整包丢弃；
   带 uid 校验，换账号不串上一账号的好友列表。旧版无 uid 的缓存照常兼容读。 */
function xcCacheFriends(data) {
  try {
    xcCacheSet('xc_cache_friends_v1', {
      uid: (typeof me !== 'undefined' && me && me.id) || 0, at: Date.now(),
      groups: data.groups || [],
      friends: (data.friends || []).map(f => ({
        friend_id: f.friend_id, group_id: f.group_id, remark: f.remark || '', starred: f.starred || 0,
        account: f.account || '', username: f.username, avatar: f.avatar || '',
        signature: String(f.signature || '').slice(0, 60), presence: f.presence || '',
        presence_text: f.presence_text || '', role: f.role || '', online: !!f.online,
        vip_level: f.vip_level || 0, deleted: f.deleted || 0,
      })),
    });
  } catch {}
}
function xcHydrateCache() {
  if (!conversations.length) {
    const c = xcCacheGet('xc_cache_convs_v1', []);
    if (Array.isArray(c)) conversations = c;
  }
  if (!friendsData.friends.length) {
    const f = xcCacheGet('xc_cache_friends_v1', null);
    const myUid = (typeof me !== 'undefined' && me && me.id) || 0;
    if (f && Array.isArray(f.friends) && (!f.uid || !myUid || f.uid === myUid)) {
      friendsData = { groups: f.groups || [], friends: f.friends };
    }
  }
  if (!myGroups.length) {
    const g = xcCacheGet('xc_cache_groups_v1', []);
    if (Array.isArray(g)) myGroups = g;
  }
}
window.__xcFinishLogin = async function (d, isReg) {
  token = d.token || (d.data && d.data.token) || token;
  localStorage.setItem('xc_token', token);
  const rf = d.refreshToken || (d.data && d.data.refreshToken);
  if (rf) localStorage.setItem('xc_refresh', rf);
  me = d.user || (d.data && d.data.user) || null;
  if (!me) me = await api('/api/auth/me');
  window.__xcEntered = false;
  if (isReg) { window.__regLanding35 = true; showOnboarding(); } else enterApp();
};
async function enterApp() {
  if (window.__xcEntered) return; // 背景校验/重复调用不重复接线
  window.__xcEntered = true;
  if (!me) { window.__xcEntered = false; try { me = await api('/api/auth/me'); window.__xcEntered = true; } catch { bootShowAuth(); return; } }
  $('authView').classList.add('hidden');
  { const gv = $('guestView'); if (gv) gv.classList.add('hidden'); }
  $('appView').classList.remove('hidden');
  applyLayoutAnim(); // (13) 登录成功后才放行底部标签栏
  if (window.__xcBootDone) window.__xcBootDone('app');
  applyTheme();
  applyAppearance();
  autoThemeTick();
  xcHydrateCache();          // 先用缓存把会话列表画出来（首帧内联脚本已画过则同数据不重绘）
  renderMe();
  updateBadges();
  switchNav('chats');        // 立刻进消息页，不等任何网络请求
  if (window.__xcBootMark) window.__xcBootMark('enter-app');
  /* APK 内不走 Web Notification（原生通知/保活见 keepalive-push.js）；网页版也不在启动时弹授权 */
  connectSocket();
  /* (v1.16.4 卡顿专项) 首屏只抢会话列表一条请求（缓存已先渲染、这条
   * 后台对齐）；好友/群/申请/公告/解锁状态/E2EE 密钥都不是消息页首帧
   * 必需，旧版与会话同帧齐射 7 条 + 各模块启动请求叠成 40+ 条，
   * 弱网下互相排队、响应解析又抢主线程。改为错峰空闲执行，全部仍在
   * 数秒内完成；任一失败不挡界面，数据未变 load* 内部跳过重绘。 */
  const idleLater = (fn, ms) => setTimeout(() => {
    if (window.requestIdleCallback) requestIdleCallback(() => fn(), { timeout: 3000 });
    else fn();
  }, ms);
  /* 好友冷启动优化：好友/申请数/群聊已合并为一条 bootstrap 请求，与会话列表
     并行发出（缓存先渲染、网络后台对齐）。旧版好友要等 500ms+空闲回调（最长
     3s）再发三条请求，冷启动点通讯录实测约 3188ms 才出列表。 */
  Promise.allSettled([loadConversations(), loadFriends().catch(() => {})])
    .then(() => { if (window.__xcBootMark) window.__xcBootMark('synced'); });
  idleLater(() => { loadAnnouncement(); }, 1100);
  idleLater(() => { ensureKeyPair(); refreshUnlocks(); }, 1800);
  /* (35·B) 注册成功直进主界面并落在发现页 */
  if (window.__regLanding35) { window.__regLanding35 = false; try { switchNav('chats'); } catch {} } /* v1.23.42 登录注册直接进消息页不蹦刷视频/发现页 */
  /* 冷启动缓存列表被点开的会话：接线就绪后打开 */
  if (window.__xcPendingChat) {
    const pc = window.__xcPendingChat; window.__xcPendingChat = null;
    try { openChat(pc.kind, pc.id); } catch {}
  }
}
function renderMe() {
  $('myAvatar').src = avatarUrlRaw(me.avatar, me.username);
  $('myName').textContent = me.username;
  const map = { online: '在线', away: '离开', busy: '忙碌', dnd: '勿扰', invisible: '隐身' };
  $('myPresence').textContent = (map[me.presence] || '在线') + (me.presence_text ? ' · ' + me.presence_text : '');
  $('setAvatar').src = avatarUrlRaw(me.avatar, me.username);
  $('setUsername').value = me.username || '';
  $('setSignature').value = me.signature || '';
  $('setGender').value = me.gender || '';
  $('setBirthday').value = me.birthday || '';
  $('setLocation').value = me.location || '';
  if ($('setAge')) $('setAge').value = me.age || '';
  if ($('setInterests')) $('setInterests').value = me.interests || '';
  $('setPresence').value = me.presence || 'online';
  $('setPresenceText').value = me.presence_text || '';
  const ci = $('setCustomId'); if (ci) ci.value = me.custom_id || '';
  // 微信式「我的」卡
  const mca = $('meCardAvatar'); if (mca) mca.src = avatarUrlRaw(me.avatar, me.username);
  const rav = $('railAvatar'); if (rav) rav.src = avatarUrlRaw(me.avatar, me.username); /*162 侧栏头像不空白*/
  const mcn = $('meCardName'); if (mcn) mcn.textContent = me.username || '';
  const mci = $('meCardId'); if (mci) mci.textContent = '小聊号：' + (me.custom_id || me.id);
  const mcs = $('meCardState'); if (mcs) mcs.innerHTML = '<span class="pres-dot ' + (me.presence || 'online') + '"></span>' + (map[me.presence] || '在线') + (me.presence_text ? ' · ' + esc(me.presence_text) : '');
  applyTheme();
  refreshMeStatus();
  if (me && me.id) xcCacheSet('xc_cache_me_v1', me);
}
/* (19) 大额金额格式化：整数分 → 千分位字符串（全程字符串切分，不经浮点除法，千亿级不丢精度） */
function fmtBalBig(cents) {
  const n = Number(cents);
  if (!Number.isFinite(n)) return '¥0.00';
  /* 天文余额（站长存量超大值被钳到 MAX_SAFE_INTEGER 分）不直显长数字，与 YUAN 同口径封顶 */
  if (Math.abs(n) >= 1e14) return (n < 0 ? '-¥1万亿+' : '¥1万亿+');
  const neg = n < 0;
  const s = String(Math.abs(Math.round(n))).padStart(3, '0');
  const int = s.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + '¥' + int + '.' + s.slice(-2);
}
window.fmtBalBig = fmtBalBig;
/* 「我的」状态卡：钱包余额 + 会员状态（点格子直达钱包/会员中心） */
let _meStatusAt = 0, _meStatusBusy = null;
async function refreshMeStatus(force) {
  /* (v1.16.4) renderMe 在启动会被调两次（缓存进 App + 校验回包），
   * 旧版 wallet/txns 与 wallet/me 各发两遍且串行 await；5 秒内合并、
   * 两请求并行。进「我的」页时距上次通常已超窗，余额照常刷新。 */
  if (_meStatusBusy) return _meStatusBusy;
  if (!force && Date.now() - _meStatusAt < 5000) return;
  _meStatusAt = Date.now();
  _meStatusBusy = (async () => {
  const balEl = $('meWalletBal'), vipEl = $('meVipState'), untilEl = $('meVipUntil');
  if (vipEl && me) {
    const lv = me.vip_level || 0;
    vipEl.textContent = lv === 2 ? 'SVIP' : lv === 1 ? 'VIP' : '普通用户';
    /* (19) 到期名单独一行小字，不再和等级挤在同一行 */
    if (untilEl) untilEl.textContent = lv
      ? (me.vip_until && me.vip_until > Date.now() ? '有效期至 ' + new Date(me.vip_until).toLocaleDateString()
        : (me.vip_until ? '已于 ' + new Date(me.vip_until).toLocaleDateString() + ' 到期，续费恢复特权' : '长期有效')) // (v1.15.2) 过期不再误显长期有效
      : '开通会员，享更多特权';
  }
  const auxEl = $('meAux20');
  const txP = auxEl ? api('/api/wallet/txns').catch(() => null) : Promise.resolve(null);
  const walP = balEl ? api('/api/wallet/me').catch(() => null) : Promise.resolve(null);
  if (auxEl) {
    const parts = [];
    try {
      const tx = await txP;
      if (Array.isArray(tx) && tx.length < 100) {
        const d0 = new Date(); d0.setHours(0, 0, 0, 0);
        let inn = 0, out = 0;
        for (const t of tx) if (t.created_at >= d0.getTime()) { if (t.amount_cents >= 0) inn += t.amount_cents; else out -= t.amount_cents; }
        parts.push('今日收入 ' + fmtBalBig(inn), '今日支出 ' + fmtBalBig(out));
      }
    } catch {}
    if (me && me.growth_value != null) parts.push('成长值 ' + me.growth_value);
    auxEl.textContent = parts.join('  ·  ');
  }
  if (balEl) {
    try {
      const w = await walP;
      if (w && w.balance_cents != null) {
        balEl.textContent = fmtBalBig(w.balance_cents);
        /* (19) 字号按金额长度分级：越长越小，保证一行放得下不挤压邻位 */
        const len = balEl.textContent.length;
        balEl.style.fontSize = len > 19 ? '19px' : len > 15 ? '23px' : len > 12 ? '27px' : '32px';
      }
    } catch {}
  }
  })().finally(() => { _meStatusBusy = null; });
  return _meStatusBusy;
}
window.refreshMeStatus = refreshMeStatus; /* 5.0.5 贷款/商城等资金变动后强制刷新我的页余额 */
{ const wc = $('meWalletCell'); if (wc) wc.onclick = () => { const b = $('btnWallet'); if (b) b.click(); };
  const vc = $('meVipCell'); if (vc) vc.onclick = () => { const b = $('btnMembership'); if (b) b.click(); }; }
function applyTheme() {
  const t = localStorage.getItem('xc_theme') || 'light';
  document.documentElement.dataset.theme = t;
  /* 液态玻璃为默认主题（本轮站长定）：未明确关过（xc_glass='0'）一律开启 */
  document.documentElement.classList.toggle('glass', localStorage.getItem('xc_glass') !== '0');
  $('btnTheme').innerHTML = ic20(t === 'dark' ? 'moon' : t === 'pink' ? 'sparkles' : t === 'kitty' ? 'bow' : 'sun', 19);
  const sel = $('setTheme'); if (sel) sel.value = t;
  const gl = $('setGlass'); if (gl) gl.checked = localStorage.getItem('xc_glass') !== '0';
}
$('btnTheme').onclick = () => {
  const order = ['light', 'dark', 'pink', 'kitty'];
  const cur = localStorage.getItem('xc_theme') || 'light';
  localStorage.setItem('xc_theme', order[(order.indexOf(cur) + 1) % order.length]);
  applyTheme();
};
/* 恢复默认主题：基础主题回浅色 QQ 风 + 清掉 44 套主题（含云端同步清空）+ 关自动夜间。
   这是给用户的一键出口（我的页/设置/主题中心都有入口），不静默改任何人的已存主题。 */
window.resetThemeAll = function () {
  localStorage.setItem('xc_theme', 'light');
  localStorage.removeItem('xc_auto_theme');
  const at = $('setAutoTheme'); if (at) at.checked = false;
  if (typeof window.applyTheme2 === 'function') window.applyTheme2(null);
  else localStorage.removeItem('xc_theme2');
  localStorage.removeItem('xc_glass'); ['xc_theme_color_id','xc_color_mode','xc_accent','xc_naiwa_theme','xc_theme_color_custom'].forEach(k=>localStorage.removeItem(k)); document.documentElement.classList.remove('naiwa-theme','theme-dark'); document.documentElement.removeAttribute('data-colormode'); document.documentElement.removeAttribute('data-accent'); ['--accent','--brand','--bubble-me'].forEach(v=>document.documentElement.style.removeProperty(v)); if(window.XCTheme&&window.XCTheme.apply){try{window.XCTheme.apply();}catch{}}
  applyTheme();
  toast('已恢复默认主题（液态玻璃）');
};

/* ================= 导航 ================= */
let currentNav = 'chats';
/* fix182：let 声明同样被 bundle try{} 块隔离，features 子模块裸读 me/token/
   currentChat/conversations 等会 ReferenceError 或读到 undefined（window.me 从未
   被赋值，群邀请/消息状态等增强层一直静默不跑）。用 getter/setter 把 window
   属性与本块变量双向同步，子模块读写 window.x 与裸 x 都落到同一份状态。 */
[['token', () => token, v => { token = v; }], ['me', () => me, v => { me = v; }],
 ['socket', () => socket, v => { socket = v; }],
 ['conversations', () => conversations, v => { conversations = v; }],
 ['friendsData', () => friendsData, v => { friendsData = v; }],
 ['myGroups', () => myGroups, v => { myGroups = v; }],
 ['currentChat', () => currentChat, v => { currentChat = v; }],
 ['currentNav', () => currentNav, v => { currentNav = v; }]]
  .forEach(([k, get, set]) => { try { Object.defineProperty(window, k, { get, set, configurable: true, enumerable: true }); } catch {} });
document.querySelectorAll('.nav-btn').forEach(b => b.onclick = () => switchNav(b.dataset.nav));
/* (v1.10.2) 进发现页即空闲预取常用功能接口填本地缓存，点入口秒开 */
let _xcPrefetchAt = 0;
function xcPrefetchDiscover() {
  if (window.__xcAccel && (!window.__xcAccel.settings.prefetch || window.__xcAccel.settings.saveData)) return; /* (v1.12.1) 加速引擎开关门控 */
  if (Date.now() - _xcPrefetchAt < 60000) return;
  _xcPrefetchAt = Date.now();
  const run = () => {
    ['/api/f9/ledger', '/api/deposit/products', '/api/deposit/mine', '/api/tax/archive',
     '/api/loan/me', '/api/f27/earn'].forEach(u => { api(u).catch(() => {}); });
  };
  if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 2000 }); else setTimeout(run, 600);
}
function switchNav(nav) {
  if (nav === 'chat') nav = 'chats'; /* v1.23.60 别名兜底，防笔误整页空白 */
  /* v1.21.4 显示排查：切导航先收掉新手引导弹窗与全屏覆盖层（人脸优化/权限管理），
     旧版它们盖在新页面上，看起来像新页没打开/内容被遮挡 */
  try {
    const ob = document.querySelector('#modalBox [data-onboard]');
    if (ob) closeModal();
    document.querySelectorAll('.v21-root').forEach(el => { el.style.display = 'none'; });
    ['closeKuaishuai','closeLottery1183','closeTrade118','closeWealth1186','closeArena1186','closeFx1187','closeEcon120','closeEquity','closeChess45','closeMusic113','closeDress30'].forEach(fn => { try { if (typeof window[fn] === 'function') window[fn](); } catch (e) {} });
    const pg = document.getElementById('pagePerms67'); if (pg) pg.classList.add('hidden');
  } catch (e) {}
  currentNav = nav;
  document.querySelectorAll('[data-xc-contacts-extra]').forEach(el => el.classList.toggle('hidden', nav !== 'friends')); /* fix1300 通讯录额外区只在通讯录页显示 */
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.nav === nav));
  ['Chats', 'Moments', 'Discover', 'Albums', 'Checkin', 'Favorites', 'Vault', 'Settings', 'SettingsDetail', 'About38',
   'Mascot', 'ThemeColor', 'StorageBackup'].forEach(p => { const el = $('page' + p); if (el) el.classList.add('hidden'); });
  /* (v1.14.4) 吉祥物/主题色/存储备份是动态注入的二级页，旧隐藏列表漏了它们：
     返回设置页时设置页显示了、吉祥物页还盖在上面，关闭按钮点了像没关、叠层卡死。 */
  if (nav === 'chats' || nav === 'friends') {
    $('pageChats').classList.remove('hidden');
    if (nav === 'friends' && !friendsData.friends.length && !window.__xcFriendsLoaded) {
      /* 无缓存冷启动点通讯录：先骨架屏占位（不闪空白/不误显暂无好友），立即拉合并请求 */
      const el = $('sideList');
      if (el) el.innerHTML = xcFriendsSkeletonHtml();
      loadFriends().catch(() => { if (currentNav === 'friends') renderSideList(); });
    } else renderSideList();
  }
  if (nav === 'vault') { $('pageVault').classList.remove('hidden'); loadVault(); }
  if (nav === 'moments') { $('pageMoments').classList.remove('hidden'); loadMoments(); }
  if (nav === 'discover') { $('pageDiscover').classList.remove('hidden'); loadDiscover(true); xcPrefetchDiscover(); }
  if (nav === 'albums') { $('pageAlbums').classList.remove('hidden'); loadAlbums(); }
  if (nav === 'checkin') { $('pageCheckin').classList.remove('hidden'); loadCheckin(); }
  if (nav === 'favorites') { $('pageFavorites').classList.remove('hidden'); loadFavorites(); }
  if (nav === 'settings') { $('pageSettings').classList.remove('hidden'); refreshMeStatus(); }
  if (nav === 'settingsdetail') { $('pageSettingsDetail').classList.remove('hidden'); loadBlocked(); refreshStorageInfo(); }
  if (nav === 'stock') { const el = $('pageStock'); if (el) el.classList.remove('hidden');
    /* fix1297 bundle未就绪时点炒股不再空白不自愈:紧急加载后若仍停在股票页重放渲染 */
    if (!window.__xcBundleReady1297 && window.__xcMarkFeatures) window.__xcMarkFeatures(true).then(() => { if (currentNav === 'stock' && window.loadStockHome) window.loadStockHome(); });
    else if (window.loadStockHome) window.loadStockHome();
  }
  if (nav === 'about38') { $('pageAbout38').classList.remove('hidden'); if (window.renderAbout38) renderAbout38(); }
}

/* ================= 会话/好友/群 列表 ================= */
let _xcConvSig = '', _xcFriendSig = '', _xcGroupSig = '';
function xcSig(v) { try { return JSON.stringify(v); } catch { return ''; } }
async function loadConversations() {
  const list = await api('/api/messages/conversations');
  const sig = xcSig(list);
  const changed = sig !== _xcConvSig;
  conversations = Array.isArray(list) ? list : [];
  _xcConvSig = sig;
  xcCacheSet('xc_cache_convs_v1', conversations.slice(0, 200).map(c => ({
    kind: c.kind, id: c.id, name: c.name, avatar: c.avatar, unread: c.unread || 0,
    mention_unread: c.mention_unread || 0, last_content: c.last_content, last_type: c.last_type,
    last_time: c.last_time, role: c.role, peer_deleted: c.peer_deleted || 0,
  })));
  updateBadges();
  /* 数据没变不重绘：切后台回来/静默同步不打断滚动与页面状态 */
  if (changed && currentNav === 'chats') renderSideList();
  else if (!window.__xcCachedListRendered && currentNav === 'chats' && !$('sideList').children.length) renderSideList();
}
function xcFriendsSkeletonHtml() {
  let rows = '';
  for (let i = 0; i < 8; i++) {
    rows += '<div class="xc-fskel-row" aria-hidden="true"><span class="xc-fskel-av"></span>' +
      '<span class="xc-fskel-lines"><i style="width:' + (34 + (i % 4) * 9) + '%"></i><i class="short"></i></span></div>';
  }
  return '<div class="xc-fskel" role="status" aria-label="好友列表加载中">' + rows + '</div>';
}
/* 好友长列表分块渲染：首屏只进 80 行 DOM（冷启动不被全量 innerHTML+头像堵住），
   其余滚动接近底部逐块追加；segments=[{html,rows}]，组头 rows=0 随行走。 */
let _xcFriendRest = [], _xcFriendIO = null;
function xcPushRowSegments(segments, headHtml, rowHtmls) {
  if (!rowHtmls.length) { if (headHtml) segments.push({ rows: 0, html: headHtml }); return; }
  for (let i = 0; i < rowHtmls.length; i += 40) {
    const part = rowHtmls.slice(i, i + 40);
    segments.push({ rows: part.length, html: (i === 0 ? headHtml : '') + part.join('') });
  }
}
function xcRenderFriendSegments(el, segments) {
  const FIRST = 80;
  let taken = 0, i = 0;
  const head = [];
  while (i < segments.length && (taken < FIRST || segments[i].rows === 0)) {
    head.push(segments[i].html); taken += segments[i].rows; i++;
    if (taken >= FIRST) break;
  }
  _xcFriendRest = segments.slice(i);
  el.innerHTML = head.join('') + (_xcFriendRest.length ? '<div class="xc-friend-sentinel" aria-hidden="true"></div>' : '');
  const sentinel = el.querySelector('.xc-friend-sentinel');
  if (_xcFriendIO) { _xcFriendIO.disconnect(); _xcFriendIO = null; }
  if (!sentinel) return;
  const append = () => {
    if (!sentinel.isConnected) return;
    let n = 0; const parts = [];
    while (_xcFriendRest.length && (n < 80 || _xcFriendRest[0].rows === 0)) {
      const seg = _xcFriendRest.shift(); parts.push(seg.html); n += seg.rows;
      if (n >= 80) break;
    }
    if (parts.length) sentinel.insertAdjacentHTML('beforebegin', parts.join(''));
    if (!_xcFriendRest.length) { sentinel.remove(); if (_xcFriendIO) _xcFriendIO.disconnect(); }
  };
  if ('IntersectionObserver' in window) {
    _xcFriendIO = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) append(); }, { root: el, rootMargin: '600px' });
    _xcFriendIO.observe(sentinel);
  } else { sentinel.textContent = '继续下拉加载更多'; sentinel.onclick = append; }
}
function xcFlushFriendChunks(el) {
  const sentinel = el && el.querySelector('.xc-friend-sentinel');
  if (!sentinel || !_xcFriendRest.length) return;
  sentinel.insertAdjacentHTML('beforebegin', _xcFriendRest.map(x => x.html).join(''));
  _xcFriendRest = [];
  sentinel.remove();
  if (_xcFriendIO) { _xcFriendIO.disconnect(); _xcFriendIO = null; }
}
let _xcFriendsInFlight = null, _xcGroupsInFlight = null;
function loadFriends() {
  /* 合并请求：在途只发一条（冷启动/presence/切页并发调用共用同一 Promise）；
     bootstrap 一条带回好友+分组+待处理申请数+我的群聊，替代旧三条。 */
  if (_xcFriendsInFlight) return _xcFriendsInFlight;
  _xcFriendsInFlight = (async () => {
    const data = await api('/api/friends/list?bootstrap=1');
    const sig = xcSig({ g: data.groups, f: data.friends });
    const changed = sig !== _xcFriendSig;
    friendsData = { groups: data.groups || [], friends: data.friends || [] };
    _xcFriendSig = sig;
    window.__xcFriendsLoaded = true;
    xcCacheFriends(friendsData);
    if (typeof data.pending_requests === 'number' && typeof setReqCount === 'function') setReqCount(data.pending_requests);
    if (Array.isArray(data.my_groups)) {
      const gsig = xcSig(data.my_groups);
      const gChanged = gsig !== _xcGroupSig;
      myGroups = data.my_groups; _xcGroupSig = gsig;
      xcCacheSet('xc_cache_groups_v1', myGroups);
      if (gChanged && currentNav === 'friends' && !changed) renderSideList();
    }
    const mcf = $('meCardFriends'); if (mcf && friendsData.friends) mcf.innerHTML = ic20('users', 13) + ' ' + friendsData.friends.length + ' 位好友';
    if (changed && (currentNav === 'friends' || currentNav === 'chats')) renderSideList();
    else if (currentNav === 'friends' && $('sideList') && $('sideList').querySelector('.xc-fskel')) renderSideList();
    return friendsData;
  })().finally(() => { _xcFriendsInFlight = null; });
  return _xcFriendsInFlight;
}
function loadGroups() {
  if (_xcGroupsInFlight) return _xcGroupsInFlight;
  _xcGroupsInFlight = (async () => {
    const data = await api('/api/groups/mine');
    const sig = xcSig(data);
    const changed = sig !== _xcGroupSig;
    myGroups = Array.isArray(data) ? data : []; _xcGroupSig = sig;
    xcCacheSet('xc_cache_groups_v1', myGroups);
    if (changed && (currentNav === 'chats' || currentNav === 'friends')) renderSideList();
    return myGroups;
  })().finally(() => { _xcGroupsInFlight = null; });
  return _xcGroupsInFlight;
}
function totalUnread() {
  return conversations.reduce((s, c) => s + (mutedConvs.has(convKey(c)) ? 0 : (c.unread || 0)), 0);
}
function updateBadges() {
  const n = totalUnread();
  const b = $('navChatBadge');
  b.textContent = n; b.classList.toggle('hidden', !n);
}
function previewOf(c) {
  if (!c.last_content && !c.last_type) return '暂无消息';
  // (33·F) 会话列表预览：媒体/卡片类一律类型占位；E2EE 密文绝不进展示层
  const T = { image: '[图片]', video: '[视频]', file: '[文件]', audio: '[语音]', flash: '[闪照]', contact: '[名片]', location: '[位置]', redpacket: '[红包]', transfer: '[转账]', giftcard: '[会员卡]', sticker: '[表情]' };
  if (T[c.last_type]) return T[c.last_type];
  if (typeof c.last_content === 'string' && c.last_content.startsWith('E2EE1:')) return '[加密消息]';
  return c.last_content || '';
}
/* (R11) 会话行小图标：置顶 / 免打扰（线性 SVG，不再用 emoji） */
const WX_PIN_SVG = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4h6l-1 6 3 3H7l3-3-1-6z"/><path d="M12 13v7"/></svg>';
const WX_BELLOFF_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.7 3.3a6 6 0 0 0-9.5 5.1c.6 1.2.9 2.1.9 3.6l-.7 2.6a1 1 0 0 0 1 1.3h3"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/><path d="M15.5 9.2a6 6 0 0 1 1.4 3.9l.7 2.6"/><path d="m3 3 18 18"/></svg>';
/* (v1.10) 长列表分块懒渲染：首块 60 行进 DOM，其余滚动接近底部时逐块追加；
   点击/长按菜单走容器事件委托（不再逐行绑定，追加块自动生效）。 */
const XC_LIST_CHUNK = 60;
let _xcListRest = [], _xcListIO = null;
function xcBindSideListOnce(el) {
  if (el.__xcBound) return; el.__xcBound = true;
  let suppressClickUntil = 0;
  el.addEventListener('click', e => {
    if (currentNav !== 'chats') return; // 通讯录行有自己的 onclick
    if (Date.now() < suppressClickUntil) return; // 长按已弹菜单，吞掉随后的 click
    const item = e.target.closest && e.target.closest('.list-item[data-kind][data-id]');
    if (item) openChat(item.dataset.kind, Number(item.dataset.id));
  });
  el.addEventListener('contextmenu', e => {
    if (currentNav !== 'chats') return;
    const item = e.target.closest && e.target.closest('.list-item[data-kind][data-id]');
    if (item) { e.preventDefault(); convMenu(item.dataset.kind, Number(item.dataset.id)); }
  });
  /* (v1.16.4·C) 移动端长按出会话菜单（删会话/标已读/删好友）：WebView 长按不一定
     触发 contextmenu，旧版手机上根本进不了菜单。550ms、移动>10px 取消。 */
  let lpTimer = 0, lpX = 0, lpY = 0;
  const lpCancel = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; } };
  el.addEventListener('pointerdown', e => {
    if (currentNav !== 'chats' || e.pointerType === 'mouse') return;
    const item = e.target.closest && e.target.closest('.list-item[data-kind][data-id]');
    if (!item) return;
    lpX = e.clientX; lpY = e.clientY; lpCancel();
    lpTimer = setTimeout(() => {
      lpTimer = 0; suppressClickUntil = Date.now() + 600;
      convMenu(item.dataset.kind, Number(item.dataset.id));
    }, 550);
  }, { passive: true });
  el.addEventListener('pointermove', e => {
    if (lpTimer && (Math.abs(e.clientX - lpX) > 10 || Math.abs(e.clientY - lpY) > 10)) lpCancel();
  }, { passive: true });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => el.addEventListener(ev, lpCancel, { passive: true }));
}
function xcAppendListChunk(el) {
  const sentinel = el.querySelector('.xc-list-sentinel');
  if (!sentinel || !_xcListRest.length) { if (sentinel) sentinel.remove(); return; }
  const chunk = _xcListRest.splice(0, XC_LIST_CHUNK).join('');
  sentinel.insertAdjacentHTML('beforebegin', chunk);
  if (!_xcListRest.length) sentinel.remove();
  /* f23 时间规则包装只处理已渲染行；新追加行时间格式与 app.js fmtTime 一致，可接受 */
}
function renderSideList() {
  const el = $('sideList');
  if (currentNav === 'friends') return renderFriendsList(el);
  xcBindSideListOnce(el);
  setAzRailWx(null);
  const sorted = [...conversations].sort((a, b) => {
    const pa = pinned.has(convKey(a)) ? 1 : 0, pb = pinned.has(convKey(b)) ? 1 : 0;
    return pb - pa || (b.last_time || 0) - (a.last_time || 0);
  });
  const rows = sorted.map(c => { const muted = mutedConvs.has(convKey(c)); return `
    <div class="list-item ${currentChat && currentChat.kind === c.kind && currentChat.id === c.id ? 'active' : ''}"
         data-kind="${c.kind}" data-id="${c.id}">
      <span class="av-wrap"><img class="avatar" loading="lazy" decoding="async" src="${avatarUrl(c.avatar, c.name || '?')}">${c.unread ? (muted ? '<i class="av-dot"></i>' : `<i class="av-badge">${c.unread > 99 ? '99+' : c.unread}</i>`) : ''}</span>
      <div class="grow">
        <div class="name">${esc(c.name || (c.id===0?'系统通知':'(已注销)'))}${c.kind === 'private' ? roleBadge(c.role) : ''} ${pinned.has(convKey(c)) ? '<span class="pin-mark">' + WX_PIN_SVG + '</span>' : ''}</div>
        <div class="preview">${c.mention_unread ? '<b style="color:var(--badge)">[有人@你] </b>' : ''}${c.unread ? `<span class="wx-ncnt">[${c.unread}条] </span>` : ''}${esc(previewOf(c))}</div>
      </div>
      <span class="time-col"><span class="time">${c.last_time ? fmtTime(c.last_time) : ''}</span>${muted ? `<span class="mute-ico" title="消息免打扰">${WX_BELLOFF_SVG}</span>` : ''}</span>
    </div>`; });
  // 还没聊过的好友/群也列出来方便发起会话
  const chattedF = new Set(conversations.filter(c => c.kind === 'private').map(c => c.id));
  /* (v1.16.4·C) 已注销好友不进「未聊天」区：删掉会话后不会又冒一行僵尸（通讯录里仍可删好友） */
  const newFriends = friendsData.friends.filter(f => !chattedF.has(f.friend_id) && !f.deleted && f.username);
  if (newFriends.length) {
    rows.push('<div class="group-head">好友（未聊天）</div>');
    newFriends.forEach(f => rows.push(`
      <div class="list-item" data-kind="private" data-id="${f.friend_id}">
        <img class="avatar" loading="lazy" decoding="async" src="${avatarUrl(f.avatar, f.username)}">
        <div class="grow"><div class="name">${f.starred ? ic20('starFill', 11) + ' ' : ''}${esc(f.remark || f.username)}${roleBadge(f.role)}${f.remark ? ' <span class="preview">(' + esc(f.username) + ')</span>' : ''}</div><div class="preview">${esc(f.signature || '')}</div></div>
        <span class="dot ${f.online ? 'on' : ''}"></span>
      </div>`));
  }
  const chattedG = new Set(conversations.filter(c => c.kind === 'group').map(c => c.id));
  const newGroups = myGroups.filter(g => !chattedG.has(g.id));
  if (newGroups.length) {
    rows.push('<div class="group-head">群聊（未聊天）</div>');
    newGroups.forEach(g => rows.push(`
      <div class="list-item" data-kind="group" data-id="${g.id}">
        <img class="avatar" loading="lazy" decoding="async" src="${avatarUrl(g.avatar, g.name)}">
        <div class="grow"><div class="name">${esc(g.name)}</div><div class="preview">${g.member_count} 人</div></div>
      </div>`));
  }
  const keepTop = el.scrollTop; // 重绘保持滚动位置（静默同步/新消息不把列表拽回顶部）
  _xcListRest = rows.slice(XC_LIST_CHUNK);
  el.innerHTML = rows.length
    ? rows.slice(0, XC_LIST_CHUNK).join('') + (_xcListRest.length ? '<div class="xc-list-sentinel" aria-hidden="true"></div>' : '')
    : '<div class="empty-tip">暂无会话，去加好友聊天吧</div>';
  if (keepTop) el.scrollTop = keepTop;
  const sentinel = el.querySelector('.xc-list-sentinel');
  if (sentinel && 'IntersectionObserver' in window) {
    if (_xcListIO) _xcListIO.disconnect();
    _xcListIO = new IntersectionObserver(es => {
      if (es.some(e => e.isIntersecting)) xcAppendListChunk(el);
    }, { root: el, rootMargin: '600px' });
    _xcListIO.observe(sentinel);
  } else if (sentinel) {
    sentinel.textContent = '继续下拉加载更多';
    sentinel.onclick = () => xcAppendListChunk(el);
  }
}
function convMenu(kind, id) {
  const c = conversations.find(x => x.kind === kind && x.id === id) || { kind, id };
  const key = convKey(c);
  const isFriend = kind === 'private' && (friendsData.friends || []).some(f => f.friend_id === id);
  openModal(`<h3>会话设置${c.peer_deleted ? '（对方已注销）' : ''}</h3>
    <div class="m-row" style="justify-content:flex-start; flex-wrap:wrap;">
      <button class="ghost" data-xcarg1="${esc(key)}" onclick="togglePin(this.dataset.xcarg1)">${pinned.has(key) ? '取消置顶' : '置顶会话'}</button>
      <button class="ghost" data-xcarg1="${esc(key)}" onclick="toggleMute(this.dataset.xcarg1)">${mutedConvs.has(key) ? '取消免打扰' : '消息免打扰'}</button>
      ${c.unread ? `<button class="ghost" onclick="markConvRead('${kind}', ${id})">标为已读</button>` : ''}
      ${kind === 'private' ? `<button class="ghost" onclick="closeModal(); showProfile(${id})">查看资料</button>` : `<button class="ghost" onclick="closeModal(); showGroupInfo(${id})">群详情</button>`}
      <button class="ghost" onclick="closeModal()">关闭</button>
    </div>
    <div class="m-row" style="justify-content:flex-start; flex-wrap:wrap; margin-top:8px;">
      <button class="danger" onclick="deleteConversation('${kind}', ${id})">删除会话</button>
      ${isFriend ? `<button class="danger" onclick="deleteFriendFromConv(${id})">删除好友</button>` : ''}
    </div>`);
}
/* (v1.16.4·C) 长按清未读：服务端标已读 + 本地红点立即清（已注销对方同样可用） */
async function markConvRead(kind, id) {
  closeModal();
  const c = conversations.find(x => x.kind === kind && x.id === id);
  if (c) { c.unread = 0; c.mention_unread = 0; }
  updateBadges(); renderSideList();
  try {
    if (kind === 'private') await api('/api/messages/private/' + id + '/read', { method: 'POST', body: {} });
    else await api('/api/messages/group/' + id); // 群历史接口即推进已读位点
    loadConversations();
  } catch (e) { toast(uiErrText38(e)); loadConversations(); }
}
/* (v1.16.4·C) 删除会话：只删自己这边（列表行+历史视图+未读），对方与消息本体不动 */
async function deleteConversation(kind, id) {
  if (!await uiConfirm('删除该会话？只是你这边不再显示这段聊天记录，对方不受影响。', { danger: true, okText: '删除' })) return;
  closeModal();
  try {
    await api('/api/messages/conversations/delete', { method: 'POST', body: { kind, id } });
  } catch (e) { toast(uiErrText38(e)); return; }
  conversations = conversations.filter(x => !(x.kind === kind && x.id === id));
  pinned.delete(kind + ':' + id); mutedConvs.delete(kind + ':' + id);
  try {
    localStorage.setItem('xc_pinned', JSON.stringify([...pinned]));
    localStorage.setItem('xc_muted', JSON.stringify([...mutedConvs]));
  } catch {}
  if (currentChat && currentChat.kind === kind && currentChat.id === id) {
    currentChat = null;
    $('chatPanel').classList.add('hidden');
    $('chatEmpty').classList.remove('hidden');
    applyPeerDeletedUI(false);
  }
  toast('会话已删除');
  updateBadges(); renderSideList(); loadConversations();
}
async function deleteFriendFromConv(fid) {
  if (!await uiConfirm('确定删除该好友？双方好友关系都会解除（聊天记录保留，可在会话里另行删除）。', { danger: true, okText: '删除' })) return;
  closeModal();
  try { await api('/api/friends/' + fid, { method: 'DELETE' }); }
  catch (e) { toast(uiErrText38(e)); return; }
  delete userCache[fid];
  toast('好友已删除');
  const pc = $('profileCard'); if (pc) pc.classList.add('hidden');
  loadFriends(); loadConversations();
}
function togglePin(key) {
  pinned.has(key) ? pinned.delete(key) : pinned.add(key);
  localStorage.setItem('xc_pinned', JSON.stringify([...pinned]));
  closeModal(); renderSideList();
}
function toggleMute(key) {
  mutedConvs.has(key) ? mutedConvs.delete(key) : mutedConvs.add(key);
  localStorage.setItem('xc_muted', JSON.stringify([...mutedConvs]));
  closeModal(); renderSideList(); updateBadges();
}

/* ================= 聊天 ================= */
const userCache = {};
async function getUserCard(uid) {
  if (userCache[uid]) return userCache[uid];
  try {
    const u = await api('/api/auth/users/' + uid);
    userCache[uid] = u;
    return u;
  } catch {
    /* (v1.16.4·C) 资料卡拉不到（已注销/被删/旧服务端 404）回墓碑，绝不让
       openChat/renderMsg 因取名失败整窗打不开。 */
    const tomb = { id: uid, username: '(已注销)', avatar: '', deleted: true, peer_deleted: 1, isFriend: false };
    userCache[uid] = tomb;
    return tomb;
  }
}
/* (v1.16.4·C) 已注销会话只读态：顶部提示 + 输入区禁用（切回正常会话恢复） */
function applyPeerDeletedUI(deleted) {
  const list = $('msgList');
  const old = document.getElementById('deletedHint34');
  if (deleted && list && !old) {
    const div = document.createElement('div');
    div.id = 'deletedHint34'; div.className = 'deleted-hint34';
    div.textContent = '该账号已注销，以下为历史聊天记录';
    list.parentElement && list.parentElement.insertBefore(div, list);
  } else if (!deleted && old) old.remove();
  const input = $('msgInput'), send = $('btnSend');
  if (input) {
    input.disabled = !!deleted;
    input.placeholder = deleted ? '对方已注销，无法发送消息' : '输入消息';
    if (deleted) input.blur();
  }
  if (send) send.disabled = !!deleted;
  ['btnEmoji', 'btnAttachToggle'].forEach(id => { const b = $(id); if (b) b.disabled = !!deleted; });
}
let _chatGen1151=0;
async function openChat(kind, id) { const _gen=++_chatGen1151;
  const conv0 = conversations.find(c => c.kind === kind && c.id === id);
  const friend0 = kind === 'private' ? friendsData.friends.find(f => f.friend_id === id) : null;
  /* (v1.16.4·C) 已注销对方：本地已知标记先行，取名失败回「(已注销)」，
     绝不因资料卡 404 让整个会话打不开/未读清不掉。 */
  let peerDeleted = !!(conv0 && conv0.peer_deleted) || !!(friend0 && friend0.deleted);
  let name = kind === 'private'
    ? ((friend0 && friend0.username) || (conv0 && conv0.name) || '')
    : (myGroups.find(g => g.id === id)?.name || (conv0 && conv0.name) || '群聊');
  if (kind === 'private' && !name) {
    const card = await getUserCard(id);
    name = card.username || '(已注销)';
    if (card.deleted || card.peer_deleted) peerDeleted = true;
  }
  if (_gen !== _chatGen1151) return; /* 快速切会话：旧 openChat 迟到丢弃防串话 */
  currentChat = { kind, id, name, peerDeleted };
  currentPage = 1; hasMore = true; quoteMsg = null;
  $('quoteBar').classList.add('hidden');
  $('chatEmpty').classList.add('hidden');
  $('chatPanel').classList.remove('hidden');
  $('chatTitle').innerHTML = esc(name) + (kind === 'private' ? roleBadge(peerRoleOf(id)) : '');
  if (kind === 'private' && !peerRoleOf(id)) getUserCard(id).then(u => {
    if (!currentChat || currentChat.kind !== 'private' || currentChat.id !== id) return;
    $('chatTitle').innerHTML = esc(name) + roleBadge(u.role);
    if ((u.deleted || u.peer_deleted) && !currentChat.peerDeleted) { currentChat.peerDeleted = true; applyPeerDeletedUI(true); }
  }).catch(() => {});
  $('chatSub').textContent = peerDeleted ? '该账号已注销' : '';
  $('msgList').innerHTML = '';
  applyPeerDeletedUI(peerDeleted);
  /* 打开即清红点（本地先清，历史接口同步服务端已读；历史拉取失败也不留红点） */
  const c = conversations.find(x => x.kind === kind && x.id === id);
  if (c) { c.unread = 0; c.mention_unread = 0; }
  updateBadges(); renderSideList();
  try { await loadHistory(true); } catch (e) {
    if (kind === 'private') api('/api/messages/private/' + id + '/read', { method: 'POST', body: {} }).catch(() => {});
    throw e;
  }
  if (currentChat && currentChat.kind === kind && currentChat.id === id && window._peerDeletedHist) {
    currentChat.peerDeleted = true; applyPeerDeletedUI(true);
    $('chatSub').textContent = '该账号已注销';
  }
  await restoreOutbox(); // (23) 本会话若有断线时留下的未送达消息，重建气泡并补发
  updateBadges(); renderSideList();
  if (kind === 'group' && socket) socket.emit('group:join-room', { groupId: id });
}
async function loadHistory(first = false) {
  if (!currentChat) return;
  const _chat = { ...currentChat }, _page = currentPage;
  const url = _chat.kind === 'private'
    ? '/api/messages/private/' + _chat.id + '?page=' + _page
    : '/api/messages/group/' + _chat.id + '?page=' + _page;
  const data = await api(url);
  if (!currentChat || currentChat.kind !== _chat.kind || currentChat.id !== _chat.id) return; /* 已切会话，旧历史不串入 */
  const list = Array.isArray(data) ? data : (data.messages || []);
  if (data && data.peerLastReadId !== undefined) window._peerLastReadId = data.peerLastReadId;
  window._peerDeletedHist = !!(data && data.peer_deleted); // (v1.16.4·C)
  if (window.noteMsgSeq) list.forEach(m => window.noteMsgSeq(_chat.kind, _chat.id, m.seq)); // (R1) 记录已见 seq 供重连增量同步
  if (list.length < 30) hasMore = false;
  const box = $('msgList');
  const oldHeight = box.scrollHeight;
  const frag = document.createDocumentFragment();
  for (const m of list) frag.appendChild(await renderMsg(m));
  box.prepend(frag);
  if (first) box.scrollTop = box.scrollHeight; // (32·C) 首次渲染直接定位最新消息（CSS 已改 auto，无滚动动画）
  else box.scrollTop = box.scrollHeight - oldHeight;
  decorateMsgList();
}
/* (32·C) 新消息跟随：仅当用户已在底部附近（<160px）时平滑跟随；在翻历史时不抢滚动 */
function followBottom32(box) {
  box = box || $('msgList'); if (!box) return;
  /* v1.21.6 微信式：对方新消息在底部附近平滑跟随；看历史不打扰，只提示新消息按钮 */
  if (box.scrollHeight - box.scrollTop - box.clientHeight < 200) {
    box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
  } else if (window.xcShowNewMsgBtn1216) window.xcShowNewMsgBtn1216();
}
window.pinChatBottom1216 = function () { /* 自己发送：平滑滚到新消息 */
  const b = $('msgList'); if (!b) return;
  if (window.xcHideNewMsgBtn1216) window.xcHideNewMsgBtn1216();
  b.scrollTo({ top: b.scrollHeight, behavior: 'smooth' });
  setTimeout(() => { if (b.scrollHeight - b.scrollTop - b.clientHeight > 4) b.scrollTo({ top: b.scrollHeight, behavior: 'smooth' }); }, 350);
};
window.followBottom32 = followBottom32;
let _xcHistLoading = false, _xcHistRaf = false;
$('msgList').addEventListener('scroll', e => {
  if (_xcHistRaf) return; _xcHistRaf = true;
  requestAnimationFrame(async () => {
    _xcHistRaf = false;
    if (e.target.scrollTop < 40 && hasMore && currentChat && !_xcHistLoading) {
      _xcHistLoading = true;
      try { currentPage++; await loadHistory(); } catch { currentPage = Math.max(1, currentPage - 1); } finally { _xcHistLoading = false; }
    }
  });
}, { passive: true });
async function renderMsg(m) {
  const row = document.createElement('div');
  const isMe = m.from_id === me.id || m.from === me.id;
  const fromId = m.from_id;
  if (m.recalled) {
    row.className = 'system-line';
    row.textContent = (isMe ? '你' : '对方') + '撤回了一条消息';
    return row;
  }
  if (m.type === 'system') {
    row.className = 'system-line';
    row.textContent = m.content;
    return row;
  }
  row.className = 'msg-row' + (isMe ? ' me' : '');
  row.dataset.mid = m.id;
  row.dataset.ts = m.created_at || 0;
  row.dataset.from = fromId === undefined || fromId === null ? '' : fromId;
  let senderName = '', senderAvatar = me.avatar;
  if (fromId === 0) { senderName = '小助手 🤖'; senderAvatar = ''; }
  if (currentChat && currentChat.kind === 'group' && !isMe) {
    senderName = m.username || '';
    senderAvatar = m.avatar;
  } else if (!isMe) {
    const u = await getUserCard(fromId).catch(() => null);
    senderName = u ? u.username : '';
    senderAvatar = u ? u.avatar : null;
  }
  let inner = '';
  if (m.type === 'text' && typeof m.content === 'string' && m.content.startsWith(E2EE_PREFIX) && currentChat && currentChat.kind === 'private') {
    m = { ...m, content: await e2eeDecrypt(currentChat.id, m.content), _encrypted: true };
  }
  if (m.type === 'text' && typeof m.content === 'string' && m.content.startsWith('E2EEG1:') && currentChat && currentChat.kind === 'group') {
    m = { ...m, content: await e2eeGroupDecrypt(m.from_id, m.content), _encrypted: true };
  }
  if (m.quote_snapshot) {
    try {
      const q = JSON.parse(m.quote_snapshot);
      const qText = q.type === 'text' ? ((q.content || '').startsWith(E2EE_PREFIX) ? '[加密消息]' : (q.content || '').slice(0, 60)) : '[' + q.type + ']';
      inner += `<div class="quote-box" style="cursor:pointer;" title="点我跳到原消息" onclick="jumpToMsg(${Number(q.id)||0})">引用 ${esc(q.from_name)}：${esc(qText)}</div>`;
    } catch {}
  }
  if (m.burn && !isMe) setTimeout(() => burnAway(m, row), 9000);
  if (m.type === 'text' && /^🎲 [1-6]$/.test(m.content || '')) inner += `<span style="font-size:44px;">${esc(m.content)}</span>`;
  else if (m.type === 'text' && ['✊ 石头', '✌️ 剪刀', '🖐 布'].includes(m.content)) inner += `<span style="font-size:34px;">${esc(m.content)}</span>`;
  else if (m.type === 'image') inner += `<img loading="lazy" class="chat-img" src="${esc(thumbUrlOf(m.content))}" data-xcarg1="${esc(m.content)}" onerror="this.onerror=null;this.src=this.dataset.xcarg1" data-xcarg2="${esc(m.content)}" onclick="openLightbox(this.dataset.xcarg2)">`;
  else if (m.type === 'sticker') inner += `<img loading="lazy" src="${esc(m.content)}" style="width:110px; height:110px; object-fit:contain;">`;
  else if (m.type === 'redpacket') { let p = {}; try { p = JSON.parse(m.content); } catch {} inner += `<div class="rp-card rp-card32" data-pid="${Number(p.packetId)||0}" onclick="openRpCard32(${Number(p.packetId)||0}, this)"><div class="rp32-top"><span class="rp32-coin">${ic20('redpacket', 22)}</span><div class="rp32-main"><div class="rp-bless">${esc(p.blessing || '恭喜发财，大吉大利')}</div><div class="rp-sub">${p.mode === 'equal' ? '普通红包' : '拼手气红包'}</div></div></div><div class="rp-amount1242">¥${((p.amount_cents||p.total_cents||0)/100).toFixed(2)}</div><div class="rp32-status">点击拆开</div></div>`; }
  else if (m.type === 'transfer') { let p = {}; try { p = JSON.parse(m.content); } catch {} inner += `<div class="rp-card transfer" onclick="openTransfer(${Number(p.transferId)||0})"><div class="rp-coin">💸</div><div><div class="rp-bless">¥${((p.amount_cents || 0) / 100).toFixed(2)}</div><div class="rp-sub">${esc(p.note || '转账')} · 点击收款/查看</div></div></div>`; }
  else if (m.type === 'location') { let p = {}; try { p = JSON.parse(m.content); } catch {} inner += `<a class="file-link" href="https://uri.amap.com/marker?position=${Number(p.lng)||0},${Number(p.lat)||0}" target="_blank">📍 ${esc(p.name || '我的位置')}（点开地图）</a>`; }
  else if (m.type === 'contact') { let p = {}; try { p = JSON.parse(m.content); } catch {} inner += `<div class="rp-card contact" onclick="showProfile(${Number(p.userId)||0})"><img class="avatar" src="${avatarUrl(p.avatar, p.username)}"><div><div class="rp-bless">${esc(p.username || '名片')}</div><div class="rp-sub">个人名片 · 点击查看</div></div></div>`; }
  else if (m.type === 'giftcard') { let p = {}; try { p = JSON.parse(m.content); } catch {} inner += `<div class="rp-card gift" onclick="claimGift(${Number(p.giftId)||0}, this)"><div class="rp-coin">${p.level >= 2 ? '👑' : '🎁'}</div><div><div class="rp-bless">${esc(p.name || 'VIP')} · ${p.months || 1}个月</div><div class="rp-sub">好友赠送的会员卡 · 点击领取</div></div></div>`; }
  else if (m.type === 'audio') { const secs = parseInt(m.file_name) || 0; const w = Math.min(210, 74 + secs * 5); const played = localStorage.getItem('xc_vplayed_' + m.id); inner += `<div class="voice-bubble ${isMe ? 'mine' : ''}" style="width:${w}px" data-xcarg1="${esc(m.content)}" onclick="playVoice(this, this.dataset.xcarg1, ${m.id})">
      <span class="v-ico">${ic20('volume', 18)}</span><span class="v-bars">${'<i></i>'.repeat(12)}</span><span class="v-sec">${secs || ''}″</span>
      ${!isMe && !played ? '<span class="v-dot"></span>' : ''}</div>
      ${m.extra ? `<div class="v-text"><a href="#" onclick="this.nextElementSibling.classList.toggle('hidden'); return false;">转文字</a><div class="hidden" style="margin-top:3px;">${esc(m.extra)}</div></div>` : ''}`; }
  else if (m.type === 'video') inner += `<video controls playsinline preload="metadata" src="${esc(m.content)}"></video>`;
  else if (m.type === 'video_card') { let p = {}; try { p = JSON.parse(m.content); } catch {} inner += `<div class="vcard35" onclick="playVideoCard35(${Number(p.video_id)||0})"><div class="vcard35-cover">${p.cover ? `<img src="${esc(p.cover)}" alt="">` : ''}<span class="vcard35-play">${ic20('play', 22)}</span></div><div class="vcard35-main"><div class="vcard35-title">${esc(p.title || '分享了一个视频')}</div><div class="vcard35-sub">@${esc(p.author || '')} · 视频分享 · 点开播放</div></div></div>`; }
  else if (m.type === 'file') inner += `<a class="file-link" href="${/^\/uploads\//.test(String(m.content||''))?esc(m.content):'#'}" download>📎 ${esc(m.file_name || '文件')}（${m.file_size ? Math.ceil(m.file_size / 1024) + 'KB' : ''}）</a>`;
  else inner += (m._encrypted ? '🔒 ' : '') + esc(m.content);
  const mentions = m.mentions ? JSON.parse(m.mentions || '[]') : [];
  if (mentions.includes(me.id)) row.classList.add('mention-me');
  row._msg = m;
  row.innerHTML = `
    <img class="avatar" loading="lazy" decoding="async" src="${avatarUrl(isMe ? me.avatar : senderAvatar, isMe ? me.username : senderName)}">
    <div class="bubble-wrap">
      ${senderName && currentChat.kind === 'group' ? `<div class="sender-name">${esc(senderName)}${roleBadge(m.role || m.from_role)}</div>` : ''}
      <div class="bubble">${inner}</div>
      <div class="msg-reactions">${reactionChipsHtml(m.reactions)}</div>
      <div class="msg-meta"><span>${fmtTime(m.created_at)}</span>${m.edited ? '<span>已编辑</span>' : ''}${m.burn ? '<span>🔥 阅后即焚</span>' : ''}${isMe ? `<button type="button" class="msg-fail${m.status === 'failed' ? '' : ' hidden'}" title="发送失败，点按重发">!</button>` : ''}${isMe && currentChat.kind === 'private' ? `<span class="msg-status">${statusTextFor(m)}</span>` : ''}</div>
    </div>`;
  const failBtn = row.querySelector('.msg-fail');
  if (failBtn) failBtn.onclick = () => resendRow(row);
  const rxBox = row.querySelector('.msg-reactions');
  if (rxBox) rxBox.onclick = () => openTapback(m, row);
  return row;
}
async function msgAction(act, m, row) {
  if (act === 'react') {
    openTapback(m, row);
  } else if (act === 'quote') {
    quoteMsg = m;
    $('quoteText').textContent = '引用：' + (m.type === 'text' ? m.content.slice(0, 50) : '[' + m.type + ']');
    $('quoteBar').classList.remove('hidden');
    $('msgInput').focus();
  } else if (act === 'fav') {
    api('/api/favorites', { method: 'POST', body: { kind: currentChat.kind, refId: m.id } })
      .then(() => toast('已收藏 ⭐')).catch(e => toast(uiErrText38(e)));
  } else if (act === 'recall') {
    socket.emit('message:recall', { kind: currentChat.kind, id: m.id }, r => {
      if (!r || !r.ok) toast((r && r.msg) || '撤回失败');
    });
  } else if (act === 'forward') {
    forwardMsg(m);
  } else if (act === 'tts') {
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(m.content.slice(0, 300));
      u.lang = 'zh-CN';
      speechSynthesis.speak(u);
    } catch { toast('当前浏览器不支持朗读'); }
  } else if (act === 'edit') {
    const v = await uiPrompt('编辑消息：', { def: m.content });
    if (v === null || !v.trim()) return;
    api('/api/messages/edit', { method: 'POST', body: { kind: currentChat.kind, id: m.id, content: v } })
      .then(d => { const b = row.querySelector('.bubble'); if (b) b.textContent = d.content; toast('已编辑（对方刷新后可见）'); })
      .catch(e => toast(uiErrText38(e)));
  } else if (act === 'multi') {
    enterMulti(m, row);
  } else if (act === 'pin') {
    api('/api/pins', { method: 'POST', body: { scope: currentChat.kind, scopeId: currentChat.id, messageId: m.id } })
      .then(() => { toast('已置顶 📌'); loadPins(); }).catch(e => toast(uiErrText38(e)));
  } else if (act === 'vault') {
    vaultStoreMessage(m);
  } else if (act === 'report') {
    const reason = await uiPrompt('举报这条消息的原因（可选）：');
    if (reason === null) return;
    api('/api/reports', { method: 'POST', body: { targetType: 'message', targetId: m.id, reason } })
      .then(() => toast('已举报，管理员会审核')).catch(e => toast(uiErrText38(e)));
  }
}
$('quoteCancel').onclick = () => { quoteMsg = null; $('quoteBar').classList.add('hidden'); };
function forwardMsg(m) {
  const targets = conversations.map(c => `<label class="check-row"><input type="radio" name="fwd" value="${c.kind}:${c.id}"> ${c.kind === 'group' ? '👥 ' : ''}${esc(c.name || '')}</label>`).join('');
  openModal(`<h3>转发到</h3><div class="search-result">${targets || '暂无其他会话'}</div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button>
    <button class="primary" id="fwdGo">转发</button></div>`);
  $('fwdGo').onclick = () => {
    const sel = document.querySelector('input[name="fwd"]:checked');
    if (!sel) return toast('先选一个会话');
    const [kind, id] = sel.value.split(':');
    const payload = { type: m.type, content: m.content, fileName: m.file_name, fileSize: m.file_size };
    if (kind === 'private') socket.emit('private:send', { to: Number(id), ...payload });
    else socket.emit('group:send', { groupId: Number(id), ...payload });
    closeModal(); toast('已转发');
  };
}
/* ================= 正式版：消息状态机 + 断线队列 + Tapback =================
   状态流：sending（本地乐观插入）→ sent（服务端 ack）→ delivered（对方客户端回执）→ read（对方打开会话）。
   断线时消息留在本地队列（未送达），重连后按序重发；每条带 clientMsgId，服务端按 msg_nonces 幂等去重，重发不会重复落库。
   服务端明确拒绝（敏感词/拉黑/禁言等）→ 回滚气泡并把原文还回输入框，不留假消息。 */
const outbox = new Map(); // clientMsgId -> entry
function newClientId() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
function statusTextFor(m) {
  if (!m) return '';
  if (m.status === 'sending') return '发送中…';
  if (m.status === 'queued') return '未送达 · 等待网络';
  if (m.status === 'failed') return '发送失败';
  if (m.status === 'read' || (window._peerLastReadId && m.id && m.id <= window._peerLastReadId)) return '已读';
  if (m.status === 'delivered') return '已送达';
  return '已发送';
}
function setRowStatus(row, m, st) {
  if (m) m.status = st;
  const sp = row && row.querySelector('.msg-status');
  if (sp) sp.textContent = statusTextFor(m || { status: st });
  const fb = row && row.querySelector('.msg-fail');
  if (fb) fb.classList.toggle('hidden', st !== 'failed');
}
function emitOutbox(entry) {
  /* 分账号：条目归属与当前登录账号不一致绝不发出（切账号串发防线） */
  if (entry.uid && me && Number(entry.uid) !== Number(me.id)) return;
  if (!socket || !socket.connected) { setRowStatus(entry.row, entry.localMsg, 'queued'); return; }
  setRowStatus(entry.row, entry.localMsg, 'sending');
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => { if (outbox.has(entry.clientMsgId) && socket && socket.connected) setRowStatus(entry.row, entry.localMsg, 'failed'); }, 10000);
  const done = r => settleSend(entry, r);
  if (entry.kind === 'private') socket.emit('private:send', { to: entry.targetId, ...entry.payload }, done);
  else socket.emit('group:send', { groupId: entry.targetId, ...entry.payload }, done);
}
function settleSend(entry, r) {
  clearTimeout(entry.timer);
  if (!outbox.has(entry.clientMsgId)) return; // 已被服务端回声收编
  if (r && r.ok && r.msg) {
    outbox.delete(entry.clientMsgId);
    // (33·H) 发送成功 → 清掉该会话草稿（本地 + 云端）。(38·R) 统一走 clearSentDraft38
    // （落墓碑 + 清双端），且 adoptEcho 回声路径共用同一函数——此前回声先到时本段被短路。
    if (entry.plainText) window.clearSentDraft38(entry.kind, entry.targetId, entry.plainText);
    entry.localMsg.id = r.msg.id;
    entry.localMsg.created_at = r.msg.created_at;
    if (r.msg.quote_snapshot) entry.localMsg.quote_snapshot = r.msg.quote_snapshot;
    entry.row.dataset.mid = r.msg.id;
    entry.row.dataset.ts = r.msg.created_at;
    setRowStatus(entry.row, entry.localMsg, r.msg.status || 'sent');
    persistOutbox();
    decorateMsgList();
    loadConversations();
  } else {
    outbox.delete(entry.clientMsgId);
    persistOutbox();
    entry.row.remove();
    if (entry.plainText && $('msgInput') && currentChat && currentChat.kind === entry.kind && currentChat.id === entry.targetId && !$('msgInput').value) {
      $('msgInput').value = entry.plainText;
      $('msgInput').focus();
    }
    // (33·H) 发送失败 → 草稿保留（本地 + 云端都回写，离开会话再回来仍在）
    if (entry.plainText) {
      const key = entry.kind + ':' + entry.targetId;
      if (!localStorage.getItem('xc_draft_' + key)) localStorage.setItem('xc_draft_' + key, entry.plainText);
      try { api('/api/f22/drafts', { method: 'PUT', body: { convKey: key, content: entry.plainText } }).catch(() => {}); } catch {}
    }
    toast((r && r.msg) || '发送失败');
    decorateMsgList();
  }
}
function resendRow(row) {
  const entry = row && row.dataset.cid && outbox.get(row.dataset.cid);
  if (entry) emitOutbox(entry);
}
function flushOutbox() {
  outbox.forEach(entry => { if (['queued', 'sending', 'failed'].includes(entry.localMsg.status)) emitOutbox(entry); });
}
/* (23) 离线队列持久化：以前队列只在内存里，断线时刷新/杀掉页面消息就丢了。
   现在未送达条目落 localStorage（E2EE 内容在入队前已是密文），打开对应会话时重建气泡并补发；
   服务端按 clientMsgId 幂等去重，补发不会重复落库。 */
const OUTBOX_KEY = 'xc_outbox_v1';
/* 离线队列分账号：每条带 uid；持久化只替换本账号条目、保留其它账号条目
   （旧版合并全账号+conn1161 把无标签条目全打当前 uid，切账号会串发/丢队列）。
   无 uid 的存量条目归属不明，恢复时丢弃、持久化时清掉，宁丢不串。 */
function persistOutbox() {
  try {
    const uid = (typeof me !== 'undefined' && me && me.id) || null;
    if (!uid) return; // 未登录态不覆盖存储，防把其它账号队列冲掉
    const arr = [];
    outbox.forEach(e => {
      if (e.uid && Number(e.uid) !== Number(uid)) return;
      const s = JSON.stringify(e.payload || {});
      if (s.length > 60000) return; // 超大载荷不落本地（图片/文件走 URL，一般都很小）
      arr.push({ clientMsgId: e.clientMsgId, uid, kind: e.kind, targetId: e.targetId, payload: e.payload, plainText: e.plainText || '' });
    });
    let old = []; try { old = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); } catch {}
    if (!Array.isArray(old)) old = [];
    const others = old.filter(x => x && x.uid && Number(x.uid) !== Number(uid)).slice(-50);
    const merged = others.concat(arr.slice(-50));
    if (merged.length) localStorage.setItem(OUTBOX_KEY, JSON.stringify(merged));
    else localStorage.removeItem(OUTBOX_KEY);
  } catch {}
}
async function restoreOutbox() {
  if (!currentChat) return;
  let arr = [];
  try { arr = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); } catch {}
  for (const p of arr) {
    if (!p || outbox.has(p.clientMsgId)) continue;
    if (!p.uid || !me || Number(p.uid) !== Number(me.id)) continue; /* 只恢复本账号，他人条目留在存储里等其重登 */
    if (p.kind !== currentChat.kind || Number(p.targetId) !== Number(currentChat.id)) continue;
    const localMsg = {
      id: 0, from_id: me.id, type: p.payload.type, content: p.payload.content,
      file_name: p.payload.fileName, file_size: p.payload.fileSize, extra: p.payload.extra || '',
      created_at: Date.now(), status: 'queued', burn: p.payload.burn,
      quote_snapshot: null,
    };
    const row = await renderMsg(localMsg);
    row.dataset.cid = p.clientMsgId;
    if (currentChat && currentChat.kind === p.kind && Number(currentChat.id) === Number(p.targetId)) $('msgList').appendChild(row);
    const entry = { clientMsgId: p.clientMsgId, uid: p.uid, kind: p.kind, targetId: p.targetId, payload: p.payload, plainText: p.plainText, row, localMsg, timer: null };
    outbox.set(p.clientMsgId, entry);
    emitOutbox(entry);
  }
  decorateMsgList();
}
function adoptEcho(m, kind) {
  const box = $('msgList');
  if (!box) return false;
  if (box.querySelector(`[data-mid="${m.id}"]`)) return true;
  for (const entry of outbox.values()) {
    /* (v1.16.1·③) 回声收编必须同会话：旧版只比 kind+type+content，
       同一句话发给两个人/两个群时先到的回声会收编错条目（串消息、状态错位） */
    const echoTarget = kind === 'private' ? m.to_id : m.group_id;
    if (entry.kind === kind && Number(entry.targetId) === Number(echoTarget)
      && entry.payload.type === m.type && entry.payload.content === m.content) {
      clearTimeout(entry.timer);
      outbox.delete(entry.clientMsgId);
      /* (38·R) 回声收编同样是发送确认：必须与 settleSend 走同一清草稿路径。
         旧代码此处直接 return，settleSend 随后因条目已删而短路，草稿清理永不执行——
         回声与 ack 的到达顺序决定 bug 是否出现，这就是第 37 轮修后真机仍复现的真根因。 */
      if (entry.plainText) window.clearSentDraft38(entry.kind, entry.targetId, entry.plainText);
      entry.localMsg.id = m.id;
      entry.localMsg.created_at = m.created_at;
      entry.row.dataset.mid = m.id;
      entry.row.dataset.ts = m.created_at;
      setRowStatus(entry.row, entry.localMsg, m.status || 'sent');
      persistOutbox();
      decorateMsgList();
      return true;
    }
  }
  return false;
}
function setConnBar(online) {
  const bar = $('chatConnBar');
  if (!bar) return;
  if (online) {
    if (!bar.classList.contains('hidden')) {
      bar.textContent = '连接已恢复，队列消息自动发送中';
      bar.classList.add('ok');
      setTimeout(() => { bar.classList.add('hidden'); bar.classList.remove('ok'); }, 1800);
    }
  } else {
    bar.textContent = '连接已断开 · 消息会先留在本地队列，恢复后自动发送';
    bar.classList.remove('ok');
    bar.classList.remove('hidden');
  }
}
/* 气泡分组与时间分隔：同人连发收紧间距、头像只在组内最后一条、间隔 >1 小时才插居中时间 */
function fmtSepTime(ts) {
  const d = new Date(ts);
  const hm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (d.toDateString() === new Date().toDateString()) return hm;
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return '昨天 ' + hm;
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
}
function decorateMsgList() {
  const box = $('msgList');
  if (!box) return;
  box.querySelectorAll('.msg-time-sep').forEach(el => el.remove());
  const rows = [...box.querySelectorAll('.msg-row')];
  let prev = null;
  rows.forEach((row, i) => {
    const ts = Number(row.dataset.ts || 0);
    const fromId = row.dataset.from;
    if (prev && ts && prev.ts && ts - prev.ts > 3600000) {
      const sep = document.createElement('div');
      sep.className = 'msg-time-sep';
      sep.textContent = fmtSepTime(ts);
      box.insertBefore(sep, row);
      prev = null;
    }
    /* 防卡死：只在状态真的变化时写 class。旧实现每条消息到达都对全部行
       remove+add（净效果不变也产生 mutation），惊动全站观察器全页扫描，
       历史越长/群越热闹越卡。toggle(force) 同值不产生变更记录。 */
    row.classList.toggle('grp', !!(prev && prev.fromId === fromId));
    const next = rows[i + 1];
    row.classList.toggle('grp-mid', !!(next && next.dataset.from === fromId && ts && Number(next.dataset.ts || 0) - ts <= 3600000));
    prev = { fromId, ts };
  });
}
/* Tapback 反应：六个固定反应贴在气泡角上，双方可见、落库、实时同步 */
const TAPBACKS = ['❤️', '👍', '👎', '😄', '‼️', '❓'];
function reactionChipsHtml(reactions) {
  if (!Array.isArray(reactions) || !reactions.length) return '';
  return reactions.map(r => `<span class="rx-chip${(r.users || []).includes(me.id) ? ' mine' : ''}">${esc(r.emoji)}${r.count > 1 ? ' ' + r.count : ''}</span>`).join('');
}
function updateReactionChips(row, reactions) {
  const box = row && row.querySelector('.msg-reactions');
  if (box) box.innerHTML = reactionChipsHtml(reactions);
  if (row && row._msg) row._msg.reactions = reactions;
}
function openTapback(m, row) {
  document.querySelectorAll('.tapback-pop').forEach(el => el.remove());
  if (!m || !m.id) { toast('消息发送中，稍后再贴反应'); return; }
  const wrap = row && row.querySelector('.bubble-wrap');
  if (!wrap) return;
  const pop = document.createElement('div');
  pop.className = 'tapback-pop';
  pop.innerHTML = TAPBACKS.map(e => `<button type="button">${e}</button>`).join('');
  pop.querySelectorAll('button').forEach(b => b.onclick = async () => {
    const emoji = b.textContent;
    pop.remove();
    try {
      const d = await api('/api/f3/reactions', { method: 'POST', body: { messageId: Number(m.id), scope: currentChat.kind, emoji } });
      updateReactionChips(row, d.reactions);
    } catch (e) { toast(uiErrText38(e)); }
  });
  wrap.appendChild(pop);
  setTimeout(() => {
    const h = ev => { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('pointerdown', h); } };
    document.addEventListener('pointerdown', h);
  }, 0);
}

async function sendPayload(payload) {
  if (!currentChat) return;
  /* (v1.16.4·C) 已注销会话只读：所有发送入口（文本/图片/语音/红包等走 sendPayload 的）统一拦 */
  if ((payload.__chatKind || currentChat.kind) === 'private' && (payload.__peerDeleted || currentChat.peerDeleted)) { toast('对方已注销，无法发送消息'); return; }
  const kind = payload.__chatKind || currentChat.kind, targetId = payload.__chatId != null ? payload.__chatId : currentChat.id; const quoteSnap = quoteMsg; delete payload.__chatKind; delete payload.__chatId; delete payload.__peerDeleted; /* 同步捕获目标与引用 */
  const plainText = payload.type === 'text' ? payload.content : '';
  if (payload.type === 'text' && e2eeEnabledFor({ kind, id: targetId })) {
    const cipher = kind==='group' ? await e2eeGroupEncrypt(targetId, payload.content) : await e2eeEncrypt(targetId, payload.content);
    if (cipher) payload = { ...payload, content: cipher };
    else if(localStorage.getItem('xc_e2ee_on_'+targetId)==='1'){toast('加密失败，消息未发送，请重试');return;} else if(!window.__xcE2EEWarn){window.__xcE2EEWarn=1;toast('对方未启用加密，本条普通发送');}
  }
  // 群聊 @：解析文本中的 @昵称
  let mentions = [];
  if (kind === 'group' && payload.type === 'text') {
    mentions = groupMembersCache.filter(gm => plainText.includes('@' + gm.username)).map(gm => gm.user_id);
    if (plainText.includes('@全体成员') && (myGroupRole === 'owner' || myGroupRole === 'admin')) {
      mentions = groupMembersCache.map(gm => gm.user_id);
    }
  }
  const clientMsgId = newClientId();
  const full = { ...payload, quoteId: quoteSnap ? quoteSnap.id : undefined, clientMsgId, mentions };
  const localMsg = {
    id: 0, from_id: me.id, type: payload.type, content: payload.content,
    file_name: payload.fileName, file_size: payload.fileSize, extra: payload.extra || '',
    created_at: Date.now(), status: 'sending', burn: payload.burn,
    quote_snapshot: quoteSnap ? JSON.stringify({ id: quoteSnap.id, from_name: quoteSnap.username || quoteSnap.from_name || '', type: quoteSnap.type, content: quoteSnap.type === 'text' ? String(quoteSnap.content || '').slice(0, 60) : '' }) : null,
  };
  // 乐观渲染：先上屏（sending），不再等服务端回声
  const row = await renderMsg(localMsg);
  row.dataset.cid = clientMsgId;
  if (currentChat && currentChat.kind === kind && currentChat.id === targetId) $('msgList').appendChild(row);
  window.pinChatBottom1216(); /* v1.21.6 发新消息必滚到底 */
  decorateMsgList();
  const entry = { clientMsgId, uid: me.id, kind, targetId, payload: full, plainText, row, localMsg, timer: null };
  outbox.set(clientMsgId, entry);
  persistOutbox();
  emitOutbox(entry);
  if (quoteMsg === quoteSnap) { quoteMsg = null; $('quoteBar').classList.add('hidden'); }
}
$('btnSend').onclick = doSendText;
$('msgInput').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); doSendText(); }
});
let typingThrottle = 0;
$('msgInput').addEventListener('input', () => {
  const now = Date.now();
  if (now - typingThrottle < 2500 || !currentChat || !socket) return;
  typingThrottle = now;
  if (currentChat.kind === 'private') socket.emit('typing:private', { to: currentChat.id });
  else socket.emit('typing:group', { groupId: currentChat.id });
});
let burnMode = false;
$('btnBurn').onclick = () => {
  burnMode = !burnMode;
  $('btnBurn').classList.toggle('primary', burnMode);
  $('btnBurn').classList.toggle('ghost', !burnMode);
  toast(burnMode ? '阅后即焚已开：下一条消息对方看完 9 秒销毁 🔥' : '阅后即焚已关');
};
function doSendText() {
  const v = $('msgInput').value.trim();
  if (!v) return;
  sendPayload({ type: 'text', content: v, burn: burnMode ? 1 : undefined });
  if (burnMode) $('btnBurn').click();
  $('msgInput').value = '';
  if (currentChat) localStorage.removeItem('xc_draft_' + convKey(currentChat));
}
async function sendImageFile(f) {
  const c = await compressByTier(f);
  const d = await upload('image', c);
  sendPayload({ type: 'image', content: d.url });
}
$('fileImage').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { await sendImageFile(f); } catch (err) { toast(err.message); }
  e.target.value = '';
};
$('fileCamera').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const filter = localStorage.getItem('xc_cam_filter') || '';
    if (filter) {
      const bmp = await createImageBitmap(f);
      const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
      const ctx = cv.getContext('2d'); ctx.filter = filter; ctx.drawImage(bmp, 0, 0);
      const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.88));
      await sendImageFile(new File([blob], 'photo.jpg', { type: 'image/jpeg' }));
    } else await sendImageFile(f);
  } catch (err) { toast(err.message); }
  e.target.value = '';
};
async function sendVideoFile(f) {
  const limit = me && me.vip ? 100 : 30;
  if (f.size > limit * 1024 * 1024) throw new Error(`视频超过 ${limit}MB${me && me.vip ? '' : '（VIP 可传 100MB）'}`);
  const d = await upload('video', f);
  sendPayload({ type: 'video', content: d.url });
}
$('fileCamVideo').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { await sendVideoFile(f); } catch (err) { toast(err.message); }
  e.target.value = '';
};
$('fileVideo').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { await sendVideoFile(f); } catch (err) { toast(err.message); }
  e.target.value = '';
};
$('fileFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { const d = await upload('file', f); sendPayload({ type: 'file', content: d.url, fileName: d.name, fileSize: d.size }); }
  catch (err) { toast(err.message); }
  e.target.value = '';
};
const EMOJI_LIB = [
  ['😀','笑 开心'],['😁','笑 牙'],['😂','笑哭 笑'],['🤣','大笑 笑'],['😊','微笑 开心'],['🙂','微笑'],['😉','眨眼 调皮'],['😍','爱心眼 花痴 爱'],['😘','亲亲 飞吻 爱'],['😎','酷 墨镜'],['🤔','思考 疑问'],['🫡','敬礼 收到'],['🤫','嘘 安静'],['🤐','闭嘴'],['😴','困 睡觉'],['🥱','哈欠 困'],['😭','大哭 哭'],['😢','难过 哭'],['🥹','感动 哭'],['😡','生气 怒'],['😱','惊吓 怕'],['🥶','冷 冻'],['🥵','热'],['🤢','恶心'],['🤮','吐'],['😷','口罩 病'],['🤒','发烧 病'],['😈','坏笑 恶魔'],['👻','鬼 吓'],['💀','骷髅 死'],['👽','外星人'],['🤖','机器人'],['👍','赞 好'],['👎','差 踩'],['🙏','谢谢 拜托 合十'],['💪','加油 肌肉'],['👏','鼓掌 好'],['🙌','万岁 举手'],['👋','你好 再见 挥手'],['🤝','握手 合作'],['✌️','胜利 耶'],['🤞','好运'],['🫰','比心 爱'],['👌','好的 ok'],['🤙','电话 联系'],['👀','看 眼睛'],['🧠','脑子 聪明'],['❤️','爱心 爱 红心'],['🧡','橙心 爱'],['💛','黄心 爱'],['💚','绿心 爱'],['💙','蓝心 爱'],['💜','紫心 爱'],['🖤','黑心'],['🤍','白心'],['💔','心碎 难过'],['💗','粉心 爱'],['💯','满分 100'],['🔥','火 热门'],['✨','闪亮 星星'],['⭐','星星'],['🌟','星星 闪'],['🎉','庆祝 派对'],['🎊','庆祝'],['🎁','礼物'],['🎂','生日 蛋糕'],['🧧','红包 钱'],['💰','钱 发财'],['🍀','幸运 四叶草'],['🌸','花 樱花'],['🌹','玫瑰 花 爱'],['🌈','彩虹'],['☀️','太阳 晴天'],['🌙','月亮 晚安'],['⚡','闪电 快'],['❄️','雪 冷'],['☕','咖啡'],['🧋','奶茶'],['🍺','啤酒 酒'],['🍜','面条 吃'],['🍰','蛋糕 甜'],['🍉','西瓜 吃'],['🍓','草莓'],['🐱','猫'],['🐶','狗'],['🐼','熊猫'],['🐷','猪'],['🐸','青蛙'],['🐵','猴子'],['🦋','蝴蝶'],['⚽','足球 运动'],['🏀','篮球'],['🎮','游戏'],['🎵','音乐'],['🎧','耳机 音乐'],['📚','书 学习'],['💼','上班 工作'],['🚗','车 出行'],['✈️','飞机 旅行'],['🏠','家'],['💤','睡觉 困'],['💡','想法 灯'],['📌','置顶 钉'],['🔒','锁 秘密'],['⏰','时间 闹钟'],['📱','手机'],['💻','电脑 工作'],['🛏️','床 睡觉'],['🚬','烟'],['🆗','ok 好'],['🆘','救命 帮助'],['♻️','环保'],['🚫','禁止 不行']
];
const EMOJIS = EMOJI_LIB.map(x => x[0]);
$('btnEmoji').onclick = () => { const p = $('emojiPanel'); if (p.classList.contains('hidden')) { openStickerPanel(); } else p.classList.add('hidden'); };

/* (v1.11·H) 「+」面板与键盘互斥（微信/QQ 式切换，不跳不遮）：
   面板本体/开关归 features36 的 #attachPanel36（点空白收起也在那边），
   本段只做协调，且必须走 window.closeAttachPanel36() 同步其内部
   panel36Open 状态，直接摘 class 会让下一次点 + 变成空关。
   - 点 + 开面板（pointerdown 阶段，先于 click 开关）：先 blur 收键盘，
     面板随键盘退场在底部展开占位，不与键盘叠高把网格挤出屏幕；
     同时收表情面板（三者互斥）。开表情同理先收键盘。
   - 聚焦输入框（点输入框/程序 focus）：关 + 面板，键盘升起占位。
   - 开/关面板时若消息区原本贴底，动画后保持贴底，输入行上移不丢位置。 */
(function attachPanelH() {
  if (window.__xcAttachH) return;
  window.__xcAttachH = 1;
  const panelOpen = () => {
    const p = document.getElementById('attachPanel36');
    if (p) return !p.classList.contains('hidden36');
    const old = document.getElementById('attachPanel'); // bundle 未加载时的兜底面板
    return !!(old && !old.classList.contains('hidden'));
  };
  const blurInput = () => {
    const a = document.activeElement;
    if (a && /INPUT|TEXTAREA/.test(a.tagName)) a.blur();
  };
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest) return;
    if (e.target.closest('#btnAttachToggle') && !panelOpen()) {
      blurInput();
      const ep = document.getElementById('emojiPanel');
      if (ep) ep.classList.add('hidden');
    } else if (e.target.closest('#btnEmoji')) {
      const ep = document.getElementById('emojiPanel');
      if (ep && ep.classList.contains('hidden')) blurInput();
    }
  }, true);
  document.addEventListener('click', (e) => {
    if (!e.target.closest) return;
    const tg = e.target.closest('#btnAttachToggle');
    if (!tg) return;
    const inChat = typeof currentChat !== 'undefined' && !!currentChat;
    tg.setAttribute('aria-expanded', inChat && !panelOpen() ? 'true' : 'false');
    const m = document.getElementById('msgList');
    if (m && m.scrollHeight - m.scrollTop - m.clientHeight < 140) {
      const keep = () => { m.scrollTop = m.scrollHeight; };
      requestAnimationFrame(keep);
      setTimeout(keep, 300);
    }
  }, true);
  document.addEventListener('focusin', (e) => {
    if (e.target && e.target.id === 'msgInput' && panelOpen()
      && typeof window.closeAttachPanel36 === 'function') {
      window.closeAttachPanel36();
      const tg = document.getElementById('btnAttachToggle');
      if (tg) tg.setAttribute('aria-expanded', 'false');
    }
  });
})();

/* 聊天记录搜索 */
$('btnSearchHistory').onclick = async () => {
  if (!currentChat) return;
  openModal(`<h3>搜索聊天记录</h3>
    <div class="row" style="display:flex; gap:8px;"><input id="histKw" placeholder="关键词" style="flex:1"><button class="primary" id="histGo">搜索</button></div>
    <div id="histResults" class="search-result" style="margin-top:12px;"></div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  $('histGo').onclick = async () => {
    const kw = $('histKw').value.trim(); if (!kw) return;
    const url = currentChat.kind === 'private'
      ? '/api/messages/search/private/' + currentChat.id + '?keyword=' + encodeURIComponent(kw)
      : '/api/messages/search/group/' + currentChat.id + '?keyword=' + encodeURIComponent(kw);
    const list = await api(url);
  if (gen !== __discGen) return;
    $('histResults').innerHTML = list.length ? list.map(m => `<div class="board-item"><div>${esc(m.content)}</div><div class="b-meta">${fmtTime(m.created_at)}</div></div>`).join('') : '没有找到';
  };
};
$('btnChatInfo').onclick = () => {
  if (!currentChat) return;
  if (currentChat.kind === 'private') showProfile(currentChat.id);
  else showGroupInfo(currentChat.id);
};

/* ================= 端到端加密（WebCrypto：ECDH + AES-GCM） =================
   私钥只存本机浏览器，服务器只存公钥与密文，任何人（包括服务器管理员）都解不开。 */
const E2EE_PREFIX = 'E2EE1:';
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
let myKeyPair = null;
const sharedKeyCache = {};
async function ensureKeyPair() {
  if (!window.crypto || !crypto.subtle) return; // 非安全上下文（http 且非 localhost）不可用
  const privKey = 'xc_e2ee_priv_' + me.id, pubKey = 'xc_e2ee_pub_' + me.id;
  try {
    const savedPriv = localStorage.getItem(privKey), savedPub = localStorage.getItem(pubKey);
    if (savedPriv && savedPub) {
      const priv = await crypto.subtle.importKey('jwk', JSON.parse(savedPriv), { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
      const pub = await crypto.subtle.importKey('jwk', JSON.parse(savedPub), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
      myKeyPair = { privateKey: priv, publicKey: pub };
      return;
    }
    const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
    myKeyPair = kp;
    const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const privJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    localStorage.setItem(pubKey, JSON.stringify(pubJwk));
    localStorage.setItem(privKey, JSON.stringify(privJwk));
    await api('/api/auth/public-key', { method: 'PUT', body: { publicKey: JSON.stringify(pubJwk) } });
  } catch (e) { /* 加密不可用时静默降级为普通消息 */ }
}
async function sharedKeyWith(peerId) {
  if (sharedKeyCache[peerId]) return sharedKeyCache[peerId];
  if (!myKeyPair) return null;
  const card = await getUserCard(peerId).catch(() => null);
  if (!card || !card.public_key) return null;
  const peerPub = await crypto.subtle.importKey('jwk', JSON.parse(card.public_key), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
  const key = await crypto.subtle.deriveKey(
    { name: 'ECDH', public: peerPub }, myKeyPair.privateKey,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  sharedKeyCache[peerId] = key;
  return key;
}
async function e2eeEncrypt(peerId, plaintext) {
  const key = await sharedKeyWith(peerId);
  if (!key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  const merged = new Uint8Array(12 + ct.byteLength);
  merged.set(iv); merged.set(new Uint8Array(ct), 12);
  return E2EE_PREFIX + b64(merged.buffer);
}
async function e2eeDecrypt(peerId, payload) {
  try {
    const key = await sharedKeyWith(peerId);
    if (!key) return '[加密消息]';
    const raw = unb64(payload.slice(E2EE_PREFIX.length));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, key, raw.slice(12));
    return new TextDecoder().decode(pt);
  } catch (e) {
    return '[加密消息]';
  }
}
/* 174 群聊E2EE：随机群消息密钥AES-GCM加密内容，密钥逐成员ECDH包裹 */
async function e2eeGroupEncrypt(groupId, plaintext) {
  if (!myKeyPair) await ensureKeyPair(); if (!myKeyPair) return null;
  const members = (groupMembersCache||[]).map(g=>g.user_id).filter(Boolean);
  if (!members.length) return null;
  const mk = await crypto.subtle.generateKey({name:'AES-GCM',length:256}, true, ['encrypt','decrypt']);
  const rawMk = await crypto.subtle.exportKey('raw', mk);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({name:'AES-GCM',iv}, mk, new TextEncoder().encode(plaintext));
  const w = {};
  for (const uid of [...new Set([me.id, ...members])]) {
    const sk = uid===me.id ? null : await sharedKeyWith(uid).catch(()=>null);
    if (uid===me.id) { /* 自己用本地保存的原始密钥包裹：以自身公钥ECDH */
      const selfKey = await crypto.subtle.deriveKey({name:'ECDH',public:myKeyPair.publicKey}, myKeyPair.privateKey, {name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
      const iv2=crypto.getRandomValues(new Uint8Array(12));
      const wrapped=await crypto.subtle.encrypt({name:'AES-GCM',iv:iv2}, selfKey, rawMk);
      const m=new Uint8Array(12+wrapped.byteLength);m.set(iv2);m.set(new Uint8Array(wrapped),12);w[uid]=b64(m.buffer);
    } else if (sk) {
      const iv2=crypto.getRandomValues(new Uint8Array(12));
      const wrapped=await crypto.subtle.encrypt({name:'AES-GCM',iv:iv2}, sk, rawMk);
      const m=new Uint8Array(12+wrapped.byteLength);m.set(iv2);m.set(new Uint8Array(wrapped),12);w[uid]=b64(m.buffer);
    }
  }
  if (!w[me.id]) return null;
  const merged=new Uint8Array(12+ct.byteLength);merged.set(iv);merged.set(new Uint8Array(ct),12);
  return 'E2EEG1:' + b64(new TextEncoder().encode(JSON.stringify({w,c:b64(merged.buffer)})).buffer);
}
async function e2eeGroupDecrypt(senderId, payload) {
  try {
    const obj=JSON.parse(new TextDecoder().decode(unb64(payload.slice(7))));
    const wrapped=obj.w && obj.w[me.id]; if(!wrapped) return '[加密消息]';
    let sk;
    if (senderId===me.id) sk=await crypto.subtle.deriveKey({name:'ECDH',public:myKeyPair.publicKey},myKeyPair.privateKey,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    else sk=await sharedKeyWith(senderId);
    if(!sk) return '[加密消息]';
    const wr=unb64(wrapped);
    const rawMk=await crypto.subtle.decrypt({name:'AES-GCM',iv:wr.slice(0,12)},sk,wr.slice(12));
    const mk=await crypto.subtle.importKey('raw',rawMk,{name:'AES-GCM'},false,['decrypt']);
    const raw=unb64(obj.c);
    const pt=await crypto.subtle.decrypt({name:'AES-GCM',iv:raw.slice(0,12)},mk,raw.slice(12));
    return new TextDecoder().decode(pt);
  } catch { return '[加密消息]'; }
}
function e2eeEnabledFor(chat) {
  return chat && (chat.kind==='private'||chat.kind==='group') && localStorage.getItem('xc_e2ee_on_' + chat.kind + chat.id) !== '0' && localStorage.getItem('xc_e2ee_on_' + chat.id) !== '0'; /*174私聊+群聊默认逐条加密*/
}
function refreshE2EEBtn() {
  const btn = $('btnE2EE');
  if (!currentChat) { btn.style.display = 'none'; return; }
  btn.style.display = '';
  const on = e2eeEnabledFor(currentChat);
  btn.innerHTML = ic20(on ? 'lock' : 'unlock', 13) + (on ? ' 加密中' : ' 加密');
  btn.classList.toggle('primary', on);
  btn.classList.toggle('ghost', !on);
}
$('btnE2EE').onclick = async () => {
  if (!currentChat) return;
  const key = 'xc_e2ee_on_' + currentChat.kind + currentChat.id;
  if (localStorage.getItem(key) !== '0') {
    localStorage.setItem(key,'0');
    toast('已关闭端到端加密');
  } else {
    if (!myKeyPair) { await ensureKeyPair(); if (!myKeyPair) return toast('当前环境不支持加密（需 HTTPS 或 localhost 打开）'); }
    const k = await sharedKeyWith(currentChat.id);
    if (!k) return toast('对方还没启用过加密（对方登录一次即可），暂时无法开启');
    localStorage.setItem(key, '1');
    toast('已开启端到端加密 🔒 服务器只保存密文');
  }
  refreshE2EEBtn();
};

/* ================= Socket ================= */
let groupMembersCache = [], myGroupRole = 'member';
let typingTimer = null;
async function connectSocket() { /*174 先换ticket再握手*/
  let __ticket='';try{const tk0=localStorage.getItem('xc_token')||token||'';const r=await fetch('/api/auth/ws-ticket',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+tk0}});if(r.ok)__ticket=(await r.json()).ticket||'';}catch{}
  // (23) 断线根因修复：auth 改回调——每次（重）连都取最新 token（改密轮换/重新登录后旧 token 不再反复撞鉴权）；
  // 显式重连策略：无限重试、退避封顶 8s、连接超时 15s，移动网络切换（WiFi↔4G）后能自愈，不再永久挂「连接已断开」。
  socket = io({
    query: { ticket: __ticket },
    // (R1) 握手优先用一次性 ticket（60 秒单次）：先向 /api/auth/ws-ticket 换票，失败才回退 token（兼容旧服务端）
    auth: cb => {
      const tk = localStorage.getItem('xc_token') || token || '';
      fetch('/api/auth/ws-ticket', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk } })
        .then(r => r.ok ? r.json() : Promise.reject(new Error('no ticket')))
        .then(d => cb({ ticket: d.ticket }))
        .catch(() => cb({ token: tk }));
    },
    reconnection: true, reconnectionAttempts: Infinity,
    reconnectionDelay: 800, reconnectionDelayMax: 8000,
    timeout: 15000, transports: ['websocket', 'polling'],
  });
  window.socket = socket; // v1.17.1 供加速引擎 WS 测速/预热复用已建连接
  /* 来电冷启动缓冲：通话 handler 在懒加载 bundle（features13 hookCallSocket）里，
     冷启动 socket 先连上、bundle 未就绪时到达的 call:invite 旧版直接丢失（不响铃）。
     app.js 早期先挂监听排队并催 bundle 紧急加载，就绪后用 emitEvent 本地重放给
     全部已注册 handler（来电卡/灵动岛/原生唤醒）；45 秒过期或对方取消则丢弃。 */
  const callInviteQueue = [];
  window.__xcCallInviteQueue = callInviteQueue;
  let callReplayTimer = null;
  const replayQueuedCalls = () => {
    for (let i = callInviteQueue.length - 1; i >= 0; i--) {
      if (Date.now() - callInviteQueue[i].at > 45000) callInviteQueue.splice(i, 1);
    }
    if (!callInviteQueue.length || !socket.__xcCallHooked) return;
    const items = callInviteQueue.splice(0);
    socket.__xcReplayingCall = true;
    try {
      items.forEach(q => {
        if (typeof socket.emitEvent === 'function') socket.emitEvent(['call:invite', q.d]);
        else if (typeof socket.listeners === 'function') socket.listeners('call:invite').forEach(fn => { try { fn(q.d); } catch {} });
      });
    } finally { socket.__xcReplayingCall = false; }
  };
  const armCallReplay = () => {
    if (callReplayTimer) return;
    const t0 = Date.now();
    callReplayTimer = setInterval(() => {
      replayQueuedCalls();
      if (!callInviteQueue.length || Date.now() - t0 > 60000) { clearInterval(callReplayTimer); callReplayTimer = null; }
    }, 400);
  };
  socket.on('call:invite', d => {
    if (socket.__xcReplayingCall || socket.__xcCallHooked) return; /* handler 已就绪时它自己已收到，不重复排队 */
    if (!d || !d.from) return;
    if (callInviteQueue.some(q => q.d.from === d.from)) return;
    callInviteQueue.push({ d, at: Date.now() });
    try { toast('📞 ' + (d.name || '好友') + ' 来电，正在接通…'); } catch {}
    if (typeof window.__xcMarkFeatures === 'function') window.__xcMarkFeatures(true).then(replayQueuedCalls).catch(() => {});
    armCallReplay();
  });
  const dropQueuedCall = d => {
    if (!d || !d.from) return;
    for (let i = callInviteQueue.length - 1; i >= 0; i--) if (callInviteQueue[i].d.from === d.from) callInviteQueue.splice(i, 1);
  };
  socket.on('call:cancel', dropQueuedCall);
  socket.on('call:hangup', dropQueuedCall);
  socket.on('broadcast', d => { toast('📢 站长广播：' + (d && d.text || '')); });
  // 连接状态：聊天页顶部明确提示；断线中的发送进本地队列，重连后按序自动重发
  socket.on('connect', () => { setConnBar(true); flushOutbox(); try { syncCurrentChat(); } catch {} });
  /* (R1) seq 增量同步：记录每个会话已见最大 seq，重连后按 afterSeq 补拉漏掉的消息 */
  window.__xcSeq = window.__xcSeq || {};
  function noteSeq(kind, id, seq) { if (seq) { const k = kind + ':' + id; if ((window.__xcSeq[k] || 0) < seq) window.__xcSeq[k] = seq; } }
  window.noteMsgSeq = noteSeq;
  async function syncCurrentChat() {
    if (!currentChat) return;
    const kind = currentChat.kind, id = currentChat.id;
    const after = window.__xcSeq[kind + ':' + id] || 0;
    if (!after) return; // 首次打开会话走历史分页，不走增量
    const path = kind === 'private' ? `/api/messages/sync/private/${id}?afterSeq=${after}` : `/api/messages/sync/group/${id}?afterSeq=${after}`;
    const d = await api(path).catch(() => null);
    if (!d) return;
    noteSeq(kind, id, d.lastSeq);
    if (Array.isArray(d.messages) && d.messages.length) {
      if (typeof loadConversations === 'function') loadConversations();
      toast('已同步 ' + d.messages.length + ' 条离线期间的消息');
      if (typeof openChat === 'function' && currentChat) openChat(kind, id, currentChat.name, currentChat.avatar);
    }
  }
  window.syncCurrentChat = syncCurrentChat;
  socket.on('disconnect', () => {
    setConnBar(false);
    outbox.forEach(e => { if (e.localMsg.status === 'sending') setRowStatus(e.row, e.localMsg, 'queued'); });
  });
  socket.on('connect_error', async () => { setConnBar(false); /*174 ticket过期换新票重连*/
    try{const tk=localStorage.getItem('xc_token')||token||'';const r=await fetch('/api/auth/ws-ticket',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+tk}});
    if(r.ok){const d=await r.json();socket.io.opts.query={ticket:d.ticket};setTimeout(()=>{try{socket.connect();}catch{}},800);}}catch{} });
  socket.on('private:new', async m => {
    if (window.noteMsgSeq) window.noteMsgSeq('private', m.from_id, m.seq);
    socket.emit('msg:delivered', { id: m.id }); // 状态机：本机已收到 → delivered 回执给发送方
    if (currentChat && currentChat.kind === 'private' && currentChat.id === m.from_id) {
      const _row = await renderMsg(m);
      if (!(currentChat && currentChat.kind === 'private' && currentChat.id === m.from_id)) { loadConversations(); return; } /* fix1297 await后复核会话防串话 */
      $('msgList').appendChild(_row);
      followBottom32();
      decorateMsgList();
      await api('/api/messages/private/' + m.from_id + '?page=1').catch(() => {}); // 触发已读
    } else {
      loadConversations();
      if (!mutedConvs.has('private:' + m.from_id)) { toast('收到新消息 💬'); notifyNew('小聊', '你有一条新私聊消息'); }
    }
  });
  socket.on('private:echo', async m => {
    if (currentChat && currentChat.kind === 'private' && currentChat.id === m.to_id) {
      if (!adoptEcho(m, 'private')) {
        const _row = await renderMsg(m);
        if (!(currentChat && currentChat.kind === 'private' && currentChat.id === m.to_id)) { loadConversations(); return; }
        $('msgList').appendChild(_row);
        followBottom32();
        decorateMsgList();
      }
    }
    loadConversations();
  });
  socket.on('group:new', async m => {
    if (window.noteMsgSeq) window.noteMsgSeq('group', m.group_id, m.seq);
    if (currentChat && currentChat.kind === 'group' && currentChat.id === m.group_id) {
      if (!(m.from_id === me.id && adoptEcho(m, 'group'))) {
        const _row = await renderMsg(m);
        if (!(currentChat && currentChat.kind === 'group' && currentChat.id === m.group_id)) { loadConversations(); return; }
        $('msgList').appendChild(_row);
        followBottom32();
        decorateMsgList();
      }
      api('/api/messages/group/' + m.group_id + '?page=1').catch(() => {});
    } else {
      loadConversations();
      notifyNew('小聊', '群里有新消息');
    }
  });
  // (23) 删除实时同步：任一端删除/清空，服务端广播到双方全部在线设备，本地立即移除，不再各删各的
  socket.on('message:deleted', d => {
    if (!d || !currentChat || currentChat.kind !== 'private') return;
    const row = $('msgList') && $('msgList').querySelector(`[data-mid="${d.id}"]`);
    if (row) { row.remove(); decorateMsgList(); }
    loadConversations();
  });
  socket.on('conversation:cleared', d => {
    if (!d) return;
    if (currentChat && currentChat.kind === 'private' && currentChat.id === d.peer) {
      $('msgList').innerHTML = ''; decorateMsgList();
    }
    loadConversations();
  });
  // 状态机实时推进：对方已送达/已读 → 更新自己气泡下的小字
  socket.on('msg:status', d => {
    if (!d) return;
    if (d.readUpTo && currentChat && currentChat.kind === 'private' && currentChat.id === d.peer) {
      window._peerLastReadId = Math.max(window._peerLastReadId || 0, d.readUpTo);
      document.querySelectorAll('#msgList .msg-row.me').forEach(row => {
        const mid = Number(row.dataset.mid || 0);
        if (mid > 0 && mid <= d.readUpTo && row._msg) setRowStatus(row, row._msg, 'read');
        else if (row._msg) setRowStatus(row, row._msg, row._msg.status);
      });
    }
    if (d.id) {
      const row = document.querySelector(`#msgList [data-mid="${d.id}"]`);
      if (row && row._msg) setRowStatus(row, row._msg, d.status);
    }
  });
  // Tapback 实时同步
  socket.on('msg:reaction', d => {
    if (!d || !currentChat || d.kind !== currentChat.kind) return;
    if (d.kind === 'group' && d.groupId !== currentChat.id) return;
    const row = document.querySelector(`#msgList [data-mid="${d.id}"]`);
    if (row) updateReactionChips(row, d.reactions);
  });
  // (R9) 置顶实时同步：群主/管理员置顶或取消后，正在看该群的成员立即刷新置顶条
  socket.on('group:pin', d => { if (currentChat && currentChat.kind === 'group' && currentChat.id === d.groupId) loadPins(); });
  socket.on('group:unpin', d => { if (currentChat && currentChat.kind === 'group' && currentChat.id === d.groupId) loadPins(); });
  socket.on('message:recalled', ({ kind, id }) => {
    loadConversations();
    if (currentChat && currentChat.kind === kind) {
      const note = document.createElement('div');
      note.className = 'system-line';
      note.textContent = '一条消息被撤回（刷新或重进会话可见状态）';
      $('msgList').appendChild(note);
    }
  });
  socket.on('typing:private', ({ from }) => {
    if (currentChat && currentChat.kind === 'private' && currentChat.id === from) showTyping();
  });
  socket.on('typing:group', ({ groupId, from }) => {
    if (currentChat && currentChat.kind === 'group' && currentChat.id === groupId && from !== me.id) showTyping();
  });
  socket.on('presence:update', () => {
    /* 在线状态高频事件合并：2.5 秒窗口内只刷一次好友列表，不逐事件打接口 */
    if (window.__xcPresenceTimer) return;
    window.__xcPresenceTimer = setTimeout(() => { window.__xcPresenceTimer = null; loadFriends().catch(() => {}); }, 2500);
  });
  /* (13) 好友申请实时红点：服务端在申请创建/被处理时推送待处理数，即时对齐所有角标 */
  /* (R2) 好友申请结果回执：我发的申请被通过/拒绝（或免验证直加）时实时提示并刷新列表 */
  socket.on('friend:handled', d => {
    if (!d) return;
    if (d.action === 'accepted') { toast(d.direct ? '已直接添加对方为好友 🎉' : '对方已通过你的好友申请 🎉'); if (typeof loadFriends === 'function') loadFriends().catch(() => {}); if (typeof loadConversations === 'function') loadConversations(); }
    else if (d.action === 'rejected') toast('对方拒绝了你的好友申请');
  });
  socket.on('friend:request', d => {
    if (!d) return;
    const prev = window._reqCount || 0;
    setReqCount(d.count);
    if (d.count > prev) { toast('有人向你发来好友申请 👤'); loadRequests().catch(() => {}); }
    if (currentNav === 'newfriends') renderNewFriendsPage();
  });
  /* (v1.10) 回前台不刷新不重载：页面/滚动/输入状态原样保留，只在离开较久时
     静默对齐一次好友申请角标（不重绘列表）。消息增量由 socket 重连同步。 */
  let _xcHiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { _xcHiddenAt = Date.now(); return; }
    if (document.visibilityState === 'visible' && token && _xcHiddenAt && Date.now() - _xcHiddenAt > 60000) {
      api('/api/friends/requests/count').then(r => { if (r && typeof r.count === 'number') setReqCount(r.count); }).catch(() => {});
    }
  });
}
function showTyping() {
  $('chatSub').textContent = '对方正在输入…';
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => { $('chatSub').textContent = ''; }, 2600);
}

/* ================= 好友列表渲染 ================= */
function renderFriendsList(el) {
  /* 分组模式同样分块渲染（首屏 80 行），头像懒加载；分组归属一次建 Map，
     不再每组全表 filter。 */
  const byGroup = new Map();
  for (const f of friendsData.friends) {
    if (!byGroup.has(f.group_id)) byGroup.set(f.group_id, []);
    byGroup.get(f.group_id).push(f);
  }
  const row = f => `
      <div class="list-item" onclick="showProfile(${f.friend_id})">
        <img class="avatar" loading="lazy" decoding="async" src="${avatarUrl(f.avatar, f.username)}">
        <div class="grow"><div class="name">${f.starred ? ic20('starFill', 11) + ' ' : ''}${esc(f.remark || f.username)}${roleBadge(f.role)}${f.remark ? ' <span class="preview">(' + esc(f.username) + ')</span>' : ''}</div><div class="preview">${esc(f.signature || '')}</div></div>
        <span class="dot ${f.online ? 'on' : ''}"></span>
        <button class="ghost small" onclick="event.stopPropagation(); openChat('private', ${f.friend_id})">发消息</button>
      </div>`;
  const segments = [];
  const groupedIds = new Set();
  for (const g of friendsData.groups) {
    groupedIds.add(g.id);
    const fs = byGroup.get(g.id) || [];
    xcPushRowSegments(segments, `<div class="group-head cq-gh"><span class="cq-gh-name">${esc(g.name)}</span><span class="cq-gh-count">${fs.length}</span>
      <span class="cq-gh-ops"><button type="button" class="cq-op" onclick="renameFriendGroup(${g.id})">改名</button><button type="button" class="cq-op" onclick="deleteFriendGroup(${g.id})">删组</button></span><span class="cq-gh-arrow">›</span></div>`, fs.map(row));
  }
  const noGroup = friendsData.friends.filter(f => !groupedIds.has(f.group_id));
  if (noGroup.length) {
    xcPushRowSegments(segments, `<div class="group-head cq-gh"><span class="cq-gh-name">未分组</span><span class="cq-gh-count">${noGroup.length}</span><span class="cq-gh-arrow">›</span></div>`, noGroup.map(f => `
      <div class="list-item" onclick="showProfile(${f.friend_id})">
        <img class="avatar" loading="lazy" decoding="async" src="${avatarUrl(f.avatar, f.username)}">
        <div class="grow"><div class="name">${esc(f.username)}${roleBadge(f.role)}</div></div>
        <span class="dot ${f.online ? 'on' : ''}"></span>
      </div>`));
  }
  segments.push({ rows: 0, html: `<div class="cq-newgroup" onclick="newFriendGroup()">＋ 新建分组</div>` });
  xcPushRowSegments(segments, `<div class="group-head cq-gh"><span class="cq-gh-name">我的群聊</span><span class="cq-gh-count">${myGroups.length}</span><span class="cq-gh-arrow">›</span></div>`, myGroups.length ? myGroups.map(g => `
    <div class="list-item" onclick="openChat('group', ${g.id})">
      <img class="avatar" loading="lazy" decoding="async" src="${avatarUrl(g.avatar, g.name)}">
      <div class="grow"><div class="name">${esc(g.name)}</div><div class="preview">${g.member_count} 人 · 我是${g.my_role === 'owner' ? '群主' : g.my_role === 'admin' ? '管理员' : '成员'}</div></div>
    </div>`) : ['<div class="empty-tip">暂无群聊，点右上角建群或让好友拉你进群</div>']);
  xcRenderFriendSegments(el, segments);
}
async function newFriendGroup() {
  const name = await uiPrompt('分组名'); if (!name) return;
  await api('/api/friends/groups', { method: 'POST', body: { name } });
  loadFriends();
}
async function renameFriendGroup(id) {
  const name = await uiPrompt('新分组名'); if (!name) return;
  await api('/api/friends/groups/' + id, { method: 'PUT', body: { name } });
  loadFriends();
}
async function deleteFriendGroup(id) {
  if (!await uiConfirm('删除该分组？组内好友会移到其他分组。')) return;
  await api('/api/friends/groups/' + id, { method: 'DELETE' });
  loadFriends();
}

/* ================= 搜索 / 申请 / 建群 ================= */
$('globalSearch').addEventListener('keydown', async e => {
  if (e.key !== 'Enter') return;
  const kw = e.target.value.trim(); if (!kw) return;
  const [users, groups] = await Promise.all([
    api('/api/friends/search?keyword=' + encodeURIComponent(kw)),
    api('/api/groups/search?keyword=' + encodeURIComponent(kw)),
  ]);
  openModal(`<h3>搜索结果</h3>
    <div class="group-head">用户</div>
    <div class="search-result">${users.map(u => `
      <div class="list-item"><img class="avatar" src="${avatarUrl(u.avatar, u.username)}">
        <div class="grow"><div class="name">${esc(u.username)}</div><div class="preview">${u.custom_id ? '小聊号 ' + esc(u.custom_id) + ' · ' : ''}数字ID ${u.id} · ${esc(u.signature || '')}</div></div>
        <button class="ghost small" onclick="showProfile(${u.id})">资料</button>
        <button class="primary small" data-af-add="${u.id}" onclick="addFriend(${u.id})">加好友</button></div>`).join('') || '<div class="preview">无</div>'}</div>
    <div class="group-head">群聊</div>
    <div class="search-result">${groups.map(g => `
      <div class="list-item"><img class="avatar" src="${avatarUrl(g.avatar, g.name)}">
        <div class="grow"><div class="name">${esc(g.name)}</div><div class="preview">群号 ${g.id} · ${g.member_count} 人 · ${g.join_mode === 'open' ? '直接加入' : '需审批'}</div></div>
        <button class="primary small" onclick="joinGroup(${g.id})">加入</button></div>`).join('') || '<div class="preview">无</div>'}</div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
});
async function joinGroup(gid) {
  try { const d = await api('/api/groups/' + gid + '/join', { method: 'POST', body: {} }); toast(d.joined ? '已加入群聊' : '申请已提交'); closeModal(); loadGroups(); }
  catch (e) { toast(uiErrText38(e)); }
}
/* (13) 好友申请角标统一组件：侧栏徽标 / 通讯录标签 / 「新的朋友」行徽标 共用一个计数源 */
function setReqCount(n) {
  n = Math.max(0, Number(n) || 0);
  window._reqCount = n;
  const label = n > 99 ? '99+' : String(n);
  ['navReqBadge', 'reqBadge2', 'wxReqBadge', 'wxNewFriendBadge'].forEach(id => {
    const b = $(id);
    if (b) { b.textContent = label; b.classList.toggle('hidden', !n); }
  });
  document.querySelectorAll('.wx-nf-badge').forEach(b => { b.textContent = label; b.classList.toggle('hidden', !n); });
}
async function loadRequests() {
  const list = await api('/api/friends/requests');
  setReqCount(list.filter(r => r.status === 'pending').length);
  return list;
}
/* 「新的朋友」入口统一走整页（通讯录行 / ＋菜单 / 添加朋友页都汇到这里） */
$('btnRequests').onclick = () => switchNav('newfriends');
async function handleRequest(id, action) {
  await api('/api/friends/requests/' + id + '/handle', { method: 'POST', body: { action } });
  toast(action === 'accept' ? '已成为好友 🎉' : '已拒绝');
  loadRequests().catch(() => {});
  if (currentNav === 'newfriends') renderNewFriendsPage();
  loadFriends(); loadConversations();
}
$('btnNewGroup').onclick = () => {
  const checks = friendsData.friends.map(f => `<label class="check-row"><input type="checkbox" class="grp-member" value="${f.friend_id}"> ${esc(f.username)}</label>`).join('');
  openModal(`<h3>创建群聊</h3>
    <input id="grpName" placeholder="群名" style="width:100%">
    <div style="margin:12px 0 6px; font-size:13px; color:var(--muted)">选择要拉入群的好友：</div>
    <div class="search-result">${checks || '暂无好友'}</div>
    <label class="check-row"><input type="checkbox" id="grpOpen" class="ios-sw"> 允许直接入群（不需审批）</label>
    <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="grpCreate">创建</button></div>`);
  $('grpCreate').onclick = async () => {
    const memberIds = [...document.querySelectorAll('.grp-member:checked')].map(c => Number(c.value));
    const d = await api('/api/groups', { method: 'POST', body: { name: $('grpName').value.trim(), memberIds, joinMode: $('grpOpen').checked ? 'open' : 'approve' } });
    closeModal(); toast('群创建成功');
    await loadGroups();
    if (socket) socket.emit('group:join-room', { groupId: d.group.id });
    openChat('group', d.group.id);
  };
};

/* ================= 资料卡（右栏） ================= */
async function showProfile(uid) {
  const u = await api('/api/auth/users/' + uid).catch(() => null) || { id: uid, username: '(已注销)', deleted: true };
  if (u && !u.deleted) userCache[uid] = u;
  const isSelf = uid === me.id;
  const card = $('profileCard');
  /* (v1.16.4·C) 已注销资料卡：只留看历史/删会话/删好友，不再 404 白屏或误导加好友 */
  if (u.deleted || u.peer_deleted) {
    card.classList.remove('hidden');
    const isFriend = (friendsData.friends || []).some(f => f.friend_id === uid) || u.isFriend;
    card.innerHTML = `
    <div class="p-head">
      <img class="avatar" src="${avatarUrl('', '(已注销)')}">
      <div class="p-name">(已注销)</div>
      <div class="p-line">该账号已注销，历史聊天记录仍可查看。</div>
    </div>
    <div class="p-btns">
      <button class="primary" onclick="openChat('private', ${uid})">查看历史消息</button>
      <button class="ghost" onclick="deleteConversation('private', ${uid})">删除会话</button>
      ${isFriend ? `<button class="ghost" onclick="deleteFriendFromConv(${uid})">删除好友</button>` : ''}
    </div>`;
    return;
  }
  card.classList.remove('hidden');
  card.innerHTML = `
    ${u.cover ? `<img src="${esc(u.cover)}" style="width:100%; height:120px; object-fit:cover; border-radius:16px; margin-bottom:10px;">` : ''}
    <div class="p-head">
      <img class="avatar" src="${avatarUrl(u.avatar, u.username)}">
      <div class="p-name"><span${nameStyleAttr(u)}>${esc(u.username)}</span> ${u.svip ? '<span class="svip-badge">SVIP</span>' : u.vip ? '<span class="vip-badge">VIP</span>' : ''} <span class="level-badge">${ic20('starFill', 10)}Lv.${u.level || 1}</span>${roleBadge(u.role)}</div>
      <div class="p-line">账号：${esc(u.account)}${u.custom_id ? ' · 小聊号：<b>' + esc(u.custom_id) + '</b>' : ''} · 数字ID：${u.id}</div>
      <div class="p-line"><span class="pres-dot ${u.online ? 'online' : 'offline'}"></span>${u.online ? '在线' : '离线'}${u.presence_text ? ' · ' + esc(u.presence_text) : ''} · <a href="#" onclick="showFollowLists(${u.id}); return false;">关注 ${u.followingCount || 0} · 粉丝 ${u.followerCount || 0}</a></div>
      <div class="p-line">${badgesHtml(u)}${u.badges && u.badges.length ? ' ' + u.badges.map(b => esc(b.label)).join(' · ') + ' · ' : ''}${u.growth ? '等级：' + growthIconsHtml(u.growth) + '（' + (u.growth.months || 0) + '个月）' : ''}${u.eq_badge ? ' · ' + esc(u.eq_badge) : ''}</div>
      ${u.eq_title ? `<div class="p-line">${ic20('tag', 12)} ${esc(u.eq_title)}</div>` : ''}
      ${u.eq_car ? `<div class="p-line">座驾：${esc(u.eq_car)}</div>` : ''}
      ${u.eq_entrance ? `<div class="p-line">特效：${esc(u.eq_entrance)}</div>` : ''}
      <div class="p-line">${esc(u.signature || '这个人很懒，什么都没写')}</div>
      <div class="p-line">性别：${esc(u.gender || '未设置')}${u.age ? ' · 年龄：' + u.age + ' 岁' : ''} · 生日：${esc(u.birthday || '-')} · 所在地：${esc(u.location || '-')}</div>
      ${u.interests ? `<div class="p-line">兴趣：${esc(u.interests).split(/[,，、]/).filter(Boolean).map(t => '<span class="interest-tag">' + esc(t.trim()) + '</span>').join(' ')}</div>` : ''}
    </div>
    <div class="p-btns">
      ${isSelf ? '' : `
        <button class="ghost" onclick="toggleFollow(${u.id}, this); setTimeout(() => showProfile(${u.id}), 400)">${u.isFollowing ? '已关注' : '＋ 关注作者'}</button>
        ${u.isFriend ? `<button class="primary" onclick="openChat('private', ${u.id})">发消息</button>
        <button class="ghost" onclick="editRemark(${u.id})">${ic20('pencil', 13)} 好友备注${friendRemark(u.id) ? '：' + esc(friendRemark(u.id)) : ''}</button>
        <button class="ghost" onclick="toggleStar(${u.id}, ${friendStarred(u.id) ? 1 : 0})">${friendStarred(u.id) ? ic20('starFill', 13) + ' 已星标（点取消）' : ic20('star', 13) + ' 星标好友'}</button>
        <button class="ghost" onclick="moveFriend(${u.id})">移动到分组</button>
        <button class="ghost" onclick="deleteFriend(${u.id})">删除好友</button>` : `<button class="primary" data-af-add="${u.id}" onclick="addFriend(${u.id})">加为好友</button>`}
        <button class="ghost" onclick="reportUser(${u.id})">${ic20('flag', 13)} 举报此人</button>
        <button class="ghost" onclick="blockUser(${u.id})">${u.isBlocked ? '已拉黑（去设置里解除）' : '拉黑此人'}</button>`}
      ${isSelf ? '<button class="ghost" onclick="openMyQr37()">' + ic20('qr', 13) + ' 二维码名片</button>' : ''}
      <button class="ghost" data-xcarg1="${esc(u.username)}" onclick="showUserMoments(${u.id}, this.dataset.xcarg1)">${ic20('globe', 13)} TA 的动态</button>
      <button class="ghost" data-xcarg1="${esc(u.username)}" onclick="showUserAlbums(${u.id}, this.dataset.xcarg1)">${ic20('image', 13)} TA 的相册</button>
    </div>
    <div class="hk-board">
    <h3 class="sec-title hk-board-title">留言板</h3>
    ${isSelf ? '' : `<div class="comment-input-row hk-board-input"><input id="boardInput" maxlength="500" placeholder="给 TA 留言…"><button class="primary small" onclick="postBoard(${u.id})">留言</button></div><div class="hk-board-count"><span id="boardCount">0 / 500</span></div>`}
    <div id="boardList">加载中…</div>
    </div>`;
  loadBoard(uid);
}
async function loadBoard(uid) {
  const bi = $('boardInput');
  if (bi && !bi.dataset.hkCount) {
    bi.dataset.hkCount = '1';
    bi.addEventListener('input', () => { const c = $('boardCount'); if (c) c.textContent = bi.value.length + ' / 500'; });
  }
  const list = await api('/api/board/' + uid);
  $('boardList').innerHTML = list.length ? list.map(c => `
    <div class="board-item hk-item">
      <div>${c.pinned ? '📌 ' : ''}<b>${esc(c.username)}</b>${roleBadge(c.author_role)}：${esc(c.content)}</div>
      <div class="b-meta">${fmtTime(c.created_at)}
        <a href="#" class="hk-like ${c.liked ? 'liked' : ''}" onclick="likeBoard(${c.id}, ${uid}); return false;"><span class="hk-heart">${c.liked ? '❤️' : '🤍'}</span> ${c.like_count || 0}</a>
        ${c.target_id === me.id ? `<a href="#" onclick="pinBoard(${c.id}, ${uid}); return false;">${c.pinned ? '取消置顶' : '置顶'}</a>` : ''}
        ${(c.from_id === me.id || c.target_id === me.id) ? `<a href="#" onclick="delBoard(${c.id}, ${uid}); return false;">删除</a>` : ''}</div>
    </div>`).join('') : '<div class="hk-empty">🎀 还没有留言，来留下第一条吧～</div>';
}
async function likeBoard(cid, uid) { await api('/api/board/' + cid + '/like', { method: 'POST', body: {} }); loadBoard(uid); }
async function pinBoard(cid, uid) { await api('/api/board/' + cid + '/pin', { method: 'POST', body: {} }); loadBoard(uid); }
async function postBoard(uid) {
  const v = $('boardInput').value.trim(); if (!v) return;
  try {
    await api('/api/board/' + uid, { method: 'POST', body: { content: v } });
    $('boardInput').value = '';
    const c = $('boardCount'); if (c) c.textContent = '0 / 500';
    loadBoard(uid);
  }
  catch (e) { toast(uiErrText38(e)); }
}
async function delBoard(cid, uid) {
  if (!await uiConfirm('删除这条留言？删了就找不回来了。', { danger: true, okText: '删除' })) return;
  await api('/api/board/' + cid, { method: 'DELETE' });
  loadBoard(uid);
}
async function moveFriend(fid) {
  const opts = friendsData.groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('');
  openModal(`<h3>移动到分组</h3><select id="mvSel" style="width:100%">${opts}</select>
    <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="mvGo">确定</button></div>`);
  $('mvGo').onclick = async () => {
    await api('/api/friends/move', { method: 'PUT', body: { friendId: fid, groupId: Number($('mvSel').value) } });
    closeModal(); loadFriends(); toast('已移动');
  };
}
async function deleteFriend(fid) {
  if (!await uiConfirm('确定删除该好友？双方好友关系都会解除。')) return;
  await api('/api/friends/' + fid, { method: 'DELETE' });
  delete userCache[fid];
  toast('已删除'); loadFriends(); loadConversations();
  /* (v1.16.4·C) 已注销者删完不再回跳资料卡（旧版 404/误导加好友） */
  const c = conversations.find(x => x.kind === 'private' && x.id === fid);
  if (c && c.peer_deleted) $('profileCard').classList.add('hidden');
  else showProfile(fid);
}
async function blockUser(uid) {
  if (!await uiConfirm('拉黑后将解除好友关系，对方无法给你发消息，确定？')) return;
  await api('/api/friends/block', { method: 'POST', body: { userId: uid } });
  toast('已拉黑'); loadFriends(); loadConversations(); showProfile(uid);
}
async function showUserMoments(uid, name) {
  switchNav('moments');
  const list = await api('/api/moments/user/' + uid);
  $('momentFeed').innerHTML = `<div class="group-head">${esc(name)} 的动态</div>` + (list.map(m => momentHtml(m)).join('') || '<div class="empty-tip">暂无动态</div>');
}
async function showUserAlbums(uid, name) {
  const list = await api('/api/albums/user/' + uid);
  openModal(`<h3>${esc(name)} 的相册</h3><div class="album-grid">${list.map(a => `
    <div class="album-card" data-xcarg1="${esc(a.name)}" onclick="viewAlbum(${a.id}, this.dataset.xcarg1, false)">
      <img src="${esc(a.cover || '')}" onerror="this.style.display='none'">
      <div class="a-info">${esc(a.name)}<br><span class="preview">${a.photo_count} 张</span></div></div>`).join('') || '暂无相册'}</div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
}

/* ================= 群详情 ================= */
async function showGroupInfo(gid) {
  const d = await api('/api/groups/' + gid);
  groupMembersCache = d.members;
  myGroupRole = d.myRole ? d.myRole.role : 'member';
  const g = d.group;
  const canManage = myGroupRole === 'owner' || myGroupRole === 'admin';
  openModal(`<h3>群详情 · ${esc(g.name)}</h3>
    <div class="p-line" style="color:var(--muted); font-size:13px;">群号：${g.id} · ${d.members.length} 人 · 加群方式：${g.join_mode === 'open' ? '直接加入' : '需审批'}</div>
    <div style="margin:10px 0;"><b>群公告</b><div style="margin-top:4px; font-size:14px;">${esc(g.announcement || '暂无公告')}</div></div>
    ${canManage ? `<textarea id="gAnn" rows="2" style="width:100%" placeholder="修改公告">${esc(g.announcement || '')}</textarea>
    <div class="row" style="display:flex; gap:8px; margin-top:8px;">
      <input id="gName" value="${esc(g.name)}" style="flex:1">
      <select id="gJoin"><option value="approve" ${g.join_mode === 'approve' ? 'selected' : ''}>入群需审批</option><option value="open" ${g.join_mode === 'open' ? 'selected' : ''}>直接入群</option></select>
      <button class="primary small" id="gSave">保存</button></div>
    <div style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap;"><button class="ghost small" id="gReqs">查看入群申请</button>
    <button class="ghost small" id="gMuteAll">${g.mute_all ? '🔊 关闭全员禁言' : '🔇 开启全员禁言'}</button></div>` : ''}
    <h4 style="margin:16px 0 6px;">群投票 <button class="ghost small" style="float:right;" onclick="createPoll(${gid})">＋ 发起投票</button></h4>
    <div id="pollBox"></div>
    <h4 style="margin:14px 0 6px;">成员</h4>
    <div class="search-result">${d.members.map(m => `
      <div class="list-item"><img class="avatar" src="${avatarUrl(m.avatar, m.username)}">
        <div class="grow"><div class="name">${esc(m.username)}${roleBadge(m.site_role)} ${m.role === 'owner' ? ic20('crown', 12) + '群主' : m.role === 'admin' ? '🛡管理员' : ''} ${m.muted ? '🔇已禁言' : ''}</div></div>
        ${canManage && m.user_id !== me.id && m.role !== 'owner' ? `
          ${myGroupRole === 'owner' ? `<button class="ghost small" data-xcarg1="${esc(m.role === 'admin' ? 'member' : 'admin')}" onclick="setGroupRole(${gid}, ${m.user_id}, this.dataset.xcarg1)">${m.role === 'admin' ? '取消管理员' : '设管理员'}</button>` : ''}
          <button class="ghost small" onclick="muteMember(${gid}, ${m.user_id}, ${m.muted ? 0 : 1})">${m.muted ? '解禁' : '禁言'}</button>
          <button class="ghost small" onclick="muteMemberTimed(${gid}, ${m.user_id})">定时禁言</button>
          <button class="ghost small" onclick="kickMember(${gid}, ${m.user_id})">踢出</button>` : ''}
        <button class="ghost small" onclick="closeModal(); showProfile(${m.user_id})">资料</button>
      </div>`).join('')}</div>
    <div class="m-row">
      ${myGroupRole === 'owner' ? `<button class="ghost" style="color:var(--badge)" onclick="dissolveGroup(${gid})">解散群聊</button>` : `<button class="ghost" style="color:var(--badge)" onclick="quitGroup(${gid})">退出群聊</button>`}
      <button class="ghost" onclick="closeModal()">关闭</button>
    </div>`);
  renderPolls(gid, $('pollBox'));
  if (canManage) {
    $('gMuteAll').onclick = async () => {
      await api('/api/groups/' + gid, { method: 'PUT', body: { muteAll: !g.mute_all } });
      toast(g.mute_all ? '已关闭全员禁言' : '已开启全员禁言');
      showGroupInfo(gid);
    };
    $('gSave').onclick = async () => {
      await api('/api/groups/' + gid, { method: 'PUT', body: { name: $('gName').value, announcement: $('gAnn').value, joinMode: $('gJoin').value } });
      toast('已保存'); loadGroups(); showGroupInfo(gid);
    };
    $('gReqs').onclick = async () => {
      const reqs = await api('/api/groups/' + gid + '/requests');
      openModal(`<h3>入群申请</h3>${reqs.map(r => `
        <div class="list-item"><img class="avatar" src="${avatarUrl(r.avatar, r.username)}">
          <div class="grow"><div class="name">${esc(r.username)}</div><div class="preview">${esc(r.message || '')}</div></div>
          <button class="primary small" onclick="handleGroupReq(${gid}, ${r.id}, 'accept')">同意</button>
          <button class="ghost small" onclick="handleGroupReq(${gid}, ${r.id}, 'reject')">拒绝</button></div>`).join('') || '暂无申请'}
        <div class="m-row"><button class="ghost" onclick="showGroupInfo(${gid})">返回</button></div>`);
    };
  }
}
async function handleGroupReq(gid, rid, action) {
  await api(`/api/groups/${gid}/requests/${rid}/handle`, { method: 'POST', body: { action } });
  toast('已处理'); showGroupInfo(gid);
}
async function setGroupRole(gid, uid, role) {
  await api('/api/groups/' + gid + '/set-role', { method: 'POST', body: { userId: uid, role } });
  showGroupInfo(gid);
}
async function muteMember(gid, uid, muted) {
  await api('/api/groups/' + gid + '/mute', { method: 'POST', body: { userId: uid, muted: !!muted } });
  showGroupInfo(gid);
}
async function kickMember(gid, uid) {
  if (!await uiConfirm('确定踢出该成员？')) return;
  try { await api('/api/groups/' + gid + '/kick', { method: 'POST', body: { userId: uid } }); showGroupInfo(gid); }
  catch (e) { toast(uiErrText38(e)); }
}
async function quitGroup(gid) {
  if (!await uiConfirm('确定退出该群？')) return;
  await api('/api/groups/' + gid + '/quit', { method: 'POST' });
  closeModal(); currentChat = null; $('chatPanel').classList.add('hidden'); $('chatEmpty').classList.remove('hidden');
  loadGroups(); loadConversations();
}
async function dissolveGroup(gid) {
  if (!await uiConfirm('解散后群消息全部删除，确定？')) return;
  await api('/api/groups/' + gid, { method: 'DELETE' });
  closeModal(); currentChat = null; $('chatPanel').classList.add('hidden'); $('chatEmpty').classList.remove('hidden');
  loadGroups(); loadConversations();
}

/* ================= 动态 ================= */
let momentMedia = { images: [], videos: [] };
$('momentImages').onchange = async e => {
  for (const f of e.target.files) {
    try { const c = await compressImage(f); const d = await upload('image', c); momentMedia.images.push(d.url); }
    catch (err) { toast(err.message); }
  }
  renderMomentMedia(); e.target.value = '';
};
$('momentVideo').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { const d = await upload('video', f); momentMedia.videos = [d.url]; renderMomentMedia(); }
  catch (err) { toast(err.message); }
  e.target.value = '';
};
function renderMomentMedia() {
  const pv = $('momentMediaPreview'); if (!pv) return;
  pv.innerHTML =
    momentMedia.images.map(u => `<span class="mc-tile"><img src="${esc(u)}"></span>`).join('') +
    momentMedia.videos.map(u => `<span class="mc-tile mc-tile-video">🎬<em>视频</em></span>`).join('') +
    '<label class="mc-tile mc-add" for="momentImages" title="添加图片">＋</label>' +
    (momentMedia.videos.length ? '' : '<label class="mc-tile mc-add mc-add-video" for="momentVideo" title="添加视频">🎬</label>');
}
$('btnPublish').onclick = async () => {
  const content = $('momentInput').value.trim();
  const title = $('momentTitle').value.trim();
  const tags = $('momentTags').value.split(/[,，、]/).map(t => t.trim()).filter(Boolean);
  if (!content && !title && !momentMedia.images.length && !momentMedia.videos.length) return toast('写点什么再发布');
  const anon = $('momentAnon').checked;
  const created = await api('/api/moments', { method: 'POST', body: { content, title, tags, images: momentMedia.images, videos: momentMedia.videos, visibility: $('momentVisibility').value, anonymous: anon, storyHours: $('momentStory') && $('momentStory').checked ? 24 : 0 } });
  if ($('momentStory')) $('momentStory').checked = false;
  if ($('momentLocation').value.trim() && created && created.id) {
    await api('/api/moments/' + created.id, { method: 'PUT', body: { location: $('momentLocation').value.trim() } }).catch(() => {});
  }
  $('momentInput').value = ''; $('momentTitle').value = ''; $('momentTags').value = ''; $('momentLocation').value = ''; $('momentAnon').checked = false;
  localStorage.removeItem('xc_moment_draft');
  if (anon) { toast('已匿名发到树洞 🌳'); if (window.closeMomentCompose) closeMomentCompose(); switchNav('discover'); discTab = 'treehole'; return; }
  momentMedia = { images: [], videos: [] }; renderMomentMedia();
  toast('发布成功 🎉');
  if (window.closeMomentCompose) closeMomentCompose(); else loadMoments();
};
/* 微信朋友圈式相对时间 */
function relTimeWx(ts) {
  const d = Date.now() - ts;
  if (d < 60000) return '刚刚';
  if (d < 3600000) return Math.floor(d / 60000) + '分钟前';
  if (d < 86400000) return Math.floor(d / 3600000) + '小时前';
  if (d < 172800000) return '昨天';
  const dt = new Date(ts);
  return (dt.getMonth() + 1) + '月' + dt.getDate() + '日';
}
/* 点赞/评论气泡（微信朋友圈 ··· 展开） */
window.toggleMomentActs = function (id, btn) {
  const pop = $('acts-' + id);
  const wasHidden = pop.classList.contains('hidden');
  document.querySelectorAll('.mwx-pop').forEach(p => p.classList.add('hidden'));
  if (wasHidden) {
    pop.classList.remove('hidden');
    setTimeout(() => document.addEventListener('click', function h(e) {
      if (!pop.contains(e.target)) { pop.classList.add('hidden'); document.removeEventListener('click', h); }
    }), 0);
  }
};
function momentHtml(m) {
  const n = (m.images || []).length;
  const imgCls = n === 1 ? 'n1' : n === 4 ? 'n4' : 'n3';
  const likers = m.likers || [];
  const hasSocial = likers.length || m.likeCount || (m.comments && m.comments.length);
  return `<div class="moment moment-wx" data-moment-id="${m.id}">
    <img class="avatar mwx-avatar" loading="lazy" decoding="async" src="${avatarUrl(m.avatar, m.username)}" onclick="showProfile(${m.user_id})" style="cursor:pointer">
    <div class="mwx-main">
      <div class="mwx-name" onclick="showProfile(${m.user_id})">${esc(m.username)}${roleBadge(m.author_role)}</div>
      ${m.title ? `<div class="mwx-title">${esc(m.title)}</div>` : ''}
      ${m.anon_q_id ? `<div class="moment-anon38"><b>匿名提问 · 你的回答</b><span>${esc(m.anon_q_text || '')}</span></div>` : ''}
      <div class="mwx-body">${esc(m.content)}</div>
      ${m.tags && m.tags.length ? `<div class="mwx-tags">${m.tags.map(t => `<span>#${esc(t)}</span>`).join('')}</div>` : ''}
      ${n ? `<div class="mwx-imgs ${imgCls}">${m.images.map(u => `<img loading="lazy" decoding="async" src="${esc(thumbUrlOf(u))}" data-xcarg1="${esc(u)}" onerror="this.onerror=null;this.src=this.dataset.xcarg1" onclick="window.open(this.dataset.xcarg1)">`).join('')}</div>` : ''}
      ${m.videos.length ? m.videos.map((u, vi) => `<video muted playsinline loop preload="none"${m.cover ? ` poster="${esc(m.cover)}"` : ''} data-full="${u}" class="mwx-video feed-video"></video>`).join('') : ''}
      <div class="mwx-meta">
        <span class="mwx-time">${relTimeWx(m.created_at)}${m.location ? ' · ' + esc(m.location) : ''} · ${m.visibility === 'private' ? '仅自己可见' : m.visibility === 'friends' ? '仅好友可见' : '公开'}</span>
        <span class="mwx-actwrap">
          <span class="mwx-pop hidden" id="acts-${m.id}">
            <button onclick="likeMoment(${m.id}, this)">${m.liked ? '♥ 取消' : '♡ 赞'}</button>
            <button onclick="toggleCommentBox(${m.id})">${ic20('chat', 13)} 评论</button>
          </span>
          <button class="mwx-dots" onclick="toggleMomentActs(${m.id}, this)" aria-label="点赞评论">••</button>
        </span>
      </div>
      ${hasSocial ? `<div class="mwx-social" id="comments-${m.id}">
        ${m.likeCount ? `<div class="mwx-likes">♥ ${likers.length ? likers.map(x => esc(x)).join('、') + (m.likeCount > likers.length ? ' 等' + m.likeCount + '人' : '') : m.likeCount + ' 人觉得很赞'}</div>` : ''}
        ${(m.comments || []).map(c => `<div class="comment-line mwx-comment">${c.pinned ? '📌 ' : ''}<b class="mwx-cname">${esc(c.username)}</b>${roleBadge(c.author_role)}：${esc(c.content)} <span class="mwx-ctime">${fmtTime(c.created_at)}</span> <a href="#" data-xcarg1="${esc(c.username)}" onclick="replyComment(${m.id}, ${c.id}, this.dataset.xcarg1); return false;">回复</a>${m.user_id === me.id ? ` <a href="#" onclick="pinMomentComment(${c.id}); return false;">置顶</a>` : ''}</div>`).join('')}
      </div>` : `<div id="comments-${m.id}"></div>`}
      <div class="comment-input-row hidden" id="cbox-${m.id}">
        <input id="cinput-${m.id}" placeholder="写评论…">
        <button class="primary small" onclick="postComment(${m.id})">发送</button>
      </div>
      <div class="mwx-extra">
        <button onclick="likeMoment(${m.id}, this)">${m.liked ? '♥ 取消赞' : '♡ 赞'}${m.likeCount ? ' ' + m.likeCount : ''}</button>
        <button onclick="toggleCommentBox(${m.id})">${ic20('chat', 13)} 评论</button>
        <button onclick="forwardMoment(${m.id})">↪ 转发</button>
        <button onclick="favMoment(${m.id})">${ic20('star', 13)} 收藏</button>
        <button onclick="shareMomentToChat(${m.id})">${ic20('upload', 13)} 分享</button>
        ${m.user_id === me.id ? `<button onclick="boostMoment(${m.id}, this)">${ic20('flame', 13)} 加热</button><button onclick="deleteMoment(${m.id})">🗑 删除</button>` : `<button onclick="notInterested(${m.user_id})">🚫 不感兴趣</button>`}
      </div>
    </div>
  </div>`;
}
/* round15 朋友圈视频微信式内嵌播放：进视口自动静音播、出视口停；默认无声，
   每条视频右下角有声音开关（点开出声、再点静音，全站同时只有一条有声，防声音乱串）。
   用 MutationObserver 兜底所有渲染路径（momentHtml 被多轮包装过，DOM 层增强最稳）。 */
(function initFeedVideos() {
  /* (32·K) 动态视频控件定版：无中央大按钮；左下毛玻璃播放/暂停（40px）、右下毛玻璃音量（36px，点开上方胶囊音量条）、
     底部边缘 4px 细进度条；单击画面播放/暂停；全站同时只有一个视频有声（沿用 currentSound 规则）。 */
  const style = document.createElement('style');
  style.textContent = `
    .fv-wrap { position:relative; display:block; max-width:100%; }
    .fv-wrap video.feed-video { display:block; width:100%; max-height:420px; background:#000; border-radius:10px; }
    .fv-glass { position:absolute; border-radius:50%; border:1px solid rgba(255,255,255,.35); display:flex; align-items:center; justify-content:center;
      background:rgba(20,22,30,.42); color:#fff; cursor:pointer; backdrop-filter:blur(10px) saturate(150%); -webkit-backdrop-filter:blur(10px) saturate(150%); padding:0; }
    .fv-play { left:10px; bottom:12px; width:40px; height:40px; }
    .fv-snd { right:10px; bottom:12px; width:36px; height:36px; }
    .fv-volpop { position:absolute; right:6px; bottom:54px; display:none; align-items:center; gap:6px; padding:7px 10px; border-radius:999px;
      background:rgba(20,22,30,.55); backdrop-filter:blur(12px) saturate(150%); -webkit-backdrop-filter:blur(12px) saturate(150%); border:1px solid rgba(255,255,255,.3); }
    .fv-volpop.open { display:flex; }
    .fv-volpop input[type=range] { width:92px; accent-color:#fff; height:3px; }
    .fv-prog { position:absolute; left:0; right:0; bottom:0; height:4px; background:rgba(255,255,255,.22); border-radius:0 0 10px 10px; overflow:hidden; }
    .fv-prog i { display:block; height:100%; width:0; background:#fff; }`;
  document.head.appendChild(style);
  const ICO_PLAY = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
  const ICO_PAUSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>';
  let currentSound = null;
  function sndIcon(v) { return (v.muted || v.volume === 0) ? ic20('volumeX', 15) : ic20('volume', 15); }
  function silenceOthers(v) {
    if (currentSound && currentSound !== v) {
      currentSound.muted = true;
      const ob = currentSound.parentElement && currentSound.parentElement.querySelector('.fv-snd');
      if (ob) ob.innerHTML = ic20('volumeX', 15);
      currentSound = null;
    }
  }
  /* (Bug1) 播放统一由 features55 单活控制器负责（只播可见度最高一条、其余摘源）；
     这里只做离屏暂停/静音，不再各自 play，避免两条同时下载同时播。 */
  function playFeedVideo(v) {
    if (!v.getAttribute('src') && window.__fvActivate33) { window.__fvActivate33(v); return; }
    v.play().catch(() => {});
  }
  const io = new IntersectionObserver(entries => {
    entries.forEach(en => {
      const v = en.target;
      if (!(en.isIntersecting && en.intersectionRatio >= 0.35)) {
        v.pause();
        if (!v.muted) { v.muted = true; const b = v.parentElement && v.parentElement.querySelector('.fv-snd'); if (b) b.innerHTML = ic20('volumeX', 15); if (currentSound === v) currentSound = null; }
        const pop = v.parentElement && v.parentElement.querySelector('.fv-volpop'); if (pop) pop.classList.remove('open');
      }
    });
  }, { threshold: [0, 0.35, 0.6] });
  function enhance(v) {
    if (v.dataset.fvDone) return;
    v.dataset.fvDone = '1';
    const wrap = document.createElement('span');
    wrap.className = 'fv-wrap';
    v.parentElement.insertBefore(wrap, v);
    wrap.appendChild(v);
    /* 左下：播放/暂停 */
    const pbtn = document.createElement('button');
    pbtn.className = 'fv-glass fv-play'; pbtn.type = 'button'; pbtn.innerHTML = ICO_PAUSE; pbtn.title = '播放/暂停';
    pbtn.onclick = (e) => { e.stopPropagation(); if (v.paused) playFeedVideo(v); else v.pause(); };
    wrap.appendChild(pbtn);
    const syncPlay = () => { pbtn.innerHTML = v.paused ? ICO_PLAY : ICO_PAUSE; };
    v.addEventListener('play', syncPlay); v.addEventListener('pause', syncPlay);
    /* 右下：音量（点开胶囊音量条） */
    const btn = document.createElement('button');
    btn.className = 'fv-glass fv-snd'; btn.type = 'button'; btn.innerHTML = ic20('volumeX', 15); btn.title = '音量';
    const pop = document.createElement('div');
    pop.className = 'fv-volpop';
    pop.innerHTML = '<input type="range" min="0" max="100" value="80" aria-label="音量">';
    const slider = pop.querySelector('input');
    pop.addEventListener('click', e => e.stopPropagation());
    btn.onclick = (e) => {
      e.stopPropagation();
      document.querySelectorAll('.fv-volpop.open').forEach(p2 => { if (p2 !== pop) p2.classList.remove('open'); });
      pop.classList.toggle('open');
    };
    slider.addEventListener('input', () => {
      const val = Number(slider.value) / 100;
      v.volume = val;
      if (val > 0) { silenceOthers(v); v.muted = false; currentSound = v; if (v.paused) playFeedVideo(v); }
      else { v.muted = true; if (currentSound === v) currentSound = null; }
      btn.innerHTML = sndIcon(v);
    });
    wrap.appendChild(pop);
    wrap.appendChild(btn);
    /* 底部细进度条 */
    const prog = document.createElement('div');
    prog.className = 'fv-prog'; prog.innerHTML = '<i></i>';
    const fill = prog.querySelector('i');
    v.addEventListener('timeupdate', () => { if (v.duration > 0) fill.style.width = (v.currentTime / v.duration * 100) + '%'; });
    wrap.appendChild(prog);
    v.addEventListener('click', () => { if (v.paused) playFeedVideo(v); else v.pause(); });
    io.observe(v);
  }
  const mo = new MutationObserver(muts => {
    muts.forEach(mu => mu.addedNodes.forEach(n => {
      if (n.nodeType !== 1) return;
      if (n.matches && n.matches('video.feed-video')) enhance(n);
      if (n.querySelectorAll) n.querySelectorAll('video.feed-video').forEach(enhance);
    }));
  });
  mo.observe(document.body, { childList: true, subtree: true });
  document.querySelectorAll('video.feed-video').forEach(enhance);
  /* 点音量条外部收起 */
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest || !e.target.closest('.fv-volpop, .fv-snd')) document.querySelectorAll('.fv-volpop.open').forEach(p => p.classList.remove('open'));
  });
})();

async function loadMoments() {
  /* 微信式封面头：封面图 + 本人头像压右下 + 昵称 */
  try {
    const ci = $('wxCoverImg'), ca = $('wxCoverAvatar'), cn = $('wxCoverName'), cov = $('wxCover');
    if (ci && me) {
      if (me.cover) ci.src = me.cover; else ci.removeAttribute('src');
      if (ca) { ca.src = avatarUrlRaw(me.avatar, me.username); ca.onclick = () => showProfile(me.id); }
      if (cn) cn.textContent = me.username;
      if (cov) cov.onclick = e => { if (e.target === cov || e.target === ci) showProfile(me.id); };
    }
  } catch {}
  const list = await api('/api/moments/feed');
  const feed = $('momentFeed'), page = $('pageMoments'), keepTop = page ? page.scrollTop : 0;
  const cards = list.map(m => momentHtml(m));
  feed.innerHTML = cards.slice(0, 30).join('') + (cards.length > 30 ? '<div class="xc-list-sentinel" aria-hidden="true"></div>' : '')
    || '<div class="empty-tip">暂无动态，发第一条吧</div>';
  if (keepTop && page) page.scrollTop = keepTop;
  const sentinel = feed.querySelector('.xc-list-sentinel');
  if (sentinel) {
    let rest = cards.slice(30);
    const more = () => {
      sentinel.insertAdjacentHTML('beforebegin', rest.splice(0, 30).join(''));
      if (!rest.length) sentinel.remove();
    };
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); },
        { root: page || null, rootMargin: '800px' });
      io.observe(sentinel);
    } else { sentinel.textContent = '继续下拉加载更多'; sentinel.onclick = more; }
  }
}
async function likeMoment(id, btn) {
  if (btn && btn.disabled) return; if (btn) btn.disabled = true;
  try { await api('/api/moments/' + id + '/like', { method: 'POST' }); loadMoments(); }
  catch (e) { toast(uiErrText38(e)); if (btn) btn.disabled = false; }
}
function toggleCommentBox(id) { $('cbox-' + id).classList.toggle('hidden'); }
async function postComment(id) {
  const v = $('cinput-' + id).value.trim(); if (!v) return;
  if (window.__cmtInflight1297 === id) return; window.__cmtInflight1297 = id;
  try { await api('/api/moments/' + id + '/comments', { method: 'POST', body: { content: v } }); loadMoments(); }
  catch (e) { toast(uiErrText38(e)); } finally { window.__cmtInflight1297 = null; }
}
async function deleteMoment(id) {
  if (!await uiConfirm('删除这条动态？')) return;
  await api('/api/moments/' + id, { method: 'DELETE' });
  loadMoments();
}
async function forwardMoment(id) {
  try { await api('/api/moments/' + id + '/forward', { method: 'POST' }); toast('已转发到我的动态'); loadMoments(); }
  catch (e) { toast(uiErrText38(e)); }
}
async function favMoment(id) {
  try { await api('/api/favorites', { method: 'POST', body: { kind: 'moment', refId: id } }); toast('已收藏 ⭐'); }
  catch (e) { toast(uiErrText38(e)); }
}

/* ================= 相册 ================= */
let currentAlbum = null;
async function loadAlbums() {
  const d = await api('/api/albums');
  const card = a => `<div class="album-card" data-xcarg1="${esc(a.name)}" onclick="viewAlbum(${a.id}, this.dataset.xcarg1, true)">
    ${a.cover ? `<img src="${esc(a.cover)}">` : '<img>'}
    <div class="a-info"><b>${esc(a.name)}</b>${a.group_name ? ' · ' + esc(a.group_name) : ''}<br><span style="color:var(--muted)">${a.photo_count} 张</span>
    ${a.owner_id === me.id ? `<br><a href="#" onclick="event.stopPropagation(); deleteAlbum(${a.id}); return false;">删除相册</a>` : ''}</div></div>`;
  $('myAlbums').innerHTML = d.mine.map(card).join('') || '<div class="preview">暂无相册</div>';
  $('groupAlbums').innerHTML = d.groupAlbums.map(card).join('') || '<div class="preview">暂无群相册</div>';
  $('albumDetail').classList.add('hidden');
}
$('btnNewAlbum').onclick = () => {
  const grpOpts = myGroups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('');
  openModal(`<h3>新建相册</h3>
    <input id="albName" placeholder="相册名" style="width:100%">
    <label class="check-row"><input type="checkbox" id="albIsGroup" class="ios-sw"> 群相册</label>
    <select id="albGroup" style="width:100%">${grpOpts || '<option value="">（暂无群）</option>'}</select>
    <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="albGo">创建</button></div>`);
  $('albGo').onclick = async () => {
    await api('/api/albums', { method: 'POST', body: { name: $('albName').value.trim(), isGroup: $('albIsGroup').checked, groupId: Number($('albGroup').value) } });
    closeModal(); loadAlbums(); toast('相册已创建');
  };
};
async function deleteAlbum(id) {
  if (!await uiConfirm('删除相册及其照片记录？')) return;
  await api('/api/albums/' + id, { method: 'DELETE' });
  loadAlbums();
}
async function viewAlbum(id, name, inPage) {
  currentAlbum = id;
  const d = await api('/api/albums/' + id + '/photos');
  const grid = d.photos.map(p => `
    <div class="photo-card">
      <img src="${esc(p.url)}" data-xcarg1="${esc(p.url)}" onclick="window.open(this.dataset.xcarg1)">
      <div class="p-bar"><span>${esc(p.uploader_name || '')}</span>
      <span><button onclick="likePhoto(${p.id})">${p.liked ? ic20('heartFill', 14) : ic20('heart', 14)} ${p.like_count}</button>
      ${(p.uploader_id === me.id || d.album.owner_id === me.id) ? `<button onclick="deletePhoto(${p.id})">删</button>` : ''}</span></div>
    </div>`).join('') || '<div class="preview">还没有照片</div>';
  if (inPage) {
    $('albumDetail').classList.remove('hidden');
    $('albumTitle').textContent = name;
    $('photoGrid').innerHTML = grid;
  } else {
    openModal(`<h3>${esc(name)}</h3><div class="photo-grid">${grid}</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  }
}
$('btnBackAlbums').onclick = () => loadAlbums();
$('albumUpload').onchange = async e => {
  const urls = [];
  for (const f of e.target.files) {
    try { const c = await compressImage(f); const d = await upload('image', c); urls.push(d.url); }
    catch (err) { toast(err.message); }
  }
  if (urls.length) {
    await api('/api/albums/' + currentAlbum + '/photos', { method: 'POST', body: { urls } });
    viewAlbum(currentAlbum, $('albumTitle').textContent, true);
  }
  e.target.value = '';
};
async function likePhoto(pid) {
  await api('/api/albums/photos/' + pid + '/like', { method: 'POST' });
  if (currentAlbum) viewAlbum(currentAlbum, $('albumTitle').textContent, true);
}
async function deletePhoto(pid) {
  if (!await uiConfirm('删除这张照片？')) return;
  await api('/api/albums/photos/' + pid, { method: 'DELETE' });
  viewAlbum(currentAlbum, $('albumTitle').textContent, true);
}

/* ================= 打卡 ================= */
const DAILY_QUOTES = ['山有木兮木有枝，心悦君兮君不知。', '生活明朗，万物可爱。', '慢慢来，一切都来得及。', '心中有光，脚下有路。', '今日宜开心，忌emo。', '把每一个平凡的日子，过成值得纪念的时光。', '星光不问赶路人，时光不负有心人。'];
function dailyFortune() {
  const d = new Date();
  const seed = (me ? me.id : 1) * 31 + d.getFullYear() * 372 + (d.getMonth() + 1) * 31 + d.getDate();
  const stars = ['⭐', '⭐⭐', '⭐⭐⭐', '⭐⭐⭐⭐', '⭐⭐⭐⭐⭐'][seed % 5];
  const lucky = ['宜发动态', '宜表白', '宜摸鱼', '宜存钱', '宜运动', '宜读书记', '宜早睡'][seed % 7];
  return { stars, lucky, quote: DAILY_QUOTES[seed % DAILY_QUOTES.length] };
}
async function loadCheckin() {
  const s = await api('/api/checkin/status');
  const f = dailyFortune();
  const fEl = $('dailyFortune');
  if (fEl) fEl.innerHTML = `🔮 今日运势 ${f.stars} · ${f.lucky}<br><span style="color:var(--muted)">「${f.quote}」</span>`;
  $('checkinStats').textContent = s.checked
    ? `今天已打卡 ✅ · 连续 ${s.streak} 天 · 累计 ${s.total} 天`
    : `今天还没打卡 · 连续 ${s.streak} 天 · 累计 ${s.total} 天`;
  $('btnCheckin').disabled = s.checked;
  $('btnCheckin').textContent = s.checked ? '今日已打卡' : '立即打卡';
  const now = new Date();
  const ym = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  const rows = await api('/api/checkin/calendar?ym=' + ym);
  const doneSet = new Set(rows.map(r => Number(r.checkin_date.slice(8, 10))));
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  let cal = '';
  for (let d = 1; d <= daysInMonth; d++) cal += `<div class="day ${doneSet.has(d) ? 'done' : ''}">${d}${doneSet.has(d) ? ' ✓' : ''}</div>`;
  $('checkinCalendar').innerHTML = cal;
  const rank = await api('/api/checkin/ranking');
  $('checkinRanking').innerHTML = rank.map((r, i) => `
    <div class="rank-row"><span>${'<span class="rk-medal rk' + (i + 1) + '">' + (i + 1) + '</span>'}</span>
      <img class="avatar" src="${avatarUrl(r.avatar, r.username)}" style="width:30px; height:30px;">
      <span style="flex:1">${esc(r.username)}${r.id === me.id ? '（我）' : ''}</span>
      <span>连续 ${r.streak} 天 · 累计 ${r.total} 天</span></div>`).join('');
}
$('btnCheckin').onclick = async () => {
  try {
    const d = await api('/api/checkin', { method: 'POST', body: { note: $('checkinNote').value.trim() } });
    $('checkinMsg').textContent = `打卡成功！已连续 ${d.streak} 天 🎉`;
    loadCheckin();
  } catch (e) { $('checkinMsg').textContent = uiErrText38(e); }
};

/* ================= 收藏 ================= */
async function loadFavorites() {
  const list = await api('/api/favorites');
  $('favList').innerHTML = list.map(f => {
    const s = f.snapshot || {};
    let body = '';
    if (s.type === 'image') body = `<img src="${esc(s.content)}" style="max-width:200px; border-radius:8px;">`;
    else if (s.type === 'video') body = `<video controls src="${esc(s.content)}" style="max-width:260px;"></video>`;
    else if (s.type === 'file') body = `📎 ${esc(s.file_name || '文件')}`;
    else if (s.type === 'moment') body = esc(s.content) + (s.images && s.images.length ? `<div class="moment-imgs">${s.images.map(u => `<img src="${esc(u)}">`).join('')}</div>` : '');
    else body = esc(s.content);
    return `<div class="fav-card"><div style="font-size:12px; color:var(--muted)">${f.kind === 'moment' ? '动态' : f.kind === 'group' ? '群消息' : '私聊消息'} · ${fmtTime(f.created_at)}</div>
      <div style="margin-top:6px;">${body}</div>
      <div style="margin-top:8px;"><button class="ghost small" onclick="unfav(${f.id})">取消收藏</button></div></div>`;
  }).join('') || '<div class="empty-tip xc-empty-state"><b>暂无收藏</b><span>在消息上长按点「收藏」，重要内容会出现在这里</span></div>';
}
async function unfav(id) {
  await api('/api/favorites/' + id, { method: 'DELETE' });
  loadFavorites();
}

/* ================= 设置 ================= */
$('avatarUpload').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    // GIF 动态头像不走画布压缩（压缩会把动画压成静态图），原图直传
    const c = f.type === 'image/gif' ? f : await compressImage(f, 512);
    const d = await upload('avatar', c);
    const r = await api('/api/auth/me', { method: 'PUT', body: { avatar: d.url } });
    me = r.user; renderMe(); toast('头像已更新');
  } catch (err) { toast(err.message); }
  e.target.value = '';
};
const _btnChangePw = $('btnChangePw');
if (_btnChangePw) _btnChangePw.onclick = async () => {
  try {
    const r = await api('/api/auth/me/password', { method: 'PUT', body: { currentPassword: $('setOldPw').value, newPassword: $('setNewPw').value } });
    if (r && r.token) { token = r.token; localStorage.setItem('xc_token', token); } // 改密后后端会轮换令牌，接住新令牌免得本机被踢下线
    if (r && r.refreshToken) localStorage.setItem('xc_refresh', r.refreshToken); // 旧 refresh 已吊销，必须换存新的
    $('setOldPw').value = ''; $('setNewPw').value = '';
    toast('🔐 登录密码已修改，下次用新密码登录');
  } catch (e) { toast(uiErrText38(e)); }
};
$('btnSaveProfile').onclick = async () => {
  try {
    const r = await api('/api/auth/me', {
      method: 'PUT',
      body: { username: $('setUsername').value, signature: $('setSignature').value, gender: $('setGender').value, birthday: $('setBirthday').value, location: $('setLocation').value, age: Number($('setAge') ? $('setAge').value : 0), interests: $('setInterests') ? $('setInterests').value : '' }
    });
    me = r.user;
    await api('/api/auth/presence', { method: 'PUT', body: { presence: $('setPresence').value, presence_text: $('setPresenceText').value } });
    me.presence = $('setPresence').value; me.presence_text = $('setPresenceText').value;
    renderMe();
    $('profileMsg').textContent = '已保存 ✅';
  } catch (e) { $('profileMsg').textContent = uiErrText38(e); }
};
$('btnChangePwd').onclick = async () => {
  try {
    const r = await api('/api/auth/change-password', { method: 'POST', body: { oldPassword: $('oldPwd').value, newPassword: $('newPwd').value } });
    if (r && r.token) { token = r.token; localStorage.setItem('xc_token', token); }
    if (r && r.refreshToken) localStorage.setItem('xc_refresh', r.refreshToken);
    $('pwdMsg').textContent = '密码已修改，下次登录用新密码';
  } catch (e) { $('pwdMsg').textContent = uiErrText38(e); }
};
async function loadBlocked() {
  const box = $('blockedList'); if (!box) return;
  box.innerHTML = '<div class="preview">加载中…</div>';
  try {
    const r = await api('/api/friends/blocked');
    const list = Array.isArray(r) ? r : (Array.isArray(r && r.data) ? r.data : []); // (v1.15) 形状防御：旧版非数组直接 list.map 抛错、整块空白
    box.innerHTML = list.map(b => `
    <div class="list-item"><img class="avatar" src="${avatarUrl(b.avatar, b.username)}">
      <div class="grow"><div class="name">${esc(b.username)}</div></div>
      <button class="ghost small" onclick="unblock(${Number(b.blocked_id) || 0})">解除拉黑</button></div>`).join('') || '<div class="empty-tip">还没有拉黑任何人</div>';
  } catch (e) {
    box.innerHTML = '<div class="empty-tip">拉黑列表加载失败 <button class="ghost small" onclick="loadBlocked()">重试</button></div>';
  }
}
async function unblock(uid) {
  await api('/api/friends/unblock', { method: 'POST', body: { userId: uid } });
  loadBlocked(); toast('已解除拉黑');
}

/* ================= 微信式改版辅助（顶栏 + / 通讯录入口 / 设置搜索） ================= */
function openPlusMenuWx() {
  const b = $('btnPlus24');
  if (b) { b.click(); return; }
  if (typeof openAddFriend24 === 'function') { openAddFriend24(); return; }
  openTools();
}
function openDiscoverVideo() {
  if (typeof window.openKuaishuai === 'function') { window.openKuaishuai(); return; }
  /* fix1297 bundle未就绪触发紧急加载并重放,不再只toast干等 */
  if (window.__xcMarkFeatures) { toast('短视频加载中…'); window.__xcMarkFeatures(true).then(() => { if (typeof window.openKuaishuai === 'function') window.openKuaishuai(); }); return; }
  if (typeof toast === 'function') toast('短视频加载中，请稍后再点一次');
}
function openGroupListWx() {
  openModal(`<h3>我的群聊</h3>
    <div class="search-result">${myGroups.map(g => `
      <div class="list-item" onclick="closeModal(); openChat('group', ${g.id})">
        <img class="avatar" src="${avatarUrl(g.avatar, g.name)}">
        <div class="grow"><div class="name">${esc(g.name)}</div><div class="preview">${g.member_count} 人 · 我是${g.my_role === 'owner' ? '群主' : g.my_role === 'admin' ? '管理员' : '成员'}</div></div>
      </div>`).join('') || '<div class="preview">暂无群聊</div>'}</div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
}
function openTagManagerWx() {
  openModal(`<h3>标签（好友分组）</h3>
    <div class="search-result">${friendsData.groups.map(g => {
      const n = friendsData.friends.filter(f => f.group_id === g.id).length;
      return `<div class="list-item"><div class="grow"><div class="name">${esc(g.name)}</div><div class="preview">${n} 位好友</div></div>
        <button class="ghost small" onclick="renameFriendGroup(${g.id})">改名</button>
        <button class="ghost small" onclick="deleteFriendGroup(${g.id})">删除</button></div>`;
    }).join('') || '<div class="preview">暂无标签，在好友资料里可移动分组</div>'}</div>
    <div class="m-row"><button class="primary" onclick="newFriendGroup()">＋ 新建标签</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
}
function refreshStorageInfo() {
  const el = $('storageInfo'); if (!el) return;
  let bytes = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); bytes += (k.length + (localStorage.getItem(k) || '').length) * 2; } } catch {}
  el.textContent = bytes > 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
}
const _bcEl = $('btnClearCache');
if (_bcEl) _bcEl.onclick = async () => {
  if (!(await uiConfirm('清除本地缓存？主题、置顶等本地设置会重置（账号不会退出）。'))) return;
  const keep = {};
  ['xc_token', 'xc_accounts'].forEach(k => { const v = localStorage.getItem(k); if (v !== null) keep[k] = v; });
  localStorage.clear();
  Object.entries(keep).forEach(([k, v]) => localStorage.setItem(k, v));
  toast('缓存已清除，正在刷新');
  setTimeout(() => location.reload(), 500);
};
const _ssEl = $('setSearch');
if (_ssEl) _ssEl.addEventListener('input', () => {
  const kw = _ssEl.value.trim();
  document.querySelectorAll('#pageSettingsDetail [data-set-group]').forEach(sec => {
    let vis = 0;
    sec.querySelectorAll('.set-line').forEach(r => {
      const hit = !kw || r.textContent.includes(kw);
      r.style.display = hit ? '' : 'none';
      if (hit) vis++;
    });
    sec.style.display = (!kw || vis) ? '' : 'none';
  });
});

/* ================= 启动 ================= */
/* (v1.10) 秒开：界面已由 index.html 首帧脚本按本地令牌定版（有令牌直达主界面、
   会话列表已用缓存渲染），这里不再等网络才进 App。
   - 有缓存 me：立刻 enterApp（等同步脚本接线完成即 DOMContentLoaded，避免补丁层漏接），
     /api/auth/me 后台静默校验：成功更新资料，401 由 api() 登出回登录页，
     网络失败保留缓存会话不踢人（断网也能看本地列表）。
   - 无缓存 me（首次升级/清缓存）：校验通过再 enterApp，期间主界面骨架已可见、无等待屏。
   - 无令牌：直接登录页。 */
function bootShowAuth() {
  window.__xcEntered = false;
  /* 回登录页即清启动缓存，换账号登录不会先闪旧账号的列表/资料 */
  try { ['xc_cache_me_v1', 'xc_cache_convs_v1', 'xc_cache_friends_v1', 'xc_cache_groups_v1'].forEach(k => localStorage.removeItem(k)); } catch {}
  $('appView').classList.add('hidden');
  /* v1.23.11 未登录先看先玩：落地页展示内容，登录后置到关键动作 */
  if (window.xcShowGuest) window.xcShowGuest();
  else $('authView').classList.remove('hidden');
  try { applyLayoutAnim(); } catch {}
  if (window.__xcBootDone) window.__xcBootDone('guest');
}
function xcStartEnterApp() {
  /* 同步脚本（bundle 等补丁层）全部执行完再 enterApp，保证 connectSocket/switchNav
     等包装链完整；界面与缓存列表在此之前已经可见可滚动，不构成等待。 */
  if (document.readyState !== 'complete') {
    document.addEventListener('DOMContentLoaded', () => enterApp(), { once: true });
  } else enterApp();
}
if (token || localStorage.getItem('xc_refresh') || localStorage.getItem('xc_session_hint')) { /* v1.23.19 cookie 会话恢复 */
  const cachedMe = xcCacheGet('xc_cache_me_v1', null);
  const validate = () => api('/api/auth/me').then(u => {
    const wasEntered = window.__xcEntered;
    me = u;
    xcCacheSet('xc_cache_me_v1', u);
    if (wasEntered) renderMe(); else xcStartEnterApp();
  }).catch(e => {
    if (window.__xcEntered) return; // 已用缓存进 App：网络失败/离线不踢回登录页（401 已由 api 登出）
    /* 5.0.8 刷新后登录丢失修复：只有明确 401（登录真失效）才清令牌回登录页；
       网络超时/断网/服务器忙时保留令牌与会话提示，给可点重试，不误登出 */
    if (e && e.localUnauth) { refreshAccess().then(ok => { if (ok && token) validate(); }); return; }
    if (!(e && e.status === 401)) {
      const hint2 = document.getElementById('authHint34');
      if (hint2) { hint2.innerHTML = '网络不稳，登录状态已保留。 <button type="button" class="ghost small" onclick="location.reload()">点这里重试</button>'; hint2.classList.remove('hidden'); }
      bootShowAuth(); return;
    }
    localStorage.removeItem('xc_token'); token = '';
    const hint = document.getElementById('authHint34');
    if (hint) { hint.textContent = '登录状态已失效，请重新登录。若你的账号在注销冷静期内，登录成功即可自动取消注销。'; hint.classList.remove('hidden'); }
    bootShowAuth();
  });
  if (cachedMe && cachedMe.id && token) {
    me = cachedMe;
    xcStartEnterApp();
    validate(); // 后台静默校验，不挡界面
  } else if (cachedMe && cachedMe.id && !token) {
    /* 5.0.55 刷新丢登录根修：网页版 access 只存内存，刷新后 token 为空；
       旧逻辑直接 validate 被本地 401 误判登出并清 hint。先用 cookie 刷新再校验，
       界面先用缓存进 App，刷新失败才回登录页。 */
    me = cachedMe; xcStartEnterApp();
    refreshAccess().then(ok => { if (ok && token) validate(); else if (!window.__xcRefreshNetFail) { localStorage.removeItem('xc_token'); bootShowAuth(); } });
  } else if (token) validate();
  else refreshAccess().then(ok => { if (ok && token) validate();
    else if (window.__xcRefreshNetFail) { /* 5.0.8 网络失败不误登出：保留会话提示，重试即可恢复 */
      const hint3 = document.getElementById('authHint34');
      if (hint3) { hint3.innerHTML = '网络不稳，登录状态已保留。 <button type="button" class="ghost small" onclick="location.reload()">点这里重试</button>'; hint3.classList.remove('hidden'); }
      bootShowAuth();
    } else { localStorage.removeItem('xc_token'); bootShowAuth(); } });
} else {
  bootShowAuth();
}

/* ================= 发现页（小红书风） ================= */
let discTab = 'discover', discPage = 1, discKw = '';
/* (38·AA1/AA3) 发现页卡片只加载封面图、绝不挂 <video>；视频卡按 display 宽高（video_w/video_h，
 * 与 J 项同源：video_renditions 的 probeDims 显示尺寸）定 aspect-ratio，防布局跳动；
 * 无封面的视频卡先放浅色占位，由 IntersectionObserver 懒调 /:id/poster 现抽一帧补上，永不黑卡。 */
const _posterIO38 = ('IntersectionObserver' in window) ? new IntersectionObserver(entries => {
  entries.forEach(en => {
    if (!en.isIntersecting) return;
    const el = en.target; _posterIO38.unobserve(el);
    const mid = Number(el.dataset.posterMid || 0); if (!mid) return;
    api('/api/moments/' + mid + '/poster').then(d => {
      if (!d || !d.poster) return;
      const img = document.createElement('img');
      img.className = 'cover'; img.loading = 'lazy'; img.decoding = 'async'; img.alt = ''; img.src = d.poster;
      img.onerror = () => { img.remove(); };
      el.prepend(img); el.classList.remove('n-cover-ph');
    }).catch(() => {});
  });
}, { rootMargin: '320px' }) : null;
function bindPosterPlaceholders38(root) {
  if (!_posterIO38 || !root) return;
  root.querySelectorAll('[data-poster-mid]:not([data-poster-bound])').forEach(el => { el.dataset.posterBound = '1'; _posterIO38.observe(el); });
}
function noteCardHtml(m) {
  const isVideo = !!(m.videos && m.videos.length);
  const ar = (m.video_w > 0 && m.video_h > 0) ? ` style="aspect-ratio:${m.video_w} / ${m.video_h}"` : '';
  const playBadge = isVideo ? `<span class="n-play" aria-hidden="true">${ic20('play', 18)}</span>` : '';
  const coverHtml = m.cover
    ? `<div class="n-cover"${ar}><img class="cover" loading="lazy" decoding="async" src="${esc(thumbUrlOf(m.cover))}" data-xcarg1="${esc(m.cover)}" onerror="this.onerror=null;this.src=this.dataset.xcarg1" alt="">${playBadge}</div>`
    : (isVideo ? `<div class="n-cover n-cover-ph" data-poster-mid="${m.id}"${ar}>${playBadge}</div>` : '');
  return `<div class="note-card" onclick="openNote(${m.id})">
    ${coverHtml}
    <div class="n-body">
      <div class="n-title">${esc(m.title || m.content.slice(0, 40) || '无标题')}</div>
      ${m.title && m.content ? `<div class="n-text">${esc(m.content)}</div>` : ''}
      ${m.tags && m.tags.length ? `<div class="n-tags">${m.tags.map(t => `<span>#${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="n-foot">
        <img loading="lazy" decoding="async" src="${avatarUrl(m.avatar, m.username)}"><span>${esc(m.username)}</span>
        <span class="like">${m.liked ? ic20('heartFill', 13) : ic20('heart', 13)} ${m.likeCount} · ${ic20('chat', 13)} ${m.commentCount}</span>
      </div>
    </div></div>`;
}
let __discGen = 0, __discBusy = false;
async function loadDiscover(reset = false) {
  const gen = ++__discGen; if (__discBusy && !reset) return; __discBusy = true;
  try {
  if (reset) { discPage = 1; $('noteGrid').innerHTML = ''; }
  const url = discTab === 'discover'
    ? '/api/moments/discover?page=' + discPage + (discKw ? '&keyword=' + encodeURIComponent(discKw) : '')
    : '/api/moments/following?page=' + discPage;
  const list = await api(url);
  /* insertAdjacentHTML 追加：旧写法 innerHTML+= 每翻一页全量重解析已有卡片（图片重载+卡顿） */
  $('noteGrid').insertAdjacentHTML('beforeend', list.map(noteCardHtml).join('') || (discPage === 1 ? '<div class="empty-tip">暂无笔记，去发第一篇作品吧</div>' : ''));
  bindPosterPlaceholders38($('noteGrid'));
  $('discMore').style.display = list.length < 20 ? 'none' : '';
  } catch (e) { if (gen === __discGen) { const unauth = e && (e.status === 401 || e.localUnauth);
    $('noteGrid').innerHTML = '<div class="empty-tip">' + (unauth ? '登录后就能看笔记' : '笔记没加载出来，网络可能不稳')
      + ' <button type="button" class="ghost small" onclick="loadDiscover(true)">点这里重试</button></div>'; } }
  finally { if (gen === __discGen) __discBusy = false; }
}
$('discTabDiscover').onclick = () => { discTab = 'discover'; $('discTabDiscover').classList.add('active'); $('discTabFollowing').classList.remove('active'); loadDiscover(true); };
$('discTabFollowing').onclick = () => { discTab = 'following'; $('discTabFollowing').classList.add('active'); $('discTabDiscover').classList.remove('active'); loadDiscover(true); };
$('discMore').onclick = () => { discPage++; loadDiscover(); };
$('discKw').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  discKw = e.target.value.trim();
  discTab = 'discover';
  $('discTabDiscover').classList.add('active'); $('discTabFollowing').classList.remove('active');
  loadDiscover(true);
});
let __noteGen = 0;
async function openNote(id) {
  const gen = ++__noteGen;
  const m = await api('/api/moments/detail/' + id);
  if (gen !== __noteGen) return;
  const u = await api('/api/auth/users/' + m.user_id).catch(() => null);
  openModal(`<div class="moment-head">
      <img class="avatar" src="${avatarUrl(m.avatar, m.username)}">
      <div style="flex:1"><b>${esc(m.username)}</b><div style="font-size:12px; color:var(--muted)">${fmtTime(m.created_at)}</div></div>
      ${u && m.user_id !== me.id ? `<button class="primary small" onclick="toggleFollow(${m.user_id}, this)">${u.isFollowing ? '已关注' : '＋ 关注'}</button>` : ''}
    </div>
    ${m.title ? `<h3 style="margin:12px 0 6px;">${esc(m.title)}</h3>` : ''}
    <div class="moment-body">${esc(m.content)}</div>
    ${m.tags && m.tags.length ? `<div style="display:flex; gap:5px; flex-wrap:wrap; margin-bottom:8px;">${m.tags.map(t => `<span style="font-size:12.5px; color:var(--accent2);">#${esc(t)}</span>`).join('')}</div>` : ''}
    <div class="note-detail-imgs">${m.images.map(u2 => `<img loading="lazy" src="${esc(u2)}">`).join('')}</div>
    ${m.videos.map(u2 => `<video controls src="${esc(u2)}" style="max-width:100%; border-radius:14px;"></video>`).join('')}
    <div class="moment-actions">
      <button onclick="likeMoment(${m.id}, this)">${m.liked ? ic20('heartFill', 14) : ic20('heart', 14)} ${m.likeCount}</button>
      <button onclick="favMoment(${m.id})">${ic20('star', 13)} 收藏</button>
      ${m.user_id !== me.id ? `<button onclick="closeModal(); showProfile(${m.user_id})">作者主页</button>` : ''}
    </div>
    <div>${m.comments.map(c => `<div class="comment-line"><b>${esc(c.username)}</b>：${esc(c.content)} <span style="color:var(--muted); font-size:12px;">${fmtTime(c.created_at)}</span></div>`).join('')}</div>
    <div class="comment-input-row"><input id="noteComment" placeholder="写评论…"><button class="primary small" onclick="postNoteComment(${m.id})">发送</button></div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
}
async function postNoteComment(id) {
  const v = $('noteComment').value.trim(); if (!v) return;
  await api('/api/moments/' + id + '/comments', { method: 'POST', body: { content: v } });
  openNote(id);
}
async function toggleFollow(uid, btn) {
  const d = await api('/api/follows/' + uid, { method: 'POST' });
  if (btn) btn.textContent = d.following ? '已关注' : '＋ 关注';
  toast(d.following ? '已关注 ⭐' : '已取消关注');
}

/* ================= 聊天背景 ================= */
function applyChatBg() {
  const list = $('msgList');
  const per = currentChat ? localStorage.getItem('xc_bg_' + convKey(currentChat)) : null;
  const bg = per || localStorage.getItem('xc_bg_global') || '';
  list.style.backgroundImage = bg ? `url(${bg})` : '';
}
const _openChatBg = openChat;
openChat = async function (kind, id) {
  await _openChatBg(kind, id);
  applyChatBg();
  refreshE2EEBtn();
  loadPins();
  restoreDraft();
};
$('btnChatBg').onclick = () => {
  if (!currentChat) return;
  openModal(`<h3>聊天背景</h3>
    <p style="font-size:13px; color:var(--muted); line-height:1.7;">给当前会话单独设置背景图，或恢复使用默认背景（在「设置」里可改全局默认背景）。</p>
    <div class="m-row" style="justify-content:flex-start;">
      <label class="primary small">上传背景图<input type="file" id="chatBgFile" accept="image/*" hidden></label>
      <button class="ghost" id="chatBgClear">清除本会话背景</button>
      <button class="ghost" onclick="closeModal()">关闭</button>
    </div>`);
  $('chatBgFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const c = await compressImage(f, 1080);
      const d = await upload('image', c);
      localStorage.setItem('xc_bg_' + convKey(currentChat), d.url);
      applyChatBg(); closeModal(); toast('背景已设置 🖼');
    } catch (err) { toast(err.message); }
  };
  $('chatBgClear').onclick = () => {
    localStorage.removeItem('xc_bg_' + convKey(currentChat));
    applyChatBg(); closeModal();
  };
};
$('globalBgUpload').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const c = await compressImage(f, 1080);
    const d = await upload('image', c);
    localStorage.setItem('xc_bg_global', d.url);
    applyChatBg(); toast('默认聊天背景已设置');
  } catch (err) { toast(err.message); }
  e.target.value = '';
};
$('btnClearGlobalBg').onclick = () => { localStorage.removeItem('xc_bg_global'); applyChatBg(); toast('已清除默认背景'); };

/* ================= 设置：小聊号 / 主题 ================= */
$('btnCustomId').onclick = async () => {
  try {
    const d = await api('/api/auth/custom-id', { method: 'PUT', body: { customId: $('setCustomId').value.trim() } });
    me.custom_id = d.custom_id;
    $('customIdMsg').textContent = '已保存 ✅ 你的小聊号：' + d.custom_id + '，别人搜这个号就能加你';
  } catch (e) { $('customIdMsg').textContent = uiErrText38(e); }
};
$('setTheme').onchange = () => { localStorage.setItem('xc_theme', $('setTheme').value); applyTheme(); };
$('setGlass').onchange = () => { localStorage.setItem('xc_glass', $('setGlass').checked ? '1' : '0'); applyTheme(); };

/* ================= 本轮扩展：解锁 / 保险箱 / 表情包 / 录音录像 / 投票等 ================= */
/* 兑换邀请码：统一走「兑换邀请码」整页（我的页 / 会员中心 / 设置 / 贷款页都汇到这里） */
window.openInviteRedeem = function () { switchNav('redeem'); };
function redeemShowResult(ok, text) {
  const box = $('redeemResult'); if (!box) return;
  box.className = 'redeem-result ' + (ok ? 'ok' : 'err');
  box.textContent = text;
}
async function doRedeem() {
  const inp = $('redeemInput');
  const code = (inp.value || '').trim();
  if (!code) { redeemShowResult(false, '请先输入邀请码'); inp.focus(); return; }
  const btn = $('redeemGo');
  btn.disabled = true; btn.textContent = '兑换中…';
  try {
    const d = await api('/api/invite/redeem', { method: 'POST', body: { code } });
    redeemShowResult(true, d.msg || '兑换成功 🎉');
    inp.value = '';
    if (typeof refreshUnlocks === 'function') refreshUnlocks();
    if (typeof loadMe === 'function') loadMe();
  } catch (e) {
    if (/邀请码无效/.test(e.message || '')) {
      /* 邀请码体系里没有这个码 → 再试贷款额度码（同一输入框、同一套反馈） */
      try {
        const r = await api('/api/loan/redeem-code', { method: 'POST', body: { code } });
        redeemShowResult(true, r.unlimited ? '🎉 贷款额度已解锁：无限制，去发现页「贷款」就能借了' : '🎉 贷款额度已解锁：最高可借 ¥' + (r.limit_cents / 100).toFixed(2) + '，去发现页「贷款」就能借了');
        inp.value = '';
      } catch (e2) { redeemShowResult(false, e2.message || '邀请码无效，请检查后重试'); }
    } else redeemShowResult(false, e.message || '兑换失败，请重试');
  } finally { btn.disabled = false; btn.textContent = '立即兑换'; }
}
document.addEventListener('DOMContentLoaded', () => {
  const go = $('redeemGo'), inp = $('redeemInput');
  if (go) go.onclick = doRedeem;
  if (inp) inp.addEventListener('keydown', e => { if (e.key === 'Enter') doRedeem(); });
});

/* ================= 添加朋友 / 新的朋友（整页，QQ/微信式链路） ================= */
function friendActionBtn(u) {
  if (u.relation === 'friend') return '<button class="af-state done" disabled>已添加</button>';
  if (u.relation === 'pending') return '<button class="af-state wait" disabled>等待验证</button>';
  if (u.relation === 'incoming') return `<button class="primary small" onclick="switchNav('newfriends')">去处理</button>`;
  return `<button class="primary small" data-af-add="${u.id}" onclick="sendFriendApply(${u.id}, this)">添加</button>`;
}
function renderAfResults(users, kw) {
  const box = $('afPageResult'); if (!box) return;
  /* 搜到自己：明确反馈，不给添加按钮 */
  if (me && (kw === String(me.id) || kw === me.account || (me.custom_id && kw === me.custom_id) || kw === me.username)) {
    box.innerHTML = `<div class="af-self">这是你自己的账号，不用加自己为好友 😄</div>` +
      ((users && users.length) ? '<div class="group-head">其他结果</div>' + users.map(afRowHtml).join('') : '');
    return;
  }
  if (!users || !users.length) { box.innerHTML = '<div class="empty-tip">没有找到这个用户，检查一下账号 / 小聊号 / 数字ID 有没有输错</div>'; return; }
  box.innerHTML = '<div class="group-head">搜索结果</div>' + users.map(afRowHtml).join('');
}
function afRowHtml(u) {
  return `<div class="list-item af-row"><img class="avatar" src="${avatarUrl(u.avatar, u.username)}" onclick="showProfile(${u.id})">
    <div class="grow"><div class="name">${esc(u.username)}${roleBadge(u.role)}</div>
    <div class="preview">${u.custom_id ? '小聊号 ' + esc(u.custom_id) + ' · ' : ''}数字ID ${u.id}${u.signature ? ' · ' + esc(u.signature) : ''}</div></div>
    ${friendActionBtn(u)}</div>`;
}
async function searchAddFriend() {
  const kw = $('afPageKw').value.trim();
  if (!kw) return;
  const box = $('afPageResult');
  box.innerHTML = '<div class="empty-tip">搜索中…</div>';
  const users = await api('/api/friends/search?keyword=' + encodeURIComponent(kw)).catch(() => []);
  renderAfResults(users, kw);
}
/* 发送好友申请：应用内弹窗填验证消息 → 发送 → 按钮变「等待验证」 */
async function sendFriendApply(uid, btn) {
  const msg = await uiPrompt('发送好友申请', { def: '你好，我是 ' + (me ? me.username : ''), placeholder: '填写验证消息（可留空）', okText: '发送申请' });
  if (msg === null) return;
  try {
    await api('/api/friends/request', { method: 'POST', body: { toId: uid, message: msg } });
    toast('申请已发送，等对方通过');
    document.querySelectorAll(`[data-af-add="${uid}"]`).forEach(b => {
      b.outerHTML = '<button class="af-state wait" disabled>等待验证</button>';
    });
  } catch (e) { toast(uiErrText38(e)); }
}
/* 兼容旧入口：搜索结果/资料卡等处的加好友统一走新流程 */
async function addFriend(uid) { return sendFriendApply(uid); }
/* 新的朋友页：收到的申请（待处理在前，带留言与时间；已处理显示状态） */
async function renderNewFriendsPage() {
  const box = $('nfList'); if (!box) return;
  const list = await loadRequests().catch(() => []);
  const hint = $('afReqHint');
  const pend = (list || []).filter(r => r.status === 'pending').length;
  if (hint) hint.textContent = pend ? pend + ' 条待处理' : '';
  box.innerHTML = (list || []).map(r => `
    <div class="list-item af-row"><img class="avatar" src="${avatarUrl(r.avatar, r.username)}" onclick="showProfile(${r.from_id})">
      <div class="grow"><div class="name">${esc(r.username)}${roleBadge(r.role)}</div>
      <div class="preview">${r.message ? '留言：' + esc(r.message) + ' · ' : ''}${fmtTime(r.created_at)}</div></div>
      ${r.status === 'pending'
        ? `<span class="nf-btns"><button class="primary small" onclick="handleRequest(${r.id}, 'accept')">接受</button><button class="ghost small" onclick="handleRequest(${r.id}, 'reject')">拒绝</button></span>`
        : `<span class="af-state ${r.status === 'accepted' ? 'done' : 'wait'}">${r.status === 'accepted' ? '已添加' : '已拒绝'}</span>`}
    </div>`).join('') || '<div class="empty-tip">还没有人加你，去「添加朋友」主动认识新朋友吧</div>';
}
document.addEventListener('DOMContentLoaded', () => {
  const go = $('afPageGo'), kw = $('afPageKw');
  if (go) go.onclick = searchAddFriend;
  if (kw) kw.addEventListener('keydown', e => { if (e.key === 'Enter') searchAddFriend(); });
});
async function refreshUnlocks() {
  try {
    const d = await api('/api/invite/features');
    myUnlocks = d.unlocked || [];
    $('vaultLockBadge').innerHTML = myUnlocks.includes('vault') ? '' : ic20('lock', 12);
  } catch {}
}
/* 带小锁的功能入口：未解锁先弹邀请码框 */
async function requireUnlock(feature, featureName) {
  if (myUnlocks.includes(feature)) return true;
  return new Promise(resolve => {
    openModal(`<div style="text-align:center; padding:8px 0 2px;">
      <div style="font-size:52px;">🔒</div>
      <h3 style="margin:8px 0 6px;">「${featureName}」已锁定</h3>
      <p style="color:var(--muted); font-size:13.5px; line-height:1.7;">这个功能需要邀请码解锁。<br>邀请码由管理员在后台生成，数字、字母都可以。</p>
      <input id="inviteCodeInput" placeholder="输入邀请码" style="width:100%; text-align:center; font-size:17px; letter-spacing:2px; margin:14px 0 6px;">
      <div id="inviteMsg" class="msg"></div>
      <div class="m-row" style="justify-content:center;">
        <button class="ghost" id="inviteCancel">取消</button>
        <button class="primary" id="inviteGo">🔓 解锁</button>
      </div></div>`);
    $('inviteCancel').onclick = () => { closeModal(); resolve(false); };
    $('inviteGo').onclick = async () => {
      try {
        const d = await api('/api/invite/redeem', { method: 'POST', body: { code: $('inviteCodeInput').value.trim(), feature } });
        await refreshUnlocks();
        toast(d.msg || '解锁成功 🎉');
        closeModal(); resolve(true);
      } catch (e) { $('inviteMsg').textContent = uiErrText38(e); }
    };
  });
}

/* ---------- 保险箱 ---------- */
let vaultToken = sessionStorage.getItem('xc_vault_token') || '';
async function vaultApi(path, opts = {}) {
  const r = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Vault-Token': vaultToken, ...(opts.headers || {}) },
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.msg || '保险箱请求失败');
  return d;
}
async function loadVault() {
  const body = $('vaultBody');
  if (!myUnlocks.includes('vault')) {
    body.innerHTML = `<div class="checkin-card"><div style="font-size:54px;">🔒</div>
      <div class="checkin-big">保险箱已锁定</div>
      <p style="color:var(--muted); margin-bottom:14px;">专藏图片、视频和重要聊天记录，需要邀请码解锁，并设专属密码。</p>
      <button class="primary" onclick="unlockVaultFlow()">输入邀请码解锁</button></div>`;
    return;
  }
  const st = await api('/api/vault/status');
  if (!st.hasPin && !st.hasPattern) return renderVaultSetup(body);
  if (!vaultToken) return renderVaultVerify(body, st);
  renderVaultItems(body);
}
async function unlockVaultFlow() { if (await requireUnlock('vault', '保险箱')) loadVault(); }
function renderVaultSetup(body) {
  body.innerHTML = `<div class="checkin-card" style="text-align:left;">
    <div class="checkin-big" style="text-align:center;">🛠 先给保险箱设密码</div>
    <p style="color:var(--muted); text-align:center; margin-bottom:14px;">两种方式至少设一种，之后每次打开保险箱都要验证。</p>
    <label style="font-weight:600; font-size:13px;">数字密码（4 位或 6 位）</label>
    <input id="vaultPinNew" inputmode="numeric" maxlength="6" placeholder="如 2580 或 520888" style="width:100%; margin:7px 0 13px;">
    <label style="font-weight:600; font-size:13px;">手势图案（滑动连接九宫格，可稍后在下方补设）</label>
    <div id="vaultPatternNew" style="margin:9px 0;"></div>
    <div id="vaultSetupMsg" class="msg"></div>
    <button class="primary" id="vaultSetupGo" style="width:100%;">保存并打开保险箱</button></div>`;
  let patternVal = '';
  mountPatternPad($('vaultPatternNew'), v => { patternVal = v; });
  $('vaultSetupGo').onclick = async () => {
    const pin = $('vaultPinNew').value.trim();
    const bodyData = {};
    if (pin) bodyData.pin = pin;
    if (patternVal) bodyData.pattern = patternVal;
    if (!pin && !patternVal) { $('vaultSetupMsg').textContent = '密码和手势至少设一个'; return; }
    try {
      await api('/api/vault/setup', { method: 'POST', body: bodyData });
      const v = await api('/api/vault/verify', { method: 'POST', body: { pin: pin || undefined, pattern: patternVal || undefined } });
      vaultToken = v.vaultToken; sessionStorage.setItem('xc_vault_token', vaultToken);
      loadVault();
    } catch (e) { $('vaultSetupMsg').textContent = uiErrText38(e); }
  };
}
function renderVaultVerify(body, st) {
  body.innerHTML = `<div class="checkin-card">
    <div style="font-size:50px;">🔐</div>
    <div class="checkin-big">保险箱已上锁</div>
    <p style="color:var(--muted); margin-bottom:12px;">${st.hasPin ? '输入数字密码' : ''}${st.hasPin && st.hasPattern ? '，或' : ''}${st.hasPattern ? '滑动手势图案' : ''}打开</p>
    ${st.hasPin ? `<input id="vaultPinIn" inputmode="numeric" maxlength="6" placeholder="4 位或 6 位密码" style="text-align:center; font-size:18px; letter-spacing:6px;"><br>
    <button class="primary" id="vaultPinGo" style="margin-top:10px;">用密码打开</button>` : ''}
    ${st.hasPattern ? `<div id="vaultPatternIn" style="margin-top:14px;"></div>` : ''}
    <div id="vaultVerifyMsg" class="msg"></div></div>`;
  const tryVerify = async data => {
    try {
      const v = await api('/api/vault/verify', { method: 'POST', body: data });
      vaultToken = v.vaultToken; sessionStorage.setItem('xc_vault_token', vaultToken);
      loadVault();
    } catch (e) { $('vaultVerifyMsg').textContent = uiErrText38(e); }
  };
  if (st.hasPin) $('vaultPinGo').onclick = () => tryVerify({ pin: $('vaultPinIn').value.trim() });
  if (st.hasPattern) mountPatternPad($('vaultPatternIn'), v => { if (v.length >= 4) tryVerify({ pattern: v }); });
}
async function renderVaultItems(body) {
  let items;
  try { items = await vaultApi('/api/vault/items'); }
  catch (e) { vaultToken = ''; sessionStorage.removeItem('xc_vault_token'); loadVault(); return; }
  body.innerHTML = `
    <div class="publish-box" style="display:flex; gap:9px; align-items:center; flex-wrap:wrap;">
      <b>共 ${items.length} 件藏品</b>
      <label class="ghost small">＋ 存图片<input type="file" id="vaultAddImg" accept="image/*" hidden></label>
      <label class="ghost small">＋ 存视频<input type="file" id="vaultAddVideo" accept="video/*" hidden></label>
      <button class="ghost small" id="vaultLockNow" style="margin-left:auto;">🔒 立即上锁</button>
    </div>
    <div class="photo-grid">${items.map(it => `
      <div class="photo-card">
        ${it.kind === 'image' ? `<img loading="lazy" src="${esc(it.url)}" data-xcarg1="${esc(it.url)}" onclick="openLightbox(this.dataset.xcarg1)">`
          : it.kind === 'video' ? `<video controls playsinline preload="metadata" src="${esc(it.url)}" style="width:100%; aspect-ratio:1; object-fit:cover; border-radius:12px;"></video>`
          : `<div style="aspect-ratio:1; background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:10px; font-size:12.5px; overflow:hidden;">${esc((JSON.parse(it.snapshot || '{}').content || '聊天记录').slice(0, 90))}</div>`}
        <div class="p-bar"><span>${fmtTime(it.created_at)}</span><button onclick="vaultDelete(${it.id})">删除</button></div>
      </div>`).join('') || '<div class="empty-tip">保险箱还是空的，去聊天里把消息「存保险箱」，或在这里直接存图/视频</div>'}
    </div>`;
  $('vaultLockNow').onclick = () => { vaultToken = ''; sessionStorage.removeItem('xc_vault_token'); loadVault(); };
  $('vaultAddImg').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const c = await compressByTier(f); const d = await upload('image', c);
    await vaultApi('/api/vault/items', { method: 'POST', body: JSON.stringify({ kind: 'image', url: d.url }) });
    loadVault();
  };
  $('vaultAddVideo').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const d = await upload('video', f);
    await vaultApi('/api/vault/items', { method: 'POST', body: JSON.stringify({ kind: 'video', url: d.url }) });
    loadVault();
  };
}
async function vaultDelete(id) {
  if (!await uiConfirm('从保险箱删除这件藏品？')) return;
  await vaultApi('/api/vault/items/' + id, { method: 'DELETE' });
  loadVault();
}
async function vaultStoreMessage(m) {
  if (!myUnlocks.includes('vault')) { if (!(await requireUnlock('vault', '保险箱'))) return; }
  if (!vaultToken) { toast('先去保险箱页验证一次密码，再回来存'); switchNav('vault'); return; }
  try {
    const kind = m.type === 'image' ? 'image' : m.type === 'video' ? 'video' : 'message';
    await vaultApi('/api/vault/items', {
      method: 'POST',
      body: JSON.stringify({ kind, url: kind === 'message' ? '' : m.content, snapshot: JSON.stringify({ type: m.type, content: m.type === 'text' ? m.content : '[' + m.type + ']', from: m.from_id, at: m.created_at }) }),
    });
    toast('已存入保险箱 🔐');
  } catch (e) { toast(uiErrText38(e)); }
}
/* 九宫格手势垫：滑动连点，回调点位序号串（如 0125） */
function mountPatternPad(container, onDone) {
  container.innerHTML = `<div class="pattern-pad">${[0,1,2,3,4,5,6,7,8].map(i => `<div class="p-dot" data-i="${i}"></div>`).join('')}</div>
    <div style="text-align:center; font-size:12px; color:var(--muted); margin-top:5px;">按住并滑动连接至少 4 个点</div>`;
  const pad = container.querySelector('.pattern-pad');
  let drawing = false, seq = [];
  const pick = (x, y) => {
    const dots = pad.querySelectorAll('.p-dot');
    dots.forEach(d => {
      const r = d.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const i = Number(d.dataset.i);
      if (Math.hypot(x - cx, y - cy) < r.width * 0.62 && !seq.includes(i)) { seq.push(i); d.classList.add('on'); }
    });
  };
  const start = e => { drawing = true; seq = []; pad.querySelectorAll('.p-dot').forEach(d => d.classList.remove('on')); const t = e.touches ? e.touches[0] : e; pick(t.clientX, t.clientY); };
  const move = e => { if (!drawing) return; e.preventDefault(); const t = e.touches ? e.touches[0] : e; pick(t.clientX, t.clientY); };
  const end = () => { if (!drawing) return; drawing = false; if (seq.length) onDone(seq.join('')); };
  pad.addEventListener('mousedown', start); pad.addEventListener('mousemove', move); window.addEventListener('mouseup', end);
  pad.addEventListener('touchstart', start, { passive: false }); pad.addEventListener('touchmove', move, { passive: false }); pad.addEventListener('touchend', end);
}

/* ---------- 表情面板（微信风：搜索 + 最近 + emoji + 表情包 + 颜文字） ---------- */
const KAOMOJI = ['(≧▽≦)', '(๑•̀ㅂ•́)و✧', '(｡♥‿♥｡)', '(╥﹏╥)', '(￣▽￣)', '(¬_¬)', '(⊙_⊙)', '¯\\_(ツ)_/¯', '(づ｡◕‿‿◕｡)づ', '(*/ω＼*)', '(╯°□°)╯︵ ┻━┻', '┬─┬ノ( º _ ºノ)', '(ฅ´ω`ฅ)', '(=^-ω-^=)', '٩(๑•̀ω•́๑)۶', '(´･_･`)', '(oﾟvﾟ)ノ', '(*￣3￣)╭', '( •̀ ω •́ )✧', 'QAQ', 'Orz', '(/≧▽≦)/'];
let stkTab = 'recent';
function recentStickers() { try { return JSON.parse(localStorage.getItem('xc_recent_stk') || '[]'); } catch { return []; } }
function pushRecent(kind, val) {
  let r = recentStickers().filter(x => x.v !== val);
  r.unshift({ k: kind, v: val });
  localStorage.setItem('xc_recent_stk', JSON.stringify(r.slice(0, 24)));
}
function openStickerPanel() { $('emojiPanel').classList.remove('hidden'); renderStickerPanel(); }
async function renderStickerPanel(kw = '') {
  const panel = $('emojiPanel');
  let body = '';
  if (kw) {
    const hit = EMOJI_LIB.filter(x => x[1].includes(kw) || x[0] === kw);
    body = `<div class="stk-grid-emoji">${hit.map(x => `<button data-xcarg1="${esc(x[0])}" onclick="pickEmoji(this.dataset.xcarg1)">${x[0]}</button>`).join('') || '<div style="grid-column:1/-1; color:var(--muted); font-size:13px; padding:8px;">没找到，换个词试试（如：笑、哭、爱、钱）</div>'}</div>`;
  } else if (stkTab === 'recent') {
    const r = recentStickers();
    body = r.length ? `<div class="stk-grid-pack">${r.map(x => x.k === 'img'
      ? `<div class="stk-tile" data-xcarg1="${esc(x.v)}" onclick="sendSticker(this.dataset.xcarg1)"><img loading="lazy" src="${esc(x.v)}"></div>`
      : `<div class="stk-tile" style="font-size:30px;" data-xcarg1="${esc(x.v)}" onclick="pickEmoji(this.dataset.xcarg1)">${x.v}</div>`).join('')}</div>`
      : '<div style="color:var(--muted); font-size:13px; padding:10px;">最近用过的表情会出现在这里</div>';
  } else if (stkTab === 'emoji') {
    body = `<div class="stk-grid-emoji">${EMOJI_LIB.map(x => `<button data-xcarg1="${esc(x[0])}" onclick="pickEmoji(this.dataset.xcarg1)">${x[0]}</button>`).join('')}</div>`;
  } else if (stkTab === 'kao') {
    body = `<div class="stk-grid-emoji stk-kao" style="grid-template-columns:repeat(3, 1fr);">${KAOMOJI.map(k => `<button onclick="pickKao(this)">${esc(k)}</button>`).join('')}</div>`;
  } else if (stkTab === 'pack') {
    const list = await api('/api/stickers').catch(() => []);
    body = `<div class="stk-grid-pack">
      <label class="stk-tile add">＋<input type="file" id="stickerAdd" accept="image/*" hidden></label>
      ${list.map(s => `<div class="stk-tile" data-xcarg1="${esc(s.url)}" onclick="sendSticker(this.dataset.xcarg1)" oncontextmenu="event.preventDefault(); delSticker(${s.id})"><img loading="lazy" src="${esc(s.url)}"></div>`).join('')}
      </div>${list.length ? '' : '<div style="color:var(--muted); font-size:12.5px; padding:8px 2px;">点＋添加你自己的表情包（微信里存的图也能传），长按/右键可删除</div>'}`;
  }
  panel.innerHTML = `
    <div class="stk-search"><input id="stkKw" placeholder="搜索表情，如：笑 / 哭 / 红包" value="${esc(kw)}"></div>
    <div class="stk-body">${body}</div>
    <div class="stk-tabs">
      <button data-t="recent" class="${stkTab === 'recent' && !kw ? 'active' : ''}" title="最近使用">🕐</button>
      <button data-t="emoji" class="${stkTab === 'emoji' && !kw ? 'active' : ''}" title="Emoji">😊</button>
      <button data-t="pack" class="${stkTab === 'pack' && !kw ? 'active' : ''}" title="我的表情包">🧸</button>
      <button data-t="kao" class="${stkTab === 'kao' && !kw ? 'active' : ''}" title="颜文字">^_^</button>
    </div>`;
  $('stkKw').oninput = e => renderStickerPanel(e.target.value.trim());
  panel.querySelectorAll('.stk-tabs button').forEach(b => b.onclick = () => { stkTab = b.dataset.t; renderStickerPanel(); });
  const add = $('stickerAdd');
  if (add) add.onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const c = f.type === 'image/gif' ? f : await compressImage(f, 400, 0.9);
    const d = await upload('image', c);
    await api('/api/stickers', { method: 'POST', body: { url: d.url } });
    toast('表情包已添加 🧸');
    renderStickerPanel();
  };
  const kwInput = $('stkKw');
  if (kw && kwInput) { kwInput.focus(); kwInput.setSelectionRange(kw.length, kw.length); }
}
function pickEmoji(e) { pushRecent('emoji', e); $('msgInput').value += e; $('msgInput').focus(); }
function pickKao(btn) { $('msgInput').value += btn.textContent; $('msgInput').focus(); }
function sendSticker(url) { pushRecent('img', url); sendPayload({ type: 'sticker', content: url }); $('emojiPanel').classList.add('hidden'); }
async function delSticker(id) { if (!await uiConfirm('删除这个表情包？')) return; await api('/api/stickers/' + id, { method: 'DELETE' }); renderStickerPanel(); }

/* ---------- 语音消息 & 录制视频 ---------- */
let mediaRec = null, recChunks = [], recStream = null;
async function startRecording(kind) {
  try {
    recStream = kind === 'audio' ? await navigator.mediaDevices.getUserMedia({ audio: true })
      : (window.xcCam ? await window.xcCam.open({ facing: 'user', audio: true, width: 1280, height: 720 })
        : await navigator.mediaDevices.getUserMedia({ audio: true, video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 720 }, advanced: [{ zoom: 1 }] } }));
  } catch { toast('需要麦克风/摄像头权限才能录制'); return; }
  recChunks = [];
  const opts = kind === 'audio' ? { audioBitsPerSecond: 64000 } : { audioBitsPerSecond: 64000, videoBitsPerSecond: me && me.vip ? 2500000 : 900000, mimeType: 'video/webm' };
  try { mediaRec = new MediaRecorder(recStream, opts); } catch { mediaRec = new MediaRecorder(recStream); }
  mediaRec.ondataavailable = e => { if (e.data.size) recChunks.push(e.data); };
  mediaRec.onstop = async () => {
    recStream.getTracks().forEach(t => t.stop());
    const blob = new Blob(recChunks, { type: kind === 'audio' ? 'audio/webm' : 'video/webm' });
    try {
      if (kind === 'audio') {
        const d = await upload('file', new File([blob], 'voice.webm', { type: 'audio/webm' }));
        sendPayload({ type: 'audio', content: d.url });
      } else {
        await sendVideoFile(new File([blob], 'record.webm', { type: 'video/webm' }));
      }
    } catch (e) { toast(uiErrText38(e)); }
    closeModal();
  };
  mediaRec.start();
  let sec = 0;
  openModal(`<div style="text-align:center;">
    <div style="font-size:44px;">${kind === 'audio' ? '🎤' : '📹'}</div>
    <h3>${kind === 'audio' ? '正在录音' : '正在录像'} <span id="recSec">0</span>s</h3>
    ${kind === 'video' ? '<video id="recPreview" autoplay muted playsinline style="width:100%; border-radius:14px; margin:8px 0;"></video>' : ''}
    <p style="color:var(--muted); font-size:12.5px;">${kind === 'video' ? (me && me.vip ? 'VIP 码率 2.5Mbps' : '普通码率 0.9Mbps（VIP 更清晰）') + ' · 最长 60 秒' : '松开或点停止发送'}</p>
    <div class="m-row" style="justify-content:center;"><button class="primary" id="recStop">⏹ 停止并发送</button></div></div>`);
  if (kind === 'video') $('recPreview').srcObject = recStream;
  const timer = setInterval(() => {
    sec++;
    const el = $('recSec'); if (!el) { clearInterval(timer); return; }
    el.textContent = sec;
    if (sec >= 60 && mediaRec && mediaRec.state === 'recording') { clearInterval(timer); mediaRec.stop(); }
  }, 1000);
  $('recStop').onclick = () => { clearInterval(timer); if (mediaRec && mediaRec.state === 'recording') mediaRec.stop(); };
}
/* (13) btnVoice 改为语音/文字模式切换钮，由 features36 接管；旧的「点开录音弹窗」绑定与长按录音互相冲突，已移除 */
$('btnRecordVideo').onclick = () => startRecording('video');

/* ---------- 消息置顶栏 ---------- */
async function loadPins() {
  const bar = $('pinBar');
  if (!currentChat) { bar.classList.add('hidden'); return; }
  try {
    const pins = await api(`/api/pins?scope=${currentChat.kind}&scopeId=${currentChat.id}`);
    if (!pins.length) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    bar.innerHTML = '📌 置顶：' + pins.map(p => `<span>${esc(p.type === 'text' ? ((p.content || '').startsWith('E2EE1:') ? '[加密消息]' : p.content.slice(0, 40)) : '[' + p.type + ']')}</span>`).join(' · ') +
      ` <button onclick="unpinFirst()">取消第一条</button>`;
    bar._first = pins[0];
  } catch { bar.classList.add('hidden'); }
}
async function unpinFirst() {
  const p = $('pinBar')._first; if (!p) return;
  try {
    await api('/api/pins', { method: 'DELETE', body: { scope: currentChat.kind, scopeId: currentChat.id, messageId: p.message_id } });
    loadPins();
  } catch (e) { toast(e.message || '取消置顶失败'); }
}

/* ---------- 草稿 / 导出 / 全局搜记录 ---------- */
$('msgInput').addEventListener('input', () => {
  if (currentChat) localStorage.setItem('xc_draft_' + convKey(currentChat), $('msgInput').value);
});
function restoreDraft() {
  if (!currentChat) return;
  const key = convKey(currentChat);
  const v = localStorage.getItem('xc_draft_' + key) || '';
  if (v && window.draftTombHit38(key, v)) { localStorage.removeItem('xc_draft_' + key); $('msgInput').value = ''; return; } // (38·R) 已发送文本绝不回填
  $('msgInput').value = v;
}
async function exportChat() {
  if (!currentChat) return;
  let page = 1, all = [];
  while (page <= 20) {
    const d = await api(`/api/messages/${currentChat.kind}/${currentChat.id}?page=${page}`);
    const list = d.messages || d || [];
    if (!list.length) break;
    all = list.concat(all);
    if (list.length < 50) break;
    page++;
  }
  const text = all.map(m => `[${new Date(m.created_at).toLocaleString('zh-CN')}] ${m.from_name || m.from_id}: ${m.recalled ? '(已撤回)' : m.type === 'text' ? ((m.content || '').startsWith('E2EE1:') ? '[加密消息]' : m.content) : '[' + m.type + ']'}`).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = '小聊-聊天记录.txt';
  a.click();
  toast('已导出聊天记录');
}

/* ---------- 通知与声音 ---------- */
let audioCtx = null;
function notifyNew(title, bodyText) {
  if (localStorage.getItem('xc_sound') === '1') {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.connect(g); g.connect(audioCtx.destination);
      o.frequency.value = 880; g.gain.setValueAtTime(0.08, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);
      o.start(); o.stop(audioCtx.currentTime + 0.36);
    } catch {}
  }
  if (document.hidden && !xcInNativeApp() && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification(title, { body: bodyText }); } catch {}
  }
  if (document.hidden && navigator.vibrate) navigator.vibrate(60);
}

/* ---------- 外观设置：字号 / 气泡 / 自动主题 ---------- */
function applyAppearance() {
  const fs = localStorage.getItem('xc_font') || 'm';
  document.documentElement.style.fontSize = fs === 's' ? '13px' : fs === 'l' ? '16.5px' : '14.5px';
  document.body.classList.toggle('bubbles-square', localStorage.getItem('xc_bubble') === 'square');
  document.body.classList.toggle('bubbles-soft', localStorage.getItem('xc_bubble') === 'soft');
  const s = $('setFontSize'); if (s) s.value = fs;
  const b = $('setBubbleStyle'); if (b) b.value = localStorage.getItem('xc_bubble') || 'round';
  const snd = $('setSound'); if (snd) snd.checked = localStorage.getItem('xc_sound') === '1';
  const at = $('setAutoTheme'); if (at) at.checked = localStorage.getItem('xc_auto_theme') === '1';
}
function autoThemeTick() {
  if (localStorage.getItem('xc_auto_theme') !== '1') return;
  const h = new Date().getHours();
  const want = (h >= 19 || h < 7) ? 'dark' : 'light';
  if ((localStorage.getItem('xc_theme') || 'light') !== want) { localStorage.setItem('xc_theme', want); applyTheme(); }
}
setInterval(autoThemeTick, 60000);

/* v1.18.9 活动中心：站长公告 + 热门动态（此前发现页「活动」只是跳动态页改名） */
window.openActivity1189 = async () => {
  openModal('<h3>活动</h3><div class="empty-tip">正在加载…</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
  const [ann, hot] = await Promise.all([
    api('/api/announcements/latest').catch(() => null),
    api('/api/moments/hot').catch(() => null),
  ]);
  const a = ann && ann.announcement ? ann.announcement : (ann && ann.content ? ann : null);
  const items = (hot && (hot.items || hot.moments || hot.list)) || (Array.isArray(hot) ? hot : []);
  openModal(`<h3>活动</h3>
    ${a ? `<div class="board-item"><b>站长公告</b><div style="margin-top:6px;line-height:1.7">${esc(a.content || '')}</div></div>` : '<div class="empty-tip">暂无进行中的公告活动</div>'}
    <h4 style="margin:14px 0 6px">热门话题</h4>
    ${items.slice(0, 10).map(m => `<div class="board-item" onclick="closeModal();switchNav('moments')" style="cursor:pointer"><b>#${esc(m.tag || '')}</b><div class="b-meta">热度 ${esc(String(m.score || 0))}</div></div>`).join('') || '<div class="empty-tip">暂无热门话题</div>'}
    <div class="m-row"><button class="primary" onclick="closeModal();switchNav('moments')">去动态广场</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
};
/* ---------- 公告横幅 ---------- */
async function loadAnnouncement() {
  try {
    const d = await api('/api/announcements/latest');
    const a = d && d.announcement ? d.announcement : (d && d.content ? d : null);
    if (a && String(localStorage.getItem('xc_ann_dismissed') || '') !== String(a.id)) {
      $('announceText').textContent = '📢 ' + a.content;
      $('announceBanner').classList.remove('hidden');
      $('announceClose').onclick = () => { localStorage.setItem('xc_ann_dismissed', a.id); $('announceBanner').classList.add('hidden'); api('/api/announcements/' + a.id + '/dismiss', { method: 'POST', body: {} }).catch(() => {}); };
    }
    if (d && d.welcome && !sessionStorage.getItem('xc_welcomed')) {
      sessionStorage.setItem('xc_welcomed', '1');
      setTimeout(() => toast('👋 ' + d.welcome), 800);
    }
    return d; /* (v1.16.4) 供下方置顶公告包装复用，不再同接口拉第二遍 */
  } catch {}
}

/* ---------- 图片灯箱 ---------- */
function openLightbox(url) {
  openModal(`<img src="${esc(url)}" style="width:100%; border-radius:14px;">
    <div class="m-row"><button class="ghost" data-xcarg1="${esc(url)}" onclick="window.open(this.dataset.xcarg1)">打开原图</button><button class="primary" onclick="closeModal()">关闭</button></div>`);
}

/* ---------- 群投票 UI ---------- */
async function renderPolls(gid, container) {
  const polls = await api('/api/groups/' + gid + '/polls').catch(() => []);
  container.innerHTML = polls.map(p => `
    <div class="fav-card"><b>🗳 ${esc(p.question)}</b>
      ${p.options.map((o, i) => {
        const pct = p.total ? Math.round(p.counts[i] / p.total * 100) : 0;
        return `<div class="poll-opt ${p.myVote === i ? 'mine' : ''}" onclick="votePoll(${gid}, ${p.id}, ${i}, this)">
          <span>${esc(o)}${p.myVote === i ? ' ✓' : ''}</span><span>${p.counts[i]} 票 · ${pct}%</span></div>`;
      }).join('')}
      <div style="font-size:12px; color:var(--muted);">共 ${p.total} 票，点选项即可投票/改票</div>
    </div>`).join('') || '<div class="preview">暂无投票</div>';
}
async function votePoll(gid, pid, idx, el) {
  await api(`/api/groups/${gid}/polls/${pid}/vote`, { method: 'POST', body: { optionIdx: idx } }).catch(e => toast(uiErrText38(e)));
  const box = $('pollBox'); if (box) renderPolls(gid, box);
}
async function createPoll(gid) {
  const question = await uiPrompt('投票问题：'); if (!question) return;
  const raw = await uiPrompt('选项（用逗号分隔，至少 2 个）：'); if (!raw) return;
  const options = raw.split(/[,，]/).map(s => s.trim()).filter(Boolean);
  try {
    await api('/api/groups/' + gid + '/polls', { method: 'POST', body: { question, options } });
    toast('投票已创建 🗳');
    const box = $('pollBox'); if (box) renderPolls(gid, box);
  } catch (e) { toast(uiErrText38(e)); }
}

/* 外观设置接线 */
$('setFontSize').onchange = () => { localStorage.setItem('xc_font', $('setFontSize').value); applyAppearance(); };
$('setBubbleStyle').onchange = () => { localStorage.setItem('xc_bubble', $('setBubbleStyle').value); applyAppearance(); };
$('setSound').onchange = () => localStorage.setItem('xc_sound', $('setSound').checked ? '1' : '0');
$('setAutoTheme').onchange = () => { localStorage.setItem('xc_auto_theme', $('setAutoTheme').checked ? '1' : '0'); autoThemeTick(); };
applyAppearance();

/* 好友备注 / 星标 / 举报用户 */
function friendRemark(uid) { const f = friendsData.friends.find(x => x.friend_id === uid); return f ? f.remark : ''; }
function friendStarred(uid) { const f = friendsData.friends.find(x => x.friend_id === uid); return f ? !!f.starred : false; }
async function editRemark(uid) {
  const v = await uiPrompt('给好友设置备注名：', { def: friendRemark(uid) || '' });
  if (v === null) return;
  await api('/api/friends/' + uid + '/note', { method: 'PUT', body: { remark: v } });
  toast('备注已保存'); loadFriends(); showProfile(uid);
}
async function toggleStar(uid, cur) {
  await api('/api/friends/' + uid + '/note', { method: 'PUT', body: { starred: cur ? 0 : 1 } });
  toast(cur ? '已取消星标' : '已星标 ⭐'); loadFriends(); showProfile(uid);
}
async function reportUser(uid) {
  const reason = await uiPrompt('举报该用户的原因（可选）：');
  if (reason === null) return;
  await api('/api/reports', { method: 'POST', body: { targetType: 'user', targetId: uid, reason } });
  toast('已举报，管理员会处理');
}

/* ================= 本轮扩展二：阅后即焚 / 多选 / 快捷玩法 / 树洞 / 设置 ================= */
async function burnAway(m, row) {
  try { await api('/api/messages/burn', { method: 'POST', body: { kind: currentChat ? currentChat.kind : 'private', id: m.id } }); } catch {}
  if (row && row.isConnected) {
    row.innerHTML = '<div class="system-line">🔥 这条阅后即焚消息已销毁</div>';
    row.className = '';
  }
}
/* 多选 */
const multiSet = new Map();
function enterMulti(m, row) {
  $('multiBar').classList.remove('hidden');
  toggleMulti(m, row);
}
function toggleMulti(m, row) {
  if (multiSet.has(m.id)) { multiSet.delete(m.id); row.style.outline = ''; }
  else { multiSet.set(m.id, m); row.style.outline = '2px solid var(--accent)'; }
  $('multiCount').textContent = '已选 ' + multiSet.size + ' 条';
  row.onclick = () => toggleMulti(m, row);
}
function exitMulti() {
  multiSet.clear();
  $('multiBar').classList.add('hidden');
  document.querySelectorAll('.msg-row').forEach(r => { r.style.outline = ''; r.onclick = null; });
}
async function multiFav() {
  for (const m of multiSet.values()) await api('/api/favorites', { method: 'POST', body: { kind: currentChat.kind, refId: m.id } }).catch(() => {});
  toast('已批量收藏 ⭐'); exitMulti();
}
async function multiVault() {
  for (const m of multiSet.values()) await vaultStoreMessage(m);
  exitMulti();
}
/* (13) 快捷短语栏已按站长口径整排删除（骰子/猜拳/定时发送保留为函数，入口移入加号面板） */
function renderQuickBar() {
  const bar = $('quickBar');
  if (bar) { bar.innerHTML = ''; bar.classList.add('hidden'); }
}
function sendDice() { sendPayload({ type: 'text', content: '🎲 ' + (1 + Math.floor(Math.random() * 6)) }); }
function sendRps() { sendPayload({ type: 'text', content: ['✊ 石头', '✌️ 剪刀', '🖐 布'][Math.floor(Math.random() * 3)] }); }
async function scheduleSend() {
  const v = $('msgInput').value.trim();
  if (!v) return toast('先在输入框写好要定时发送的内容');
  const mins = Number(await uiPrompt('几分钟后发送？', { def: '1' }));
  if (!mins || mins <= 0) return;
  $('msgInput').value = '';
  toast(`已定时 ${mins} 分钟后发送（页面别关）`);
  setTimeout(() => { sendPayload({ type: 'text', content: v }); toast('定时消息已发出 ⏰'); }, mins * 60000);
}
/* 树洞 + 话题 */
$('discTabTreehole').onclick = () => {
  discTab = 'treehole';
  ['discTabDiscover', 'discTabFollowing', 'discTabTreehole'].forEach(id => $(id).classList.toggle('active', id === 'discTabTreehole'));
  loadDiscover(true);
};
const _loadDiscover2 = loadDiscover;
loadDiscover = async function (reset = false) {
  if (discTab === 'treehole') {
    const gen = ++__discGen;
    if (reset) { discPage = 1; $('noteGrid').innerHTML = ''; }
    let list; try { list = await api('/api/treehole?page=' + discPage); } catch { if (gen===__discGen) $('noteGrid').innerHTML='<div class="empty-tip">加载失败，请重试</div>'; return; }
    if (gen !== __discGen || discTab !== 'treehole') return;
    $('noteGrid').innerHTML += list.map(noteCardHtml).join('') || (discPage === 1 ? '<div class="empty-tip">树洞还很安静，来匿名说点心里话吧</div>' : '');
    $('discMore').style.display = list.length < 20 ? 'none' : '';
    $('tagStrip').innerHTML = '';
    return;
  }
  ['discTabDiscover', 'discTabFollowing'].forEach(id => $(id).classList.toggle('active', discTab === (id === 'discTabDiscover' ? 'discover' : 'following')));
  await _loadDiscover2(reset);
  if (reset && discTab === 'discover') {
    const tags = await api('/api/moments/tags').catch(() => []);
    $('tagStrip').innerHTML = tags.map(t => `<button class="ghost small" data-xcarg1="${esc(t.tag)}" onclick="searchTag(this.dataset.xcarg1)">#${esc(t.tag)} · ${t.count}</button>`).join('');
  }
};
function searchTag(tag) {
  discTab = 'discover'; discKw = tag;
  $('discKw').value = tag;
  loadDiscover(true);
}
/* 笔记浏览量 + 主页置顶 */
const _openNote2 = openNote;
openNote = async function (id) {
  api('/api/moments/' + id + '/view', { method: 'POST' }).catch(() => {});
  await _openNote2(id);
  const bar = document.querySelector('.modal .moment-actions');
  if (bar) {
    const m = await api('/api/moments/detail/' + id).catch(() => null);
    if (m) {
      const span = document.createElement('span');
      span.style.cssText = 'color:var(--muted); font-size:12.5px; align-self:center;';
      span.textContent = '👁 ' + (m.views || 0) + ' 次浏览';
      bar.appendChild(span);
      if (m.user_id === me.id) {
        const b = document.createElement('button');
        b.textContent = '📌 置顶到主页';
        b.onclick = async () => { await api('/api/moments/' + id + '/pin-profile', { method: 'POST' }); toast('已置顶到我的主页'); };
        bar.appendChild(b);
      }
    }
  }
};
/* 群签到 + 发言榜（群详情里） */
const _showGroupInfo2 = showGroupInfo;
showGroupInfo = async function (gid) {
  await _showGroupInfo2(gid);
  const modal = document.querySelector('.modal');
  if (!modal) return;
  const stats = await api('/api/groups/' + gid + '/stats').catch(() => null);
  const box = document.createElement('div');
  box.innerHTML = `<h4 style="margin:14px 0 6px;">群互动</h4>
    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
      <button class="ghost small" id="gCheckin">📅 群签到${stats ? '（今日 ' + stats.todayCheckins + ' 人）' : ''}</button>
      <button class="ghost small" id="gInvite">🔗 生成邀请码</button>
    </div>
    ${stats && stats.talkRank.length ? '<div style="font-size:13px; line-height:2;">🏆 发言榜：' + stats.talkRank.map((r, i) => `${i + 1}. ${esc(r.username)}（${r.c} 条）`).join(' · ') + '</div>' : ''}`;
  modal.appendChild(box);
  $('gCheckin').onclick = async () => {
    const d = await api('/api/groups/' + gid + '/checkin', { method: 'POST' });
    toast(d.first ? '群签到成功 📅' : '今天已经签过到了');
    showGroupInfo(gid);
  };
  $('gInvite').onclick = async () => {
    try {
      const d = await api('/api/groups/' + gid + '/invite-code', { method: 'POST' });
      await uiShowValue('群邀请码', d.code, { hint: '把邀请码发给朋友，TA 在加群时输入即可进群' });
    } catch (e) { toast(uiErrText38(e)); }
  };
};
/* 用邀请码加群（全局搜索旁入口复用） */
async function joinByInviteCode() {
  const code = await uiPrompt('输入群邀请码：');
  if (!code) return;
  try {
    const d = await api('/api/groups/join-by-code', { method: 'POST', body: { code } });
    toast(d.msg);
    loadGroups();
  } catch (e) { toast(uiErrText38(e)); }
}
/* 设置：密度 / 强调色 / 隐私 / 记录 */
function applyAppearance2() {
  document.body.classList.toggle('density-compact', localStorage.getItem('xc_density') === 'compact');
  const ac = localStorage.getItem('xc_accent');
  if (ac) document.documentElement.style.setProperty('--accent', ac);
  const d = $('setDensity'); if (d) d.value = localStorage.getItem('xc_density') || 'normal';
  const fm = $('setFriendMode'); if (fm && me) { /* 值在进设置时由 loadPrivacy 拉取 */ }
}
$('setDensity').onchange = () => { localStorage.setItem('xc_density', $('setDensity').value); applyAppearance2(); };
document.querySelectorAll('.accent-dot').forEach(b => b.onclick = () => {
  localStorage.setItem('xc_accent', b.dataset.c);
  document.documentElement.style.setProperty('--accent', b.dataset.c);
  toast('强调色已换');
});
async function loadPrivacy() {
  const u = await api('/api/auth/me');
  $('setFriendMode').value = u.add_friend_mode || 'any';
  const dmSel = $('setDmScope'); if (dmSel) dmSel.value = ['all', 'friends', 'mutual'].includes(u.dm_scope) ? u.dm_scope : 'friends';
}
$('setFriendMode').onchange = async () => { await api('/api/auth/privacy', { method: 'PUT', body: { addFriendMode: $('setFriendMode').value } }); toast('隐私设置已保存'); };
{ const dmSel = $('setDmScope'); if (dmSel) dmSel.onchange = async () => {
  const v = dmSel.value;
  try { const r = await api('/api/auth/privacy', { method: 'PUT', body: { dmScope: v } });
    dmSel.value = (r && r.dm_scope) || v;
    toast('已保存：' + ({ all: '所有人都能给我发私信', friends: '仅好友能给我发私信', mutual: '仅互相关注的人能给我发私信' }[dmSel.value] || '隐私设置已保存'));
  } catch (e) { toast((e && e.message) || '保存失败，请重试'); loadPrivacy(); }
}; }
$('btnVisitors').onclick = async () => {
  const list = await api('/api/auth/visitors');
  openModal(`<h3>👀 谁看过我</h3>${list.map(v => `
    <div class="list-item"><img class="avatar" src="${avatarUrl(v.avatar, v.username)}">
    <div class="grow"><div class="name">${esc(v.username)}</div><div class="preview">看过 ${v.cnt} 次 · 最近 ${fmtTime(v.last_at)}</div></div>
    <button class="ghost small" onclick="closeModal(); showProfile(${v.viewer_id})">看TA</button></div>`).join('') || '<div class="empty-tip">还没有访客</div>'}
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
};
$('btnLoginLogs').onclick = async () => {
  const list = await api('/api/auth/login-logs');
  openModal(`<h3>🖥 登录设备记录</h3>${list.map(l => `
    <div class="board-item"><div>${esc(l.ua || '未知设备')}</div><div class="b-meta">${esc(l.ip || '')} · ${new Date(l.created_at).toLocaleString('zh-CN')}</div></div>`).join('') || '暂无记录'}
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
};
$('btnExportData').onclick = () => {
  const a = document.createElement('a');
  a.href = '/api/auth/export';
  fetch('/api/auth/export', { headers: { Authorization: 'Bearer ' + token } }).then(r => r.blob()).then(b => {
    a.href = URL.createObjectURL(b); a.download = 'xiaochat-my-data.json'; a.click();
  });
};
$('btnCloseAccount').onclick = async () => {
  const pw = await uiPrompt('注销后账号立即停用且不可恢复！输入登录密码确认：', { password: true });
  if (!pw) return;
  try {
    await api('/api/auth/close-account', { method: 'POST', body: { password: pw } });
    localStorage.removeItem('xc_token');
    location.reload();
  } catch (e) { toast(uiErrText38(e)); }
};
/* 关注/粉丝列表（资料卡按钮） */
async function showFollowLists(uid) {
  const d = await api('/api/follows/list/' + uid);
  const row = u => `<div class="list-item"><img class="avatar" src="${avatarUrl(u.avatar, u.username)}">
    <div class="grow"><div class="name">${esc(u.username)}</div><div class="preview">${esc(u.signature || '')}</div></div>
    <button class="ghost small" onclick="closeModal(); showProfile(${u.id})">主页</button></div>`;
  openModal(`<h3>关注（${d.following.length}）</h3>${d.following.map(row).join('') || '<div class="empty-tip">暂无</div>'}
    <h3 style="margin-top:16px;">粉丝（${d.followers.length}）</h3>${d.followers.map(row).join('') || '<div class="empty-tip">暂无</div>'}
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
}
applyAppearance2();
renderQuickBar();
const _qEl = $('setQuiet');
if (_qEl) {
  _qEl.value = localStorage.getItem('xc_quiet') || '';
  _qEl.onchange = () => {
    const v = _qEl.value.trim();
    if (v && !/^\d{1,2}-\d{1,2}$/.test(v)) return toast('格式不对，示例：23-7');
    localStorage.setItem('xc_quiet', v);
    toast(v ? '勿扰时段已设置 🌙' : '勿扰已关闭');
  };
  const pct = $('profilePct');
  if (pct) pct.textContent = '📋 资料完整度 ' + profileCompleteness() + '%（补全头像/签名/生日/地区能涨等级曝光）';
}

/* ================= 本轮扩展三：体检修复 + 新功能 ================= */
function jumpToMsg(id) {
  const el = document.querySelector(`.msg-row[data-mid="${id}"]`);
  if (!el) return toast('原消息不在当前页，往上滑加载更多');
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.style.outline = '2px solid var(--accent)';
  setTimeout(() => { el.style.outline = ''; }, 1600);
}
/* 动态草稿自动保存 */
$('momentInput').addEventListener('input', () => localStorage.setItem('xc_moment_draft', $('momentInput').value));
(function restoreMomentDraft() {
  const d = localStorage.getItem('xc_moment_draft');
  if (d) $('momentInput').value = d;
})();
/* 收藏筛选 + 搜索 */
let favFilter = 'all', favKw = '';
const _loadFavorites3 = loadFavorites;
loadFavorites = async function () {
  await _loadFavorites3();
  const list = $('favList');
  if (document.getElementById('favBar')) { applyFavFilter(); return; }
  const bar = document.createElement('div');
  bar.id = 'favBar';
  bar.style.cssText = 'display:flex; gap:7px; margin-bottom:12px; flex-wrap:wrap;';
  bar.innerHTML = `<button class="ghost small" onclick="setFavFilter('all')">全部</button>
    <button class="ghost small" onclick="setFavFilter('private')">私聊</button>
    <button class="ghost small" onclick="setFavFilter('group')">群聊</button>
    <button class="ghost small" onclick="setFavFilter('moment')">动态</button>
    <input placeholder="搜收藏内容" style="flex:1; min-width:130px;" oninput="favKw=this.value; applyFavFilter()">`;
  list.parentElement.insertBefore(bar, list);
  applyFavFilter();
};
function setFavFilter(f) { favFilter = f; applyFavFilter(); }
function applyFavFilter() {
  document.querySelectorAll('#favList .fav-card').forEach(card => {
    const head = card.firstElementChild ? card.firstElementChild.textContent : '';
    const kindOk = favFilter === 'all' || head.includes(favFilter === 'moment' ? '动态' : favFilter === 'group' ? '群消息' : '私聊消息');
    const kwOk = !favKw || card.textContent.includes(favKw);
    card.style.display = kindOk && kwOk ? '' : 'none';
  });
}
/* 可能认识的人（好友页底部） */
const _renderFriendsList3 = renderFriendsList;
let _xcRecommendCache = { at: 0, list: null, inFlight: null };
renderFriendsList = function (el) {
  _renderFriendsList3(el);
  /* 推荐区 60 秒缓存+在途合并（旧版每次渲染都打一条接口）；尾插用
     insertAdjacentHTML，不用 innerHTML+= 全表重解析（会弄丢分块哨兵与滚动状态）。 */
  const renderRec = list => {
    if (!list || !list.length || currentNav !== 'friends' || !el.isConnected) return;
    if (el.querySelector('.xc-recommend-head')) return;
    el.insertAdjacentHTML('beforeend', '<div class="group-head xc-recommend-head">可能认识的人</div>' + list.map(u => `
      <div class="list-item" onclick="showProfile(${u.id})">
        <img class="avatar" loading="lazy" decoding="async" src="${avatarUrl(u.avatar, u.username)}">
        <div class="grow"><div class="name">${esc(u.username)}</div><div class="preview">${u.mutual ? u.mutual + ' 位共同好友' : '新朋友'} · ${esc(u.signature || '')}</div></div>
        <button class="primary small" onclick="event.stopPropagation(); addFriend(${u.id})">加好友</button>
      </div>`).join(''));
  };
  if (_xcRecommendCache.list && Date.now() - _xcRecommendCache.at < 60000) { renderRec(_xcRecommendCache.list); return; }
  if (!_xcRecommendCache.inFlight) {
    _xcRecommendCache.inFlight = api('/api/recommend')
      .then(list => { _xcRecommendCache = { at: Date.now(), list: Array.isArray(list) ? list : [], inFlight: null }; return _xcRecommendCache.list; })
      .catch(() => { _xcRecommendCache.inFlight = null; return []; });
  }
  _xcRecommendCache.inFlight.then(renderRec);
};
/* 群文件柜（v1.15 体检修复：此前只有群资料里注入的按钮能开，群聊顶部「群文件」与
   群资料工具区都调用不存在的 openGroupFiles，一个 toast「在群资料里查看」、一个
   toast「即将上线」——后端 /api/groups/:id/files 早已存在。现抽为全局共用实现，
   带加载/空/失败重试三态，失败不再伪装成「群里还没发过文件」。） */
async function openGroupFiles(gid) {
  gid = Number(gid) || 0; if (!gid) return;
  openModal('<h3>🗂 群文件柜</h3><div class="empty-tip">加载中…</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
  let files;
  try {
    const r = await api('/api/groups/' + gid + '/files');
    files = Array.isArray(r) ? r : (Array.isArray(r && r.data) ? r.data : []);
  } catch (e) {
    openModal(`<h3>🗂 群文件柜</h3><div class="empty-tip">加载失败：${esc(e.message || '网络异常')}</div>
      <div class="m-row"><button class="ghost" onclick="openGroupFiles(${gid})">重试</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    return;
  }
  const safeHref = u => /^\/uploads\//.test(String(u || '')) ? esc(u) : '#'; // 消息 content 可任意填，防 javascript: 等伪协议链接
  openModal(`<h3>🗂 群文件柜</h3><div style="max-height:55vh; overflow-y:auto;">${files.map(f => `
      <div class="board-item"><div>${f.type === 'image' ? '🖼 图片' : f.type === 'video' ? '🎬 视频' : '📎 ' + esc(f.file_name || '文件')} · <a href="${safeHref(f.content)}" target="_blank" rel="noopener" download>打开</a></div>
      <div class="b-meta">${esc(f.username || '')} · ${fmtTime(f.created_at)}</div></div>`).join('') || '<div class="empty-tip">群里还没发过图片、视频或文件<br>在群聊里发送后会出现在这里</div>'}</div>
      <div class="m-row"><button class="ghost" onclick="showGroupInfo(${gid})">群资料</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
}
window.openGroupFiles = openGroupFiles;
const _showGroupInfo3 = showGroupInfo;
showGroupInfo = async function (gid) {
  await _showGroupInfo3(gid);
  const modal = document.querySelector('.modal');
  if (!modal) return;
  const btn = document.createElement('button');
  btn.className = 'ghost small';
  btn.textContent = '🗂 群文件柜';
  btn.style.margin = '10px 8px 0 0';
  btn.onclick = () => openGroupFiles(gid);
  modal.appendChild(btn);
};
/* 私密相册开关（相册详情页注入） */
const _viewAlbum3 = viewAlbum;
viewAlbum = async function (id, name, inPage) {
  await _viewAlbum3(id, name, inPage);
};
/* 勿扰时段：23:00-7:00 不响铃不震动 */
const _notifyNew3 = notifyNew;
notifyNew = function (title, bodyText) {
  const q = localStorage.getItem('xc_quiet');
  if (q) {
    const [s, e] = q.split('-').map(Number);
    const h = new Date().getHours();
    const inQuiet = s <= e ? (h >= s && h < e) : (h >= s || h < e);
    if (inQuiet) { if (document.hidden && !xcInNativeApp() && 'Notification' in window && Notification.permission === 'granted') { try { new Notification(title, { body: bodyText, silent: true }); } catch {} } return; }
  }
  _notifyNew3(title, bodyText);
};
/* 资料完整度 */
function profileCompleteness() {
  const fields = ['username', 'avatar', 'signature', 'gender', 'birthday', 'location', 'custom_id'];
  const done = fields.filter(f => me && me[f]).length;
  return Math.round(done / fields.length * 100);
}
/* 注册密码强度 */
const authPw = document.querySelector('#authPassword');
if (authPw) authPw.addEventListener('input', () => {
  const v = authPw.value;
  const score = [/.{6,}/, /[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z0-9]/].filter(r => r.test(v)).length;
  const tip = document.getElementById('pwStrength');
  if (tip) tip.textContent = v ? '密码强度：' + ['太弱', '弱', '一般', '较强', '强', '很强'][score] : '';
});

/* ================= 本轮扩展四：全局搜索 + SVIP 专区 ================= */
$('btnGlobalSearch').onclick = () => {
  openModal(`<h3>全局搜索</h3>
    <input id="gsInput" placeholder="搜好友、群、聊天记录、动态…支持拼音/首字母（如 ailisi / als）" style="width:100%;">
    <div id="gsResult" style="margin-top:12px; max-height:55vh; overflow-y:auto;"><div class="empty-tip">输入关键词开始搜索</div></div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  let timer = null;
  $('gsInput').oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = $('gsInput').value.trim();
      if (!q) return;
      const d = await api('/api/search?q=' + encodeURIComponent(q)).catch(() => null);
      if (!d) return;
      const hl = t => esc(t).replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<mark>${m}</mark>`);
      $('gsResult').innerHTML =
        (d.users.length ? '<h4>👤 用户</h4>' + d.users.map(u => `<div class="list-item" onclick="closeModal(); showProfile(${u.id})"><img class="avatar" src="${avatarUrl(u.avatar, u.username)}"><div class="grow"><div class="name">${hl(u.username)}</div><div class="preview">${esc(u.custom_id ? '小聊号 ' + u.custom_id + ' · ' : '')}${esc(u.signature || '')}</div></div></div>`).join('') : '') +
        (d.groups.length ? '<h4 style="margin-top:12px;">👥 群组</h4>' + d.groups.map(g => `<div class="list-item" data-xcarg1="${esc(g.name)}" onclick="closeModal(); openChat('group', ${g.id})"><img class="avatar" src="${avatarUrl(g.avatar, g.name)}"><div class="grow"><div class="name">${hl(g.name)}</div><div class="preview">${esc(g.announcement || '')}</div></div></div>`).join('') : '') +
        (d.messages.length ? '<h4 style="margin-top:12px;">💬 聊天记录</h4>' + d.messages.map(m => `<div class="board-item"><div>${hl(m.content)}</div><div class="b-meta">${esc(m.username)}${m.kind === 'group' ? ' · 群「' + esc(m.group_name || '') + '」' : ''} · ${fmtTime(m.created_at)}</div></div>`).join('') : '') +
        (d.moments.length ? '<h4 style="margin-top:12px;">📝 动态</h4>' + d.moments.map(m => `<div class="board-item" onclick="closeModal(); openNote(${m.id})"><div>${hl(m.title || m.content)}</div><div class="b-meta">${esc(m.username)} · ${fmtTime(m.created_at)}</div></div>`).join('') : '') ||
        '<div class="empty-tip">什么都没搜到</div>';
    }, 280);
  };
  setTimeout(() => $('gsInput').focus(), 60);
};
/* SVIP 专区 */
function initSvipZone() {
  const z = $('svipZone');
  if (!z) return;
  z.classList.toggle('hidden', !(me && me.svip));
  if (!me || !me.svip) return;
  $('svipCover').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const c = await compressImage(f, 1600, 0.85);
    const d = await upload('image', c);
    await api('/api/auth/svip-style', { method: 'PUT', body: { cover: d.url } });
    me.cover = d.url;
    toast('主页封面已更新 🖼');
  };
  $('svipCoverClear').onclick = async () => { await api('/api/auth/svip-style', { method: 'PUT', body: { cover: '' } }); me.cover = ''; toast('封面已清除'); };
  document.querySelectorAll('#nameColorRow .accent-dot').forEach(b => b.onclick = async () => {
    await api('/api/auth/svip-style', { method: 'PUT', body: { nameColor: b.dataset.nc } });
    me.name_color = b.dataset.nc;
    toast('炫彩昵称已设置 ✨');
  });
}
const _renderMe4 = renderMe;
renderMe = function () { _renderMe4(); initSvipZone(); try { rememberAccount(); } catch {} try { syncPresenceControls(); } catch {} };
/* 炫彩昵称样式（资料卡） */
function nameStyleAttr(u) {
  if (!u || !u.name_color) return '';
  /* (v1.15 体检·安全) 存量脏值防御：只放行 #色 与 linear-gradient 白名单形状，
     旧版裸拼 style 属性，grad:x" onmouseover="… 可注入他人资料卡（存储 XSS） */
  const c = String(u.name_color).replace(/\s+/g, '');
  if (/^#[0-9a-fA-F]{6}$/.test(c)) return ` style="color:${c}; font-weight:800;"`;
  const g = c.startsWith('grad:') ? c.slice(5) : '';
  if (/^linear-gradient\(\d{1,3}deg(,#[0-9a-fA-F]{6}){2,6}\)$/.test(g)) return ` style="background:${g}; -webkit-background-clip:text; background-clip:text; color:transparent; font-weight:800;"`;
  return '';
}

/* ================= 本轮扩展五：钱包 / 状态 / 多账号 / 媒体工具 / DIY ================= */
/* (v1.15 体检) 金额封顶显示：超大余额/限额不再把长数字撑破卡片（与后台 fmtMoneyCap 同口径）；
   正常金额保持 ¥x.xx 不变，NaN/非数显示 ¥0.00 不再出现 ¥NaN */
const YUAN = c => { const n = Number(c); const y = (Number.isFinite(n) ? n : 0) / 100; const a = Math.abs(y);
  if (a >= 1e12) return (y < 0 ? '-¥1万亿+' : '¥1万亿+');
  if (a >= 1e8) return '¥' + (y / 1e8).toFixed(2).replace(/\.00$/, '') + '亿';
  if (a >= 1e6) return '¥' + (y / 1e4).toFixed(2).replace(/\.00$/, '') + '万';
  return '¥' + y.toFixed(2); };
let walletState = null;
async function walletLoad() {
try { walletState = await api('/api/wallet/me'); return walletState;}
catch (e) { walletState = null; throw e;}
}
/* ================= 微信式支付密码键盘（全站共用 PIN 盘） =================
   底部弹层 + 6 格圆点 + 数字键盘。所有支付验证场景统一走这里：
   payPasswordModal(onOk) 兼容旧契约；pinPadAsk() 返回 Promise<密码|null>。 */
const PinPad = (() => {
  let cur = '', busy = false, submitted = false, session = null; // session: { onComplete, onCancel }
  /* (v1.13.1) 支付弹窗状态机：同一时刻只许一个支付界面在屏上。
     根因：PIN 盘 z-index 1600 恒置顶（v1.11.1 防验密盘被录入页盖住），
     扫脸面板 z-index 1300 在其下——点「开始扫脸」后扫脸已启动，
     「请输入支付密码」盘却仍盖在上面，两弹窗叠住卡死。
     修法：切扫脸/指纹时 PIN 盘立即隐藏（session 保留、不取消支付），
     扫脸取消/失败/超时/面板消失 → PIN 盘恢复（失败回密码 tab）；
     成功结算 → 两边一起关。faceGen 作废迟到回调，看门狗防面板无回调悬空。 */
  let method1131 = 'pw', faceGen1131 = 0, faceWatch1131 = null;
  /* (v1.14.4) 支付会话绑定发起页面：anchor 为发起按钮/页面元素（调用方传或打开时
     取当前焦点元素）。发起页已退出（元素被移除/所在层已隐藏）后，扫脸/指纹/状态
     复核等一切异步回调直接丢弃，绝不在别的页面迟到冒出扫脸面板或支付盘——
     真机病根：充值页点扫脸先 await 状态/功能包，面板迟迟不出现，用户退出充值页
     后回调回来无条件开面板，扫脸支付在发现页突然冒出来。 */
  function anchorAlive1144(el) {
    if (!el) return true;
    if (!el.isConnected) return false;
    let n = el;
    while (n && n !== document.body) {
      if (n.classList && n.classList.contains('hidden')) return false;
      n = n.parentElement;
    }
    const mm = document.getElementById('modalMask');
    if (mm && mm.contains(el) && mm.classList.contains('hidden')) return false;
    return true;
  }
  function dropDeadSession1144(s) { // 发起页已离开：静默收尾，不弹窗、不恢复支付盘
    const panel = document.getElementById('f53PayMask'); if (panel) panel.remove();
    if (session === s) { close(); if (s && s.onCancel) { try { s.onCancel(); } catch {} } }
  }
  function stopFaceWatch1131() { if (faceWatch1131) { clearInterval(faceWatch1131); faceWatch1131 = null; } }
  function suspendPin1131() { mask().classList.add('hidden'); }
  function resumePin1131(m, msg) {
    stopFaceWatch1131();
    if (!session) return;
    if (!anchorAlive1144(session.anchor)) { dropDeadSession1144(session); return; } // (v1.14.4) 发起页已离开不迟到恢复支付盘
    busy = false; submitted = false; cur = ''; render();
    setMethod(m || 'pw');
    if (msg) setMsg(msg);
    mask().classList.remove('hidden');
  }
  let lastTapKey = '', lastTapAt = 0, lastDownKey = '', lastDownAt = 0; // (Bug3) pointerdown 已计入的键，其后紧跟的 click 去重用
  let _boxes = null, _keys = null, _grid = null; // (23) 节点缓存：以前每按一位都全量 querySelectorAll+逐个 toggle，低端机明显卡顿
  const mask = () => $('pinPadMask');
  function cacheNodes() {
    if (!_boxes) { const bx = $('pinBoxes'); _boxes = bx ? bx.children : []; _grid = $('pinPadGrid'); _keys = document.querySelectorAll('#pinPadGrid [data-pin]'); }
    return _boxes;
  }
  /* (v1.11 跟手) 每键只动一个圆点的 class：圆点 ::after 在 CSS 里常驻渲染，
     .on 只切 opacity/transform（合成层属性），不新建伪元素、不触发布局。
     旧 render() 每键扫 6 格 + 11 键 disabled 检查，输满时还同步禁用整盘
     并同帧跑 onComplete（关盘/发请求/弹层全挤在圆点绘制前，最后一格
     根本没机会上屏——真机「攒着一起跳、最后一位卡一下」的主因）。 */
  function paintDot(i, on) {
    const b = cacheNodes()[i];
    if (b && b.classList.contains('on') !== on) b.classList.toggle('on', on);
  }
  /* busy 视觉（整盘变灰+禁点）只在提交帧/失败/打开时同步一次，不进按键路径；
     防重复提交靠 busy/submitted 逻辑闸，不靠 disabled（禁用整盘 = 11 键重绘）。 */
  function syncBusy() { cacheNodes(); if (_grid) _grid.classList.toggle('pin-busy', busy); }
  function render() { // 全量同步：仅 open/fail/扫脸 busy 时用，按键路径禁止调用
    for (let i = 0; i < 6; i++) paintDot(i, i < cur.length);
    syncBusy();
  }
  function setMsg(m) { const el = $('ppMsg'); if (el) el.textContent = m || ''; }
  function close() {
    faceGen1131++; stopFaceWatch1131(); method1131 = 'pw';
    mask().classList.add('hidden'); session = null; cur = ''; busy = false; submitted = false;
    cacheNodes(); syncBusy();
    if (_keys) _keys.forEach(b => b.classList.remove('pin-key-down')); // 清掉可能滞留的按下高亮
  }
  // (23) 扫脸支付切换钮：已开通（features47 置 window.__facePayEnabled47）时才出现在 PIN 盘右下角；
  // 扫脸面板本地检测通过 → 后端 authorize 换一次性 proof → 以 proof 走 onComplete（后端 pwOrFace 校验）。
  // (28) 支付方式二选一选择器：【密码支付】【扫脸支付】明确并列；
  // 打开支付盘零摄像头动作——getUserMedia 只在用户点「开始扫脸」后由扫脸面板调用（见 features52）。
  // 未开通扫脸时扫脸项显示「去开通」并跳钱包支付设置。
  // 支付方式记忆：默认密码、上次手动选什么恢复什么，人脸仅可选入口不默认不强制；
  // (30) 起双重验证关闭，刷脸通过即直付、不再回落 PIN；刷脸失败不判整笔失败——
  // 自动切到密码方式并在盘内明示「刷脸未通过，试试密码支付」，用户可直接输密码完成同一笔支付。
  /* (v1.14.3) 扫脸开通状态以服务端为准：本地标志 __facePayEnabled47 只在
     bundle boot/设置页时刷新，懒加载下可能从未赋值。支付盘打开、点扫脸 tab、
     点开始扫脸前都向服务端复核一次，绝不凭空标志误报「尚未开通」。 */
  let faceStateAt1143 = 0, faceStateBusy1143 = null;
  function refreshFaceState1143(force) {
    if (!force && Date.now() - faceStateAt1143 < 15000 && typeof window.__facePayEnabled47 === 'boolean') return Promise.resolve(window.__facePayEnabled47);
    if (faceStateBusy1143) return faceStateBusy1143;
    faceStateBusy1143 = (async () => {
      try {
        if (typeof window.refreshFace52 === 'function') await window.refreshFace52();
        else {
          const s = await api('/api/face/status');
          if (s) window.__facePayEnabled47 = !!(s.has_template && s.enable_pay);
        }
        const fc1233 = await api('/api/wallet/face-settings').catch(() => null); /* (v1.23.3) 交易人脸双开关 */
        if (fc1233) window.__tradeFaceOn1233 = fc1233.trade_face_effective !== false;
      } catch {}
      faceStateAt1143 = Date.now(); faceStateBusy1143 = null;
      return !!window.__facePayEnabled47;
    })();
    return faceStateBusy1143;
  }
  /* 支付方式偏好：记住用户上次手动选的方式（按账号隔离存 localStorage），
     无记录默认密码支付。人脸只是可选入口：开通扫脸不再默认切到扫脸 tab、
     状态复核的迟到结果也不抢切（旧版两处都自动切扫脸，每次支付都先提示
     人脸）。只有用户自己点过「扫脸支付」并完成/停留在该方式，下次才恢复。 */
  const PAY_METHOD_LS = 'xc_pay_method_v1';
  function payMethodPref() {
    try {
      const uid = (typeof me !== 'undefined' && me && me.id) ? String(me.id) : 'anon';
      const v = localStorage.getItem(PAY_METHOD_LS + '_' + uid);
      return (v === 'face' || v === 'fp' || v === 'pw') ? v : 'pw';
    } catch { return 'pw'; }
  }
  function savePayMethodPref(m) {
    if (m !== 'pw' && m !== 'face' && m !== 'fp') return;
    try {
      const uid = (typeof me !== 'undefined' && me && me.id) ? String(me.id) : 'anon';
      localStorage.setItem(PAY_METHOD_LS + '_' + uid, m);
    } catch {}
  }
  /* 免密额度内不弹人脸：本笔金额已知且 ≤ 后台免密阈值（wallet/me 下发的
     pay_no_pw_max_cents）时强制密码方式并隐藏扫脸/指纹 tab，明示免密。
     调用方明确 allowExempt:false（转账/红包/提现永不免密）时不适用。 */
  function exemptWithin() {
    if (!session || session.allowExempt === false) return false;
    const amt = session.amountCents;
    const max = (typeof walletState !== 'undefined' && walletState) ? Number(walletState.pay_no_pw_max_cents) : 0;
    return typeof amt === 'number' && amt > 0 && Number.isFinite(max) && max > 0 && amt <= max;
  }
  /* 提交后锁定 + 结果确认态：busy/submitted 不释放，按键/取消/tab 全部无效，
     盘面只显示「正在确认」，绝不清空圆点让用户再输一遍（那等于再付一笔）。 */
  function pendingCtl(s, msg) {
    return () => {
      if (session !== s) return;
      busy = true; submitted = true;
      const panel = document.getElementById('f53PayMask'); if (panel) panel.remove();
      stopFaceWatch1131();
      setMethod('pw');
      mask().classList.remove('hidden');
      render(); setMsg(msg || '支付已提交，正在确认结果，请勿重复支付…');
    };
  }
  function ensureFaceBtn() {
    const card = mask().querySelector('.pin-sheet'); if (!card) return;
    let bar = document.getElementById('pinMethodBar');
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'pinMethodBar'; bar.className = 'pin-method-bar';
      bar.innerHTML = '<button type="button" id="pinTabPw" class="pin-method on">密码支付</button>' +
        '<button type="button" id="pinFaceBtn" class="pin-method pin-method-face31">扫脸支付</button>' +
        '<button type="button" id="pinFpBtn" class="pin-method">指纹支付</button>';
      const anchor = document.getElementById('pinBoxes');
      card.insertBefore(bar, anchor || card.firstChild);
      const pane = document.createElement('div'); pane.id = 'pinFacePane'; pane.className = 'pin-face-pane'; pane.hidden = true;
      pane.innerHTML = '<div class="pin-face-state" id="pinFaceState">扫脸支付</div>' +
        '<button type="button" id="pinFaceStart" class="pin-face-start">开始扫脸</button>' +
        '<button type="button" id="pinFaceToPw" class="pin-face-topw">改用密码支付</button>';
      card.insertBefore(pane, document.getElementById('pinPadGrid') || null);
      document.getElementById('pinTabPw').addEventListener('click', () => { if (!busy) { if (session) session.manualMethod = true; savePayMethodPref('pw'); setMethod('pw'); } }); // (v1.15.2)
      document.getElementById('pinFaceBtn').addEventListener('click', () => {
        if (busy || exemptWithin()) return; // 免密额度内不进人脸
        if (session) session.manualMethod = true;
        savePayMethodPref('face');
        setMethod('face');
        const st0 = document.getElementById('pinFaceState');
        if (!window.__facePayEnabled47 && st0) st0.textContent = '正在核对扫脸开通状态…';
        refreshFaceState1143(true).then(() => { if (session && method1131 === 'face') setMethod('face'); });
      });
      document.getElementById('pinFpBtn').addEventListener('click', async () => {
        if (busy || submitted || !session || exemptWithin()) return;
        if (!window.__fpPayEnabled68 || typeof window.fingerprintPay68 !== 'function') {
          toast('尚未开通指纹支付：请到 人脸设置 → 指纹 开通'); return;
        }
        if (session) session.manualMethod = true;
        savePayMethodPref('fp');
        setMethod('fp'); const s = session; busy = true; render();
        const gen = ++faceGen1131;
        suspendPin1131(); // (v1.13.1) 指纹系统弹窗期间 PIN 盘让位，不叠弹窗
        try {
          const proof = await window.fingerprintPay68();
          if (session !== s || gen !== faceGen1131 || submitted) return; // 已提交过绝不二次扣款
          if (!anchorAlive1144(s.anchor)) { dropDeadSession1144(s); return; }
          submitted = true; busy = true; render();
          const ctl = { fail: msg => { if (session === s && gen === faceGen1131) resumePin1131('pw', msg); }, close: () => { if (session === s) close(); }, pending: pendingCtl(s) };
          s.onComplete(proof, ctl);
        } catch (e) {
          if (session === s && gen === faceGen1131) resumePin1131('pw', (e && e.message) || '指纹未通过，试试密码支付');
        }
      });
      document.getElementById('pinFaceToPw').addEventListener('click', () => { if (!busy) { if (session) session.manualMethod = true; savePayMethodPref('pw'); setMethod('pw'); } });
      document.getElementById('pinFaceStart').addEventListener('click', async () => {
        if (busy || submitted || !session || exemptWithin()) return;
        const st = document.getElementById('pinFaceState');
        /* (v1.14.4) 代次+锚点双闸：点下即占代次并置 busy（防连点/切 tab），
           状态复核与功能包加载期间支付盘留在当前页明示进度；任一 await 回来
           先验会话仍是本笔、代次未被取消作废、发起页仍在，任一不成立直接
           丢弃，绝不跨页迟到开扫脸面板。已开通且面板已加载时零 await 直开。 */
        const s = session;
        const startGen = ++faceGen1131;
        const alive1144 = () => session === s && faceGen1131 === startGen && anchorAlive1144(s.anchor);
        busy = true; render();
        const bail1144 = () => { if (session === s && !anchorAlive1144(s.anchor)) dropDeadSession1144(s); else if (session === s && faceGen1131 === startGen) { busy = false; render(); } };
        /* (v1.14.3) 点开始/去开通前先向服务端复核：已开通就直接扫脸，
           不因本地标志未刷新把已录入用户赶去开通页。 */
        if (!window.__facePayEnabled47) {
          if (st) st.textContent = '正在核对扫脸开通状态…';
          await refreshFaceState1143(true);
          if (!alive1144()) { bail1144(); return; }
          if (window.__facePayEnabled47) setMethod('face');
        }
        if (!window.__facePayEnabled47) { // 真未开通：去开通（功能包未加载先加载，再直达人脸设置/录入）
          if (st) st.textContent = '正在打开人脸设置…';
          try { if (typeof window.__xcLoadFeatures === 'function') await window.__xcLoadFeatures(); } catch {}
          if (!alive1144()) { bail1144(); return; }
          if (typeof window.openFaceSettings52 !== 'function') { busy = false; render(); toast('人脸设置加载失败，请检查网络后重试，或改用密码支付'); if (st) st.textContent = '尚未开通扫脸支付'; return; }
          try { window.openFaceSettings52(); } catch { busy = false; render(); toast('人脸设置打开失败，请改用密码支付'); return; }
          close(); if (s && s.onCancel) s.onCancel();
          return;
        }
        if (typeof window.openFacePayPanel47 !== 'function') {
          if (st) st.textContent = '正在打开扫脸…';
          try { if (typeof window.__xcLoadFeatures === 'function') await window.__xcLoadFeatures(); } catch {}
          if (!alive1144()) { bail1144(); return; }
        }
        if (typeof window.openFacePayPanel47 !== 'function') { busy = false; render(); if (st) st.textContent = '扫脸功能不可用，请改用密码支付'; return; }
        if (st) st.textContent = '正在核验…请按提示完成动作';
        // (29) ctx：金额上下文 + 结算通知通道——扫脸面板呈现结算结果（「支付成功 ¥X」），
        // 结算成败由业务调用结果经 ctx.notify 回传面板。(30) 双重验证关闭后无回落 PIN 的分支。
        const ctx29 = { amount_cents: s.amountCents, _nf: null, setNotify(fn) { this._nf = fn; }, notify(ok, msg) { if (this._nf) { try { this._nf(ok, msg); } catch {} } } };
        /* (v1.13.1) 先隐藏 PIN 盘再开扫脸面板：同一时刻只一个支付界面。
           gen 作废迟到回调；看门狗：面板已消失却无回调（异常/超时被系统回收）
           → 自动恢复 PIN 盘，绝不悬空卡死。面板在屏（含失败重试态）不打扰。 */
        const gen = startGen; // (v1.14.4) 沿用点击时代次，取消/关盘即作废全部迟到回调
        suspendPin1131();
        stopFaceWatch1131();
        const t0 = Date.now();
        faceWatch1131 = setInterval(() => {
          if (session !== s || gen !== faceGen1131) { stopFaceWatch1131(); return; }
          if (!anchorAlive1144(s.anchor)) { stopFaceWatch1131(); dropDeadSession1144(s); return; } // (v1.14.4) 发起页离开立即撤面板
          const panel = document.getElementById('f53PayMask') || document.querySelector('.f53-mask,.f52-mask,.f47-mask');
          if (!panel && Date.now() - t0 > 6000) { faceGen1131++; resumePin1131('pw', '扫脸已中断，试试密码支付'); }
          else if (Date.now() - t0 > 180000) { faceGen1131++; const p = document.getElementById('f53PayMask'); if (p) p.remove(); resumePin1131('pw', '扫脸超时，试试密码支付'); }
        }, 2000);
        try {
          window.openFacePayPanel47(proof => {
            if (!proof || session !== s || gen !== faceGen1131 || submitted) return; // 凭证回调重复触发（连点确认等）只认第一次
            stopFaceWatch1131();
            submitted = true; busy = true; render();
            const ctl = { fail: msg => { ctx29.notify(false, msg); if (session === s && gen === faceGen1131) { const st2 = document.getElementById('pinFaceState'); if (st2) st2.textContent = '支付未成功：' + (msg || '请重试'); /* 面板内有重试/改密码按钮时不抢屏；面板已关才恢复 PIN */ setTimeout(() => { if (session === s && gen === faceGen1131 && !document.getElementById('f53PayMask')) resumePin1131('pw', msg); }, 300); } }, close: () => { ctx29.notify(true); if (session === s) close(); }, pending: pendingCtl(s) };
            try { s.onComplete(proof, ctl); } catch (e) { ctl.fail(uiErrText38(e)); }
          }, reason => {
            if (session !== s || gen !== faceGen1131 || submitted) return; // 已提交扣款后取消回调作废，不恢复支付盘
            stopFaceWatch1131();
            // (30) 刷脸失败/不可用 → 不判整笔失败：恢复 PIN 盘切密码方式，用户直接输密码完成同一笔；
            // 用户主动取消（无 reason）→ 恢复扫脸 tab，可重试或改密码。
            const st2 = document.getElementById('pinFaceState');
            if (reason) {
              if (st2) st2.textContent = '扫脸未通过：' + reason;
              resumePin1131('pw', '刷脸未通过，试试密码支付');
            } else {
              resumePin1131('face');
              if (st2) st2.textContent = '已取消扫脸，可重试或改用密码支付';
            }
          }, ctx29);
        } catch (e) {
          if (session === s && gen === faceGen1131) resumePin1131('pw', '扫脸打开失败，试试密码支付');
        }
      });
    }
    /* 初始方式：免密额度内强制密码且隐藏人脸/指纹 tab；否则恢复上次手动
       选择，无记录默认密码。人脸永不因「已开通」被系统默认选中。 */
    const exempt = exemptWithin();
    const tradeFaceOff1233 = window.__tradeFaceOn1233 === false || (typeof walletState !== 'undefined' && walletState && walletState.trade_face_effective === false);
    const fb0 = document.getElementById('pinFaceBtn'), fp0 = document.getElementById('pinFpBtn');
    if (fb0) fb0.style.display = (exempt || tradeFaceOff1233) ? 'none' : ''; /* (v1.23.3) 交易人脸关：支付盘不出现扫脸 */
    if (fp0) fp0.style.display = exempt ? 'none' : '';
    setMethod((exempt || tradeFaceOff1233) ? 'pw' : payMethodPref());
    if (exempt) setMsg('小额免密范围内，无需扫脸，输入支付密码确认即可');
  }
  function setMethod(m) {
    if (m !== 'pw' && exemptWithin()) m = 'pw'; // 免密额度内任何路径都不进人脸/指纹
    if (m === 'face' && (window.__tradeFaceOn1233 === false || (typeof walletState !== 'undefined' && walletState && walletState.trade_face_effective === false))) m = 'pw'; /* (v1.23.3) */
    method1131 = m;
    const pw = document.getElementById('pinTabPw'), fb = document.getElementById('pinFaceBtn');
    const pane = document.getElementById('pinFacePane');
    const boxes = document.getElementById('pinBoxes'), grid = document.getElementById('pinPadGrid');
    if (!pw || !fb || !pane) return;
    const faceOn = m === 'face';
    pw.classList.toggle('on', m === 'pw'); fb.classList.toggle('on', faceOn); const fpb = document.getElementById('pinFpBtn'); if (fpb) fpb.classList.toggle('on', m === 'fp');
    pane.hidden = !faceOn;
    if (boxes) boxes.style.display = faceOn ? 'none' : '';
    if (grid) grid.style.display = faceOn ? 'none' : '';
    const st = document.getElementById('pinFaceState'), start = document.getElementById('pinFaceStart');
    if (faceOn) {
      if (!window.__facePayEnabled47) { if (st) st.textContent = '尚未开通扫脸支付'; if (start) start.textContent = '去开通'; }
      else { if (st) st.textContent = '将面部对准取景框，按提示完成动作'; if (start) start.textContent = '开始扫脸'; }
      $('pinSub').textContent = '扫脸核验通过即确认本笔支付';
      $('pinTitle').textContent = '扫脸支付'; // (v1.13.1) 标题跟随方式，不再扫脸 tab 还写「请输入支付密码」
    } else {
      $('pinSub').textContent = (session && session.sub) || '请输入 6 位支付密码';
      $('pinTitle').textContent = (session && session.title) || '请输入支付密码';
    }
  }
  function open({ title, sub, onComplete, onCancel, amountCents, anchor, allowExempt }) {
    /* (v1.14.4) 发起页已退出则不开盘；未传 anchor 时取当前焦点元素作锚点，
       覆盖未显式传 anchor 的旧调用方（充值/会员/性能包/转盘付费等）。 */
    let anchor1144 = anchor || (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);
    // (v1.15.2) uiPrompt/uiConfirm 确定后延续微任务里焦点还在已隐藏的 uiMask 内，
    // 锚点误判已死导致一批「输金额→验密」流程静默无反应；弹窗内元素不做锚点。
    if (anchor1144 && anchor1144.closest && anchor1144.closest('#uiMask,#modalMask')) anchor1144 = null;
    if (!anchorAlive1144(anchor1144)) { if (onCancel) { try { onCancel(); } catch {} } return false; }
    if (session && session.onCancel) { const cb = session.onCancel; session = null; cb(); }
    cur = ''; busy = false; submitted = false; lastTapKey = ''; lastTapAt = 0; lastDownKey = ''; lastDownAt = 0;
    // (29) amountCents：本笔金额（分），随扫脸 authorize 上送；(30) 起已知金额一律直付、不再分档；未知则为 null（confirm 口径）
    faceGen1131++; stopFaceWatch1131();
    session = { onComplete, onCancel, anchor: anchor1144, title: title || '请输入支付密码', sub: sub || '请输入 6 位支付密码', amountCents: (typeof amountCents === 'number' && Number.isFinite(amountCents) && amountCents >= 0) ? Math.floor(amountCents) : null, allowExempt };
    $('pinTitle').textContent = title || '请输入支付密码';
    $('pinSub').textContent = session.sub;
    setMsg('');
    ensureFaceBtn(); // 内部按偏好/免密定初始方式并改写副标题，须在上面赋值之后
    /* 后台复核扫脸开通状态只刷新可选入口的文案，绝不自动切到扫脸
       （旧版复核回来就抢切，每次支付都先提示人脸）。仅当用户偏好是扫脸
       但实际未开通时回落密码，避免停在「去开通」页。 */
    const _sess1143 = session;
    refreshFaceState1143(false).then(on => {
      if (session !== _sess1143 || busy || submitted) return;
      if (method1131 === 'face' && !on && !_sess1143.manualMethod) setMethod('pw');
      else if (method1131 === 'face') setMethod('face'); // 刷新「开始扫脸/尚未开通」文案
    });
    try{document.body.appendChild(mask());}catch(e){} mask().style.zIndex = '2147482900'; // 5.0.235 本页立即弹出:高于业务层/确认层,仅toast在其上;移body末尾防堆叠上下文困住
    mask().classList.remove('hidden');
    render();
    return true;
  }
  function fail(msg) { // 提交失败：显示后端提示（如输错次数/锁定），清空圆点重新输入
    busy = false; submitted = false; cur = ''; setMsg(msg); render();
    const bx = $('pinBoxes'); bx.classList.remove('pin-shake'); void bx.offsetWidth; bx.classList.add('pin-shake');
  }
  /* (v1.11 跟手) 输满先点亮最后一格，下一帧绘制完成后再提交：
     双 rAF 保证中间隔着一次真实 paint，onComplete 里的关盘/请求/弹层
     不再抢在圆点上屏前执行；90ms 定时兜底防页面隐藏时 rAF 被节流
     导致提交悬空。fired+busy+submitted 三闸防连点/双通道重复提交；
     提交前用户取消（session 已变）则不提交，取消优先于自动提交。 */
  function scheduleSubmit(pw, s) {
    let fired = false;
    const fire = () => {
      if (fired) return; fired = true;
      if (session !== s || !busy) return;
      syncBusy(); // 整盘变灰延到提交帧，不与最后一格点亮抢同一帧
      savePayMethodPref('pw'); // 用密码完成提交即记住，下次默认仍是密码
      setMsg('支付已提交，正在处理中…');
      const ctl = { fail: msg => { if (session === s) fail(msg); }, close: () => { if (session === s) close(); }, pending: pendingCtl(s) };
      try { s.onComplete(pw, ctl); } catch (e) { ctl.fail(uiErrText38(e)); }
    };
    if (window.requestAnimationFrame) requestAnimationFrame(() => requestAnimationFrame(fire));
    setTimeout(fire, 90);
  }
  function press(k) { // 按键路径零同步重活：改一位字符串 + 动一个圆点 class，仅此而已
    if (!session || busy || submitted) return;
    if (k === 'del') { if (!cur) return; cur = cur.slice(0, -1); paintDot(cur.length, false); return; }
    if (!/^\d$/.test(k) || cur.length >= 6) return;
    cur += k; paintDot(cur.length - 1, true);
    if (cur.length === 6) { busy = true; submitted = true; scheduleSubmit(cur, session); }
  }
  document.addEventListener('DOMContentLoaded', () => {
    // (Bug3) 按键走 pointerdown：手指落下即高亮+圆点立即填充，不等 pointerup 后的 click
    // （旧版 click 触发，用户感知为「点一下卡半天」）。同一键 pointerup 后紧跟的 click
    // 按「键+抬起时刻」去重防重复输入（不依赖 click.detail，各 WebView 取值不一）；
    // 连续快速连点同一数字每次 pointerdown 都照常计入、不丢键；无 pointer 事件的旧
    // WebView 与键盘回车/空格没有 pointerup 记录，走 click 兜底。
    document.querySelectorAll('#pinPadGrid [data-pin]').forEach(b => {
      b.addEventListener('pointerdown', e => {
        if (e.isPrimary === false) return;
        /* (v1.11 跟手) preventDefault 挡掉按键聚焦/滚动定位/兼容鼠标事件的
           同步开销（click 仍会派发，靠下方去重）；stopPropagation 不让全站
           document 冒泡监听（长按计时/面板关闭等 closest 扫描）挤进按键帧。 */
        e.preventDefault(); e.stopPropagation();
        lastDownKey = b.dataset.pin; lastDownAt = Date.now();
        b.classList.add('pin-key-down');
        press(b.dataset.pin);
      });
      const clearDown = () => b.classList.remove('pin-key-down');
      b.addEventListener('pointerup', e => { e.stopPropagation(); clearDown(); lastTapKey = b.dataset.pin; lastTapAt = Date.now(); });
      b.addEventListener('pointercancel', clearDown);
      b.addEventListener('pointerleave', clearDown);
      b.addEventListener('click', e => {
        e.stopPropagation();
        // 同一键在 pointerdown 后 700ms 内、或 pointerup 后 500ms 内的 click 都是同一次点按
        // （长按时靠 pointerup 窗口、pointerup 丢失时靠 pointerdown 窗口），不得重复计入
        const now = Date.now();
        if (lastDownKey === b.dataset.pin && now - lastDownAt < 700) return;
        if (lastTapKey === b.dataset.pin && now - lastTapAt < 500) return;
        press(b.dataset.pin);
      });
    });
    $('pinCancel').addEventListener('click', () => { if (busy || submitted) { toast('支付已提交，正在处理中'); return; } const s = session; close(); if (s && s.onCancel) s.onCancel(); });
    mask().addEventListener('click', e => { if (e.target === mask()) { if (busy || submitted) { toast('支付已提交，正在处理中'); return; } const s = session; close(); if (s && s.onCancel) s.onCancel(); } });
  });
  return { open, close, isOpen: () => !!session };
})();
window.PinPad = PinPad; // (v1.11.1) 供人脸录入看门狗等场景关闭残留验密盘
/* (38·Z2) 用户界面错误文案映射：服务端中文消息原样透传；JS 原始英文（Failed to fetch / TypeError 等）
   一律映射为中文兜底，永不上屏。供全站 catch(e){ toast/uiErrText38(e) } 复用。 */
function uiErrText38(e) {
  const raw = (e && typeof e === 'object' && e.message) ? String(e.message) : (typeof e === 'string' ? e : '');
  if (/[\u4e00-\u9fa5]/.test(raw)) return raw; // 已是中文消息（服务端 msg/锁定/次数提示）直接透传
  if (/failed to fetch|networkerror|network request failed|timeout|timed out|abort/i.test(raw)) return '网络连接失败，请重试';
  if (/not a function|is not defined|undefined|typeerror/i.test(raw)) return '操作失败，请重试';
  return raw ? '操作失败，请重试' : '操作失败，请重试';
}
window.uiErrText38 = uiErrText38;
/* (v1.11·I) 支付弹窗即时弹出 + 页面生命周期绑定（调用方层，不动 PinPad 本体）：
   病根：多处消费入口点击后先串行 await 网络（钱包就绪=两次 /wallet/me、试算/探针/重拉列表），
   键盘半天不弹；用户退出页面后异步回调回来又无条件弹窗（迟到弹窗）。
   口径：本地先弹键盘，前置校验后台并行、提交时拦截（失败 err 人话提示、盘子留着）；
   anchor=发起按钮/页面元素，弹窗前校验其仍存活（未被移除、所在弹窗未关闭），迟到回调直接丢弃；
   generation 保证后一次点击作废前一次未决的延迟弹窗；键盘已打开时忽略连点。 */
let _payGen111 = 0;
function payAnchorAlive111(el) {
  if (!el) return true;
  if (!el.isConnected) return false;
  let _n111 = el; // (v1.14.4) 所在层已隐藏（退出充值等业务页）同样视为已离开
  while (_n111 && _n111 !== document.body) { if (_n111.classList && _n111.classList.contains('hidden')) return false; _n111 = _n111.parentElement; }
  const mm = $('modalMask');
  if (mm && mm.contains(el) && mm.classList.contains('hidden')) return false;
  return true;
}
window.payAnchorAlive111 = payAnchorAlive111;
function payInstant111(opts, onOk) {
  opts = opts || {};
  const anchor = opts.anchor || null;
  if (!payAnchorAlive111(anchor)) return false; // 发起页面已退出：丢弃迟到弹窗
  if (PinPad.isOpen()) return false; // 防连点：键盘已在屏上
  const gen = ++_payGen111;
  /* precheck 可传 Promise 或函数（提交时现算，避免旧的失败结果永久拦截重试）→ true|人话失败原因 */
  let readyPre = null;
  if (opts.needWalletReady) {
    const known = !!(typeof walletState !== 'undefined' && walletState && walletState.has_pay_password);
    const readyP = requireWalletReady().then(ok => ok ? true : '钱包还没准备好，请先设置支付密码').catch(() => '网络连接失败，请重试');
    if (!known) {
      /* 未知/未设置支付密码：可能要走「设置支付密码」流程，先弹支付盘会与设置盘打架；
         等就绪后校验 generation+页面存活再弹（用户已退出则绝不弹）。已知已设置者走下方即时弹。 */
      readyP.then(r => { if (r === true && gen === _payGen111) payInstant111({ ...opts, needWalletReady: false }, onOk); });
      return true;
    }
    readyPre = readyP;
  }
  if (anchor && anchor.classList) { anchor.classList.add('xc-pressed'); setTimeout(() => { try { anchor.classList.remove('xc-pressed'); } catch {} }, 350); }
  payPasswordModal(async (pw, err) => {
    const checks = [];
    if (readyPre) checks.push(readyPre);
    if (opts.precheck) checks.push(Promise.resolve().then(() => typeof opts.precheck === 'function' ? opts.precheck() : opts.precheck));
    if (checks.length) {
      const rs = await Promise.all(checks).catch(() => ['网络连接失败，请重试']);
      const bad = rs.find(r => r !== true);
      if (bad !== undefined) { err(typeof bad === 'string' ? bad : '校验未通过，请重试'); return; } // 提交时拦截，不绕过风控/限额/青少年等前置校验
    }
    await onOk(pw, err);
  }, opts);
  return true;
}
window.payInstant111 = payInstant111;
/* (v1.14.4) 抽奖账户（去点券）：钱包充值进抽奖账户（验支付密码、金额自定）、
 * 提现回钱包（验密码）、流水查看。两转盘共用；付费抽从账户秒扣不用再输密码。 */
window.openWheelAccount1144 = function (onDone) {
  const yuan = c => '¥' + ((Number(c) || 0) / 100).toFixed(2);
  const idem = () => 'wa_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  async function move(dir, presetYuan) {
    const label = dir === 'deposit' ? '充值抽奖账户' : '提现到钱包';
    let v = presetYuan;
    if (v == null) v = await uiPrompt(label + '金额（元，充多少自己定）', { def: '50' }); if (v == null) return; const _idemKey = idem();
    const cents = Math.round(Number(v) * 100);
    if (!cents || cents < 100) { toast('金额至少 ¥1'); return; }
    payPasswordModal(async (pw, err) => {
      try {
        const r = await api('/api/f16/wheel/account/' + dir, { method: 'POST',
          body: { amount_cents: cents, payPassword: pw, idem_key: _idemKey } });
        toast((dir === 'deposit' ? '已充值 ' : '已提现 ') + yuan(cents) + '，抽奖账户余额 ' + yuan(r.wheel_account_cents));
        if (onDone) onDone(r);
        openWheelAccount1144(onDone);
      } catch (e) { err(uiErrText38(e)); }
    }, { title: label, sub: (dir === 'deposit' ? '从钱包充值 ' : '提现回钱包 ') + yuan(cents) + ' · 验支付密码', amount_cents: cents });
  }
  (async () => {
    let d = null, led = null;
    try { d = await api('/api/f16/wheel/account'); } catch {}
    try { led = await api('/api/f16/wheel/account/ledger?size=20'); } catch {}
    if (!d) { openModal('<h3>抽奖账户</h3><div class="empty-tip">加载失败，请检查网络后重试</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button><button class="primary" onclick="openWheelAccount1144()">重试</button></div>'); return; } const bal = d.wheel_account_cents;
    const price = d && d.paid_price_cents != null ? d.paid_price_cents : 1000;
    const typeName = { deposit: '充值', withdraw: '提现', spin: '付费抽奖', exchange: '兑换次数', prize: '中奖' };
    const rows = ((led && led.list) || []).map(x =>
      `<div class="list-item"><div class="grow"><div class="name">${esc(typeName[x.type] || x.type)} ${x.delta_cents >= 0 ? '+' : ''}${yuan(x.delta_cents)}</div>` +
      `<div class="preview">${esc(x.note || '')} · 余额 ${yuan(x.balance_after_cents)} · ${fmtTime(x.created_at)}</div></div></div>`).join('');
    openModal(`<h3>抽奖账户</h3>
      <p style="color:var(--muted);font-size:13px;line-height:1.7;">两个转盘共用一个抽奖账户。每日免费 10 次，免费用完付费抽 ${yuan(price)}/次从账户秒扣、不用再输密码；充值与提现验支付密码。</p>
      <div style="font-size:30px;font-weight:800;margin:10px 0;">${yuan(bal)}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        ${[10, 50, 100, 200].map(n => `<button type="button" class="ghost small" data-wa-dep="${n}">充 ¥${n}</button>`).join('')}
        <button type="button" class="primary small" id="waDepCustom">自定义充值</button>
        <button type="button" class="ghost small" id="waWithdraw">提现到钱包</button>
      </div>
      <h3 style="margin-top:14px;">账户流水</h3>${rows || '<div class="empty-tip">暂无流水，先充值再抽奖</div>'}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    document.querySelectorAll('[data-wa-dep]').forEach(b => b.onclick = () => move('deposit', Number(b.dataset.waDep)));
    const dc = $('waDepCustom'); if (dc) dc.onclick = () => move('deposit', null);
    const wd = $('waWithdraw'); if (wd) wd.onclick = () => move('withdraw', null);
  })();
};

/* 支付验证：输满 6 位自动提交；onOk(pw, err) 里 err(消息) 表示失败、盘子留着重输，正常返回则自动关盘
   (38·Z1) 统一契约：payPasswordModal(回调, opts)。历史上有调用方误传对象 {title, amount, onOk}（商城
   buyShopItem34），组件内把首参当函数调用即抛「onOk is not a function」，又被原样渲染进盘内——
   现组件兼容对象式调用（取其 onOk/title/amount_cents），且 onOk 非函数时直接拒单不崩。 */
/* 同笔支付防重开登记：fp = 调用方 payKey（订单号等，优先）或 标题+金额。
   submitting/unknown 期间同笔不许再弹支付盘；done 后短暂拦截误触重开
   （显式 payKey 拦 60 秒，标题+金额指纹只拦 2.5 秒防误伤合法连笔）。 */
const _payGuard = new Map();
window.__xcPayGuard = _payGuard;
function _payFp(opts) {
  const amt = opts.amount_cents != null ? opts.amount_cents : opts.amountCents;
  return opts.payKey ? 'k:' + opts.payKey : 't:' + (opts.title || '') + '|' + (amt == null ? '' : amt);
}
function _payGuardBlocked(opts) {
  const g = _payGuard.get(_payFp(opts));
  if (!g) return null;
  const age = Date.now() - g.at;
  if ((g.state === 'submitting' || g.state === 'unknown') && age < 180000) return '上一笔支付正在确认结果，请勿重复支付';
  if (g.state === 'asked' && age < 8000) return '上一笔支付正在处理中，请勿重复支付';
  if (g.state === 'done' && age < (opts.payKey ? 60000 : 2500)) return '已支付成功，请勿重复支付';
  return null;
}
/* 结果未知时轮询钱包账单恢复状态：提交时刻之后出现金额相符的扣款流水
   （含税/折扣口径放宽到 0.8–1.3 倍）即确认已扣款。调用方传
   opts.statusCheck（async () => true 已付 / false 明确未付 / null 未知）
   时优先用它（如订单状态接口），账单轮询作兜底。 */
async function _pollPayResult(opts, submitAt, tries) {
  const amt = opts.amount_cents != null ? opts.amount_cents : opts.amountCents;
  for (let i = 0; i < tries; i++) {
    if (typeof opts.statusCheck === 'function') {
      try { const r = await opts.statusCheck(); if (r === true) return true; if (r === false && i >= 2) return false; } catch {} // 「未付」至少复核 3 次，防处理中误判后重付
    }
    try {
      const rows = await api('/api/wallet/txns', { timeout: 8000 });
      const hit = (Array.isArray(rows) ? rows : []).some(t => t && t.amount_cents < 0 && t.created_at >= submitAt - 3000 &&
        (amt == null || (-t.amount_cents >= amt * 0.8 && -t.amount_cents <= amt * 1.3)));
      if (hit) return true;
    } catch {}
    if (i < tries - 1) await new Promise(r => setTimeout(r, 2500));
  }
  return null;
}
function payPasswordModal(onOk, opts = {}) {
  if (onOk && typeof onOk === 'object') { // 兼容对象式：{ title, sub, amount/amount_cents, onOk }
    opts = { title: onOk.title, sub: onOk.sub, amount_cents: (onOk.amount_cents != null ? onOk.amount_cents : onOk.amountCents != null ? onOk.amountCents : onOk.amount), payKey: onOk.payKey, statusCheck: onOk.statusCheck, allowExempt: onOk.allowExempt, onOk: onOk.onOk };
    onOk = opts.onOk;
  }
  if (typeof onOk !== 'function') { console.error('[payPasswordModal] onOk 不是函数，已拒绝打开支付盘'); toast('支付组件暂时不可用，请重试'); return; }
  if (opts.anchor && !payAnchorAlive111(opts.anchor)) return; // (v1.11·I) 发起页面已退出，丢弃迟到弹窗
  if (PinPad.isOpen()) return; // (v1.11·I) 防连点：键盘已打开不重复弹
  const blocked = _payGuardBlocked(opts);
  if (blocked) { toast(blocked); return; } // 已扣款成功/结果确认中的同笔支付不重复弹盘
  const fp = _payFp(opts);
  PinPad.open({
    title: opts.title || '请输入支付密码', sub: opts.sub, anchor: opts.anchor || null,
    amountCents: (opts.amount_cents != null ? opts.amount_cents : opts.amountCents),
    allowExempt: opts.allowExempt,
    onComplete: async (pw, ctl) => {
      const submitAt = Date.now();
      _payGuard.set(fp, { state: 'submitting', at: submitAt });
      let erred = false, errUnknown = false, errMsg = '';
      /* 结果未知判定：超时/断网/5xx（api 层打标 unknownOutcome 并记
         __xcLastPayUnknown）。调用方把错误转成字符串 err('网络…') 时靠
         提交期间的打标识别；提交前校验失败（无打标）仍按明确失败处理。 */
      const isUnknown = e => {
        if (e && typeof e === 'object' && (e.unknownOutcome || e.code === 'TIMEOUT' || e.status >= 500)) return true;
        const m = window.__xcLastPayUnknown;
        return !!(m && m.at >= submitAt - 1000);
      };
      const fail38 = msg => {
        erred = true; errMsg = uiErrText38(msg);
        if (isUnknown(msg)) { errUnknown = true; return; } // 不 fail 重开输入，等下方轮询确认
        ctl.fail(errMsg);
      };
      try { await onOk(pw, fail38); }
      catch (e) {
        erred = true; errMsg = uiErrText38(e);
        if (isUnknown(e)) errUnknown = true; else ctl.fail(errMsg);
      }
      if (!erred) { _payGuard.set(fp, { state: 'done', at: Date.now() }); ctl.close(); return; }
      if (!errUnknown) { _payGuard.delete(fp); return; } // 明确失败（密码错误等）：盘面已恢复可重输，不拦重试
      /* 超时/延迟结果未知：绝不重弹支付盘让用户再付一遍。盘面锁在确认态
         轮询账单/订单状态；确认已扣款直接关盘报成功；确认未扣款才恢复
         输入；仍不确定则关盘明示并后台继续轮询，同笔 3 分钟内禁止重开
         （幂等键保留 10 分钟，真要重试也只入账一次）。 */
      _payGuard.set(fp, { state: 'unknown', at: submitAt });
      if (ctl.pending) ctl.pending('支付已提交，正在确认结果，请勿重复支付…');
      const r = await _pollPayResult(opts, submitAt, 10);
      if (r === true) {
        _payGuard.set(fp, { state: 'done', at: Date.now() });
        ctl.close(); toast('支付已确认成功，请勿重复支付');
        try { if (typeof walletLoad === 'function') walletLoad().catch(() => {}); } catch {}
        return;
      }
      if (r === false) { _payGuard.delete(fp); ctl.fail('已确认未扣款，可重新支付'); return; }
      ctl.close();
      toast('支付结果确认中，请稍后在钱包账单查看，请勿重复支付');
      _pollPayResult(opts, submitAt, 24).then(r2 => {
        if (r2 === true) { _payGuard.set(fp, { state: 'done', at: Date.now() }); toast('上一笔支付已确认成功，请勿重复支付'); }
        else if (r2 === false) _payGuard.delete(fp);
      }).catch(() => {});
    },
  });
}
/* 只要密码不要回调：返回 6 位密码，取消返回 null。
   调用方传 amount_cents/payKey 时同笔防重开与免密/扫脸金额口径一并生效；
   未传时按标题指纹短暂防连点（提交后 8 秒内同标题不重弹）。 */
function pinPadAsk(opts = {}) {
  if (opts.anchor && !payAnchorAlive111(opts.anchor)) return Promise.resolve(null); // (v1.11·I) 发起页面已退出，丢弃迟到弹窗
  if (PinPad.isOpen()) { toast('上一笔支付正在处理中'); return Promise.resolve(null); }
  const blocked = _payGuardBlocked(opts);
  if (blocked) { toast(blocked); return Promise.resolve(null); }
  const fp = _payFp(opts);
  return new Promise(resolve => {
    PinPad.open({
      title: opts.title || '请输入支付密码', sub: opts.sub, anchor: opts.anchor || null,
      amountCents: (opts.amount_cents != null ? opts.amount_cents : opts.amountCents),
      allowExempt: opts.allowExempt,
      onComplete: (pw, ctl) => { _payGuard.set(fp, { state: 'asked', at: Date.now() }); ctl.close(); resolve(pw); },
      onCancel: () => resolve(null),
    });
  });
}
/* 内联密码框（如贷款/开户/借条表单里的支付密码格）：点一下弹 PIN 盘，输完回填，行为与原输入框一致 */
function bindPinField(el, title) {
  if (!el || el.dataset.pinBound) return;
  /* 与下方 platformPin1237 去重：同一输入框只许一套点击绑定。
     旧版 lnPw 等框被两边各绑一次，点击连发两次 pinPadAsk，第二次撞
     PinPad.isOpen() 误报「上一笔支付正在处理中」。先到者绑定，后到者只补标题。 */
  if (title) el.dataset.pinTitle = title;
  if (el.dataset.platformPin === '1') { el.dataset.pinBound = '1'; return; }
  el.dataset.pinBound = '1'; el.dataset.platformPin = '1'; el.setAttribute('inputmode', 'none');
  el.readOnly = true;
  el.style.cursor = 'pointer';
  el.addEventListener('focus', () => el.blur());
  el.addEventListener('click', async () => {
    const pw = await pinPadAsk({ title: title || '请输入支付密码' });
    if (pw !== null) { el.value = pw; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
  });
}
/* v1.23.7 全站支付密码平台键盘：凡支付密码输入框一律只读+平台数字键盘，禁止系统输入法。
   登录/注册账号密码、登录密码验证、API Key 等非支付密码不拦截。 */
(function platformPin1237(){
  const PAY_IDS=new Set(['lnPw','soPw','iouPw','jbPw','aucPin','sellPin','kqPacketPw','kqLotPw','nfcRpPayPw','appLockPin']);
  function isPayInput(el){
    if(!el||el.tagName!=='INPUT')return false;
    if(el.dataset&&el.dataset.platformPin==='1')return true;
    const id=el.id||'', f=(el.dataset&&(el.dataset.f||el.dataset.role))||'', ph=el.placeholder||'';
    if(PAY_IDS.has(id))return true;
    if(/^(payPwd|payPw|payPassword|pay_password)$/.test(f))return true;
    if(/支付密码/.test(ph))return true;
    const lab=el.closest('.field,.l83-field,.w86-field,.a86-field,.f87-field,.e20-field,.t118-field,label');
    if(lab&&/支付密码/.test(lab.textContent||'')&&el.type==='password')return true;
    return false;
  }
  function arm(el){
    if(!isPayInput(el)||el.dataset.platformPin==='1'||el.dataset.pinBound==='1')return;
    el.dataset.platformPin='1'; el.dataset.pinBound='1'; el.readOnly=true; el.setAttribute('inputmode','none');
    el.setAttribute('autocomplete','off'); el.style.cursor='pointer';
    el.addEventListener('focus',()=>el.blur());
    el.addEventListener('click',async e=>{
      e.preventDefault(); el.blur();
      const pw=await pinPadAsk({title:el.dataset.pinTitle||'请输入支付密码',sub:'平台安全键盘 · 6 位支付密码',anchor:el});
      if(pw!==null){el.value=pw;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}
    });
  }
  function scan(root){try{(root||document).querySelectorAll('input').forEach(arm);}catch{}}
  window.__xcPlatformPin1237={isPayInput,scan};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>scan());
  else scan();
  try{new MutationObserver(ms=>{for(const m of ms)for(const n of m.addedNodes){if(n.nodeType===1){if(n.tagName==='INPUT')arm(n);else scan(n);}}}).observe(document.documentElement,{childList:true,subtree:true});}catch{}
  document.addEventListener('focusin',e=>{if(isPayInput(e.target)){arm(e.target);e.target.blur();}},true);
})();
/* 登录密码验证（后端 set-pay-password 要求）：返回登录密码字符串，取消返回 null */
function askLoginPassword(title) {
  return new Promise(resolve => {
    openModal(`<h3>${esc(title || '验证登录密码')}</h3>
    <p style="color:var(--muted); font-size:13px; line-height:1.7;">设置/修改支付密码前，需要输入你的<b>登录密码</b>验证身份。</p>
    <input id="ppLogin" type="password" placeholder="登录密码" style="width:100%;">
    <div class="m-row"><button class="ghost" id="ppLoginCancel">取消</button>
    <button class="primary" id="ppSet">确定</button></div>`);
    let _done=false; const _fin=v=>{if(!_done){_done=true;resolve(v);}};
    const _watch=setInterval(()=>{ const mm=$('modalMask'); if(!_done && (!mm || mm.classList.contains('hidden') || !$('ppLogin'))){clearInterval(_watch);_fin(null);} },300);
    $('ppLoginCancel').onclick = () => { closeModal(); _fin(null); };
    $('ppSet').onclick = () => { const v = $('ppLogin').value; closeModal(); _fin(v); };
    $('ppLogin').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('ppSet').click(); } });
    setTimeout(() => { const i = $('ppLogin'); if (i) i.focus(); }, 60);
  });
}
/* 设置 / 修改支付密码（钱包页「支付设置」入口 + 首次使用时自动引导）。成功返回 true */
async function openPaySettings() {
  /* (v1.11·I) 已知已设置支付密码时零网络直接弹旧密码盘（旧密码由服务端校验）；未知/未设置才拉钱包状态 */
  if (!(walletState && walletState.has_pay_password)) {
    try { await walletLoad(); } catch (e) { toast(uiErrText38(e)); return false; }
  }
  const has = !!(walletState && walletState.has_pay_password);
  if (has) { // 修改：先验旧支付密码（走后端二次验证接口，输错同样计入锁定次数）
    const old = await pinPadAsk({ title: '修改支付密码', sub: '先输入当前 6 位支付密码' });
    if (!old) return false;
    const v = await api('/api/f22/security/verify-paypass', { method: 'POST', body: { payPassword: old } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!v) return false;
  }
  let pw1 = null;
  for (;;) { // 输新密码 → 再输一遍确认，不一致报错重来
    pw1 = await pinPadAsk({ title: has ? '输入新的支付密码' : '设置支付密码', sub: '输入 6 位数字支付密码' });
    if (!pw1) return false;
    const pw2 = await pinPadAsk({ title: '再次输入确认', sub: '再输入一遍相同的支付密码' });
    if (!pw2) return false;
    if (pw1 === pw2) break;
    toast('两次输入不一致，请重新设置');
  }
  const loginPw = await askLoginPassword(has ? '修改支付密码' : '设置支付密码');
  if (loginPw === null) return false;
  try {
    await api('/api/wallet/set-pay-password', { method: 'POST', body: { payPassword: pw1, loginPassword: loginPw } });
    if (walletState) walletState.has_pay_password = true;
    toast(has ? '支付密码已修改' : '支付密码已设置');
    return true;
  } catch (e) { toast(uiErrText38(e)); return false; }
}
async function ensurePayPassword() {
  if (walletState && walletState.has_pay_password) return true; // (v1.11·I) 已设置不会变回未设置，零网络
  await walletLoad();
  if (walletState.has_pay_password) return true;
  toast('先设置支付密码');
  return openPaySettings();
}
async function requireWalletReady() {
  /* (v1.11·I) 旧版 walletLoad 后 ensurePayPassword 再 walletLoad，串行两次网络才弹键盘/开页；
     已知已设置时立即就绪、余额后台刷新（失败保留旧状态），扣款仍由服务端校验余额/风控/限额。 */
  if (walletState && walletState.has_pay_password) {
    const prev111 = walletState;
    walletLoad().catch(() => { if (!walletState) walletState = prev111; });
    return true;
  }
  try { await walletLoad(); } catch (e) { toast(uiErrText38(e)); return false; }
  if (walletState.has_pay_password) return true;
  toast('先设置支付密码');
  return openPaySettings();
}
window.selfUnfreeze1298 = function () { /* fix1298 钱包自助解冻:此前接口有入口无 */
  payPasswordModal(async pw => {
    const r = await api('/api/sec1248/wallet/self-unfreeze', { method: 'POST', body: { pay_password: pw } });
    toast((r && r.msg) || '已解冻');
    setTimeout(() => { const b = $('btnWallet'); if (b) b.click(); }, 400);
  }, { title: '自助解冻', sub: '输入支付密码验证本人，自动冻结验证通过立即解除' });
};
/* 钱包主页（仿微信零钱页） */
$('btnWallet').onclick = async () => {
try { await walletLoad();} catch (e) { return toast(uiErrText38(e));}
const txns = await api('/api/wallet/txns').catch(() => []);
const names = { recharge: '充值', withdraw: '提现', transfer_out: '转账-支出', transfer_in: '转账-收款', transfer_refund: '转账退回', redpacket_out: '发红包', redpacket_in: '领红包', redpacket_refund: '红包退回', admin_adjust: '管理员调整', admin_set: '管理员设定', welcome_grant: '新人礼包', shop_buy: '商城消费', loan_in: '贷款到账', loan_repay: '贷款还款', stock_in: '炒股入金', stock_out: '炒股出金', spin: '幸运转盘', jar_in: '存钱罐存入', jar_out: '存钱罐取出', transfer_fee: '转账手续费', transfer_fee_refund: '退手续费', vpay_pay_out: '即时付款', vpay_pay_in: '付款到账', vpay_fee: '付款手续费', vpay_fee_refund: '退手续费', vpay_refund_in: '退款到账', vpay_refund_out: '退款支出', vpay_freeze: '资金冻结', vpay_unfreeze: '解冻', vpay_pending_settle: '待入账到账' };
/* (J) 冻结横幅：原因明示 + 申诉指引；数据每次开钱包页都从 /api/wallet/me 现拉（no-store），解封后刷新即消失，不吃缓存 */
const fzBanner31 = walletState.frozen ? `<div style="background:#fff1f2;border:1px solid #fda4af;color:#9f1239;border-radius:12px;padding:10px 12px;margin-bottom:10px;font-size:13px;line-height:1.6;">🧊 <b>钱包已冻结</b>，暂时只能查看余额与账单<br>原因：${esc(walletState.freeze_reason || '管理员冻结')}${walletState.frozen_at ? '<br>冻结时间：' + new Date(walletState.frozen_at).toLocaleString('zh-CN') : ''}<br>如有疑问请联系站长申诉解封；自动冻结可点下方按钮自助解冻。<br><button class="ghost small" onclick="selfUnfreeze1298()" style="margin-top:6px;">自助解冻（验支付密码）</button></div>` /* fix1298 自助解冻入口 */
  : (walletState.loan_frozen ? `<div style="background:#fff1f2;border:1px solid #fda4af;color:#9f1239;border-radius:12px;padding:10px 12px;margin-bottom:10px;font-size:13px;line-height:1.6;">⛔ <b>账户因贷款逾期冻结</b>：还清全部欠款自动解冻，或联系站长处理。</div>`
  : (walletState.credit_frozen ? `<div style="background:#fffbeb;border:1px solid #fcd34d;color:#92400e;border-radius:12px;padding:10px 12px;margin-bottom:10px;font-size:13px;line-height:1.6;">⚠️ 信誉分 ${walletState.credit_score} 低于 350，钱包支出冻结中（余额还在）。处理未结清贷款可恢复，或联系站长。</div>` : ''));
openModal(`${fzBanner31}<div class="wallet-hero w38-hero">
<div class="xc-virtual-note">钱包余额为站内币，不涉及真实资金充值、提现或结算。</div>
<div class="w38-bal-label wp-label">${ic20('wallet', 15)} 零钱余额 </div>
<div class="bal w38-bal">${fmtBalBig(walletState.balance_cents)}</div>
<div class="wp-bal-sub31">可用 ${YUAN(walletState.available_cents ?? walletState.balance_cents)} · 冻结 ${YUAN(walletState.frozen_cents || 0)} · 待入账 ${YUAN(walletState.pending_cents || 0)} · 合计 ${YUAN(walletState.total_cents ?? walletState.balance_cents)}</div>
<div class="bucket-bar1246">${(() => { const av=walletState.available_cents ?? walletState.balance_cents, fz=walletState.frozen_cents||0, pd=walletState.pending_cents||0, tt=Math.max(1,av+fz+pd);
 return `<i style="width:${av/tt*100}%;background:#5B5BD6"></i><i style="width:${fz/tt*100}%;background:#F59E0B"></i><i style="width:${pd/tt*100}%;background:#0E9F6E"></i>`; })()}</div>
${walletState.balance_cents === 0 ? '<div class="board-item">奶蛙借你 ¥50 先玩 <button class="ghost small" onclick="window.openLoanF5&&openLoanF5()">去借</button></div>' : walletState.balance_cents < 10000 ? '<div class="b-meta" style="color:#D97706">余额不足 ¥100，做任务或签到可补</div>' : ''}
<div class="wp-actions w38-actions">
<button class="wp-btn wp-btn-main" onclick="rechargeFlow()">充值</button>
<button class="wp-btn w38-btn-ghost wp-btn-outline31" onclick="withdrawFlow31()">提现（虚拟币不支持）</button>
<button class="wp-btn w38-btn-ghost" onclick="window.openVpay && openVpay()">资产总览</button>
<button class="wp-btn w38-btn-ghost" onclick="openTransferPicker39()">转账</button>
<button class="wp-btn w38-btn-ghost" onclick="openLoanF5()">贷款/还款</button>
<button class="wp-btn w38-btn-ghost" onclick="openMyReceiveQr37()">收款码</button>
<button class="wp-btn w38-btn-ghost wp-btn-text31" onclick="closeModal(); $('btnWallet').click()">刷新</button>
</div>
</div>
<button type="button" class="wp-setrow wp-setrow31" id="walletPaySetRow">
<span class="wp-setrow-ic">${ic20('lock', 17)}</span><span class="wp-setrow-tx">支付设置</span>
<span class="wp-setrow-tag31">含扫脸支付</span><i class="wp-arr">›</i>
</button>
<div class="wp-sec" style="display:flex;align-items:center;justify-content:space-between;"><span>零钱明细</span><button type="button" class="ghost small" onclick="openMyReceiveQr37()">更多 · 收款码</button></div>
<div style="display:flex; gap:8px; margin:6px 0 10px;">
<select id="wpTxnType39" style="flex:0 0 118px; padding:7px; border:1px solid var(--border,#e3e6ea); border-radius:9px;">
<option value="">全部类型</option><option value="transfer_out">转账-支出</option><option value="transfer_in">转账-收款</option><option value="redpacket_out">发红包</option><option value="redpacket_in">领红包</option><option value="recharge">充值</option><option value="withdraw">提现</option><option value="deposit_in">存款存入</option><option value="deposit_out">存款取出</option><option value="tax_transfer">转账税</option><option value="loan_in">贷款到账</option><option value="loan_repay">贷款还款</option><option value="stock_in">炒股入金</option><option value="stock_out">炒股出金</option>
</select>
<input id="wpTxnQ39" placeholder="搜对方昵称/备注" style="flex:1; padding:7px 10px; border:1px solid var(--border,#e3e6ea); border-radius:9px;">
</div>
<div class="wp-txns" id="wpTxnsList39"></div>
<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
const renderTxns39 = rows => { $('wpTxnsList39').innerHTML = rows.map(t => `
<div class="wp-txn"><div class="wp-txn-main"><span class="wp-txn-name">${esc(names[t.type] || t.type)}${t.peer_name? ' · ' + esc(t.peer_name): ''}</span>
<b class="wp-txn-amt ${t.amount_cents >= 0 ? 'wp-amt-in31' : 'wp-amt-out31'}">${t.amount_cents >= 0? '+': ''}${YUAN(t.amount_cents)}</b></div>
<div class="b-meta">${esc(t.note || '')} · ${new Date(t.created_at).toLocaleString('zh-CN')}</div></div>`).join('') || '<div class="empty-tip">暂无明细</div>'; };
renderTxns39(txns);
let wpTxnTimer39 = null;
const reloadTxns39 = async () => {
const type = $('wpTxnType39').value, q = $('wpTxnQ39').value.trim();
const rows = await api('/api/wallet/txns?type=' + encodeURIComponent(type) + '&q=' + encodeURIComponent(q)).catch(() => null);
if (rows) renderTxns39(rows);
};
$('wpTxnType39').onchange = reloadTxns39;
$('wpTxnQ39').addEventListener('input', () => { clearTimeout(wpTxnTimer39); wpTxnTimer39 = setTimeout(reloadTxns39, 300); });
$('walletPaySetRow').onclick = async () => {
  /* (v1.14.3) 支付设置的人脸入口由 bundle(features52) 包装 openPaySettings；
     功能包未加载时点击会直达改支付密码、根本看不到人脸设置/录入入口。
     先加载功能包再打开，保证「含扫脸支付」入口真实可进。 */
  try { if (typeof window.__xcLoadFeatures === 'function') await window.__xcLoadFeatures(); } catch {}
  if (await openPaySettings()) { closeModal(); $('btnWallet').click(); }
};
};
async function rechargeFlow() {
openModal(`<h3>充值</h3>
<p style="color:var(--muted); font-size:12.5px;">演示充值：点金额后需确认，余额为站内虚拟币、非真实人民币到账。或点「自定义」输入其他金额。</p>
<div class="preset-grid">${[10, 20, 50, 100, 200, 500].map(v => `<button class="ghost" onclick="doRecharge(${v * 100})">¥${v}</button>`).join('')}
<button class="ghost" onclick="customRecharge()">自定义</button></div>
<div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>`);
}
async function doRecharge(cents) {
if (!(await uiConfirm('确认演示充值 ' + YUAN(cents) + '？这是站内虚拟币，不是真实到账。'))) return;
try { const d = await api('/api/wallet/recharge', { method: 'POST', idem: true, body: { amount_cents: cents}}); toast('演示充值成功，余额 ' + YUAN(d.balance_cents)); closeModal();}
catch (e) { toast(uiErrText38(e));}
}
async function customRecharge() {
const v = await uiPrompt('输入充值金额（元）：', { def: '10' });
if (!v) return;
const cents = Math.round(parseFloat(v) * 100);
if (!cents || cents <= 0) return toast('金额不正确');
doRecharge(cents);
}
/* (31) 提现：真实演示流程——输金额 → 支付验证（密码/扫脸）→ 服务端账本扣款并生成「提现」账单 → 回钱包页刷新余额与明细 */
async function withdrawFlow31() {
/* 纯虚拟口径：无提现到外部（服务端 /api/wallet/withdraw 同步返回 VIRTUAL_WITHDRAW_DISABLED） */
openModal(`<h3>提现</h3>
<p style="color:var(--muted); font-size:12.5px; line-height:1.8;">站内币不支持提现到外部，余额只能在站内使用。<br>可用 ${YUAN(walletState ? walletState.balance_cents : 0)} · 冻结 ${YUAN(walletState ? (walletState.frozen_cents || 0) : 0)} · 待入账 ${YUAN(walletState ? (walletState.pending_cents || 0) : 0)}</p>
<div class="m-row"><button class="ghost" onclick="closeModal(); $('btnWallet').click()">返回钱包</button>
<button class="primary" onclick="window.openVpay && openVpay()">资产总览</button></div>`);
}
/* 转账（(39) 通用化：私聊按钮与钱包页常用收款人共用同一流程）
 * 确认前先拉服务端预览（实付/优惠/税/合计同一口径），开了转账人脸验证且达门槛时
 * 先走人脸（凭证绑定收款人+金额），取消/失败可改用支付密码。 */
window.walletTransferTo39 = async function (toId, toName) {
/* (v1.11·I) 先开页、校验并行：旧版串行等钱包就绪+人脸配置两次网络才弹转账页，退出后还会迟到弹窗 */
const readyP111 = requireWalletReady().catch(() => false);
const faceCfgP111 = api('/api/wallet/face-settings').catch(() => null);
openModal(`<h3>转账给 ${esc(toName || '对方')}</h3>
<p style="color:var(--muted); font-size:12.5px;">当前余额 <span id="tfBal111">${walletState ? YUAN(walletState.balance_cents) : '加载中…'}</span> · </p>
<input id="tfAmt" type="number" min="0.01" step="0.01" placeholder="¥ 转账金额" style="width:100%; font-size:20px; margin:10px 0 8px;">
<input id="tfNote" placeholder="转账备注（可选）" style="width:100%;">
<div id="tfDisc" style="display:none; color:#e91e63; font-size:13.5px; margin-top:8px;"></div>
<div id="tfPrev" style="display:none; color:var(--muted); font-size:13px; margin-top:8px; line-height:1.7;"></div>
<div id="tfMsg" style="color:var(--badge); min-height:20px; margin-top:6px;"></div>
<div class="m-row"><button class="ghost" onclick="closeModal()">取消</button>
<button class="primary" id="tfGo">确认转账</button></div>`);
let tfBp = (walletState && walletState.transfer_discount_bp) || 10000;
readyP111.then(() => { if (walletState) { tfBp = walletState.transfer_discount_bp || 10000; const b = $('tfBal111'); if (b) b.textContent = YUAN(walletState.balance_cents); } });
const tfPaid = c => tfBp >= 10000 ? c : Math.max(1, Math.floor(c * tfBp / 10000));
let tfPreview = null, tfPrevTimer = null;
const tfUpd = () => {
const c = Math.round(parseFloat($('tfAmt').value) * 100);
if (tfBp < 10000 && c > 0) { const p = tfPaid(c); $('tfDisc').style.display = 'block'; $('tfDisc').textContent = `🎀 转账优惠 ${(tfBp / 1000)} 折：实付 ${YUAN(p)} · 对方到账 ${YUAN(c)} · 平台补贴 ${YUAN(c - p)}`; }
else $('tfDisc').style.display = 'none';
/* (39) 税费预览：向服务端要与扣款同一口径的预览，确认前就知道实扣多少 */
clearTimeout(tfPrevTimer);
if (!c || c <= 0) { tfPreview = null; $('tfPrev').style.display = 'none'; return; }
/* v1.23.19 输入即时显示（不等服务端预览）：实付+手续费=总计、档位、余额够不够，
   与服务端累进四档同一公式（200内免/0.1%/0.3%/0.5%，只对超200部分）；预览回来再校准 */
{ const bp1249 = c <= 20000 ? 0 : c <= 500000 ? 10 : c <= 5000000 ? 30 : 50;
  const fee1249 = Math.floor(Math.max(0, c - 20000) * bp1249 / 10000);
  const paid1249 = tfPaid(c), total1249 = paid1249 + fee1249;
  const bal1249 = walletState ? walletState.balance_cents : null;
  const lines1249 = [`转账金额 ${YUAN(c)} · 实付 ${YUAN(paid1249)}`,
    `手续费 ${YUAN(fee1249)}（${bp1249 === 0 ? '200元内免手续费' : '档位 ' + (bp1249 / 100) + '%，只对超200元部分'}）`,
    `实扣合计 ${YUAN(total1249)} · 对方到账 ${YUAN(c)}` + (bal1249 == null ? '' : bal1249 >= total1249 ? ` · 余额 ${YUAN(bal1249)} 够付` : ` · 余额 ${YUAN(bal1249)} 不够，还差 ${YUAN(total1249 - bal1249)}`)];
  $('tfPrev').innerHTML = lines1249.map(esc).join('<br>');
  $('tfPrev').style.display = 'block';
  $('tfMsg').textContent = (bal1249 != null && bal1249 < total1249) ? '余额不足：实付+手续费合计 ' + YUAN(total1249) : '';
}
tfPrevTimer = setTimeout(async () => {
const pv = await api('/api/wallet/transfer/preview?amount_cents=' + c + '&to=' + encodeURIComponent(toId)).catch(() => null);
if (!pv || Math.round(parseFloat($('tfAmt').value) * 100) !== c) return;
tfPreview = pv;
const lines = [`转账金额 ${YUAN(pv.amount_cents)}`,
`手续费 ${YUAN(pv.tax_cents + (pv.fee_cents || 0))}（累进：200元内免，200-5000元0.1%，5000-5万元0.3%，5万元以上0.5%）`,
`实扣合计 ${YUAN(pv.total_debit_cents)} · 对方到账 ${YUAN(pv.amount_cents)}${pv.discount_cents > 0 ? `（含平台补贴 ${YUAN(pv.discount_cents)}）` : ''}`];
if (pv.subsidy_capped && pv.subsidy_note) lines.push(pv.subsidy_note);
lines.push(pv.sufficient ? `余额 ${YUAN(pv.balance_cents)} 够付` : `余额 ${YUAN(pv.balance_cents)} 不够，还差 ${YUAN(pv.total_debit_cents - pv.balance_cents)}`);
if (pv.face_required) lines.push('🔐 已开启转账人脸验证：确认后先刷脸（也可改用支付密码）');
else if (pv.large_verify) lines.push('🔐 大额转账：需支付密码或人脸验证');
$('tfPrev').innerHTML = lines.map(esc).join('<br>');
$('tfPrev').style.display = 'block';
}, 280);
};
$('tfAmt').addEventListener('input', tfUpd);
function tfSuccess(cents, d) {
closeModal();
openModal(`<div style="text-align:center; padding:18px 0;">
<div style="font-size:52px;">✅</div><h3>转账成功</h3>
<div style="font-size:30px; font-weight:800; margin:8px 0;">${YUAN(cents)}</div>
<div style="color:var(--muted); font-size:13px; line-height:1.9;">收款方：${esc(toName || '')}<br>单号：XC${Date.now()}${d.transferId}<br>${d.discount_cents > 0 ? `实付 ${YUAN(d.paid_cents)} · 平台补贴 ${YUAN(d.discount_cents)}（已优惠）<br>` : ''}${d.tax_cents > 0 ? `手续费 ${YUAN(d.tax_cents)}<br>` : ''}${d.fee_cents > 0 ? `手续费 ${YUAN(d.fee_cents)}<br>` : ''}对方 24 小时内点击收款（待入账），过期自动退回</div>
<div class="m-row" style="justify-content:center;"><button class="primary" onclick="closeModal()">完成</button></div></div>`);
try { loadHistory(); } catch {}
}
$('tfGo').onclick = async () => {
const cents = Math.round(parseFloat($('tfAmt').value) * 100);
if (!cents || cents <= 0) { $('tfMsg').textContent = '金额必须大于 0'; return;}
const needTotal = tfPreview && tfPreview.amount_cents === cents ? tfPreview.total_debit_cents : tfPaid(cents);
if (walletState && needTotal > walletState.balance_cents) { $('tfMsg').textContent = '余额不足，先去钱包充值'; return;}
const note = $('tfNote').value.trim();
const doPw = () => payInstant111({ anchor: $('tfGo'), amount_cents: tfPaid(cents), needWalletReady: true,
  precheck: () => readyP111.then(ok => (ok || (walletState && walletState.has_pay_password)) ? (walletState && needTotal > walletState.balance_cents ? '余额不足，先去钱包充值' : true) : '钱包还没准备好，请先设置支付密码') }, async (pw, err) => {
try {
const d = await api('/api/wallet/transfer', { method: 'POST', idem: true, body: { to: toId, amount_cents: cents, note, payPassword: pw}});
tfSuccess(cents, d);
} catch (e) { err(e.message);}
});
/* 人脸 step-up：开了开关且达门槛 → 先刷脸换绑定票据；取消/失败回落支付密码。
   配置在开页时已并行拉取（填金额期间完成），此处 await 通常零等待；页面已退出则丢弃，不迟到弹窗。 */
const faceCfg = await faceCfgP111;
if (!payAnchorAlive111($('tfGo'))) return;
const faceNeed = faceCfg && faceCfg.trade_face_effective !== false && faceCfg.transfer_face_on && cents >= (faceCfg.threshold_cents || 20000); /* (v1.23.3) 交易人脸关则密码直转 */
if (faceNeed && typeof window.faceVerify52 === 'function') {
$('tfMsg').textContent = '';
try {
const vr = await window.faceVerify52('pay');
if (vr && vr.ticket) {
const pr = await api('/api/face/transfer-proof', { method: 'POST', body: { face_ticket: vr.ticket, to: toId, amount_cents: cents } });
const d = await api('/api/wallet/transfer', { method: 'POST', idem: true, body: { to: toId, amount_cents: cents, note, face_proof: pr.proof } });
return tfSuccess(cents, d);
}
} catch (e) { $('tfMsg').textContent = (e.message || '人脸验证未通过') + '，可改用支付密码'; }
}
doPw();
};
};
/* (39) 常用收款人选择（钱包页入口）：最近转账对象一键再转 */
window.openTransferPicker39 = async function () {
const d = await api('/api/wallet/transfer/contacts').catch(() => null);
const list = (d && d.contacts) || [];
openModal(`<h3>转账</h3>
<p style="color:var(--muted); font-size:12.5px;">常用收款人（最近转账）</p>
<div>${list.map(c => `<button type="button" class="wp-setrow" style="width:100%" data-xcarg1="${esc(c.username || '')}" onclick="closeModal(); walletTransferTo39(${c.user_id}, this.dataset.xcarg1)"><span class="wp-setrow-tx">${esc(c.username || ('用户' + c.user_id))}</span><span style="color:var(--muted); font-size:12px;">转过 ${c.times} 次 · ${new Date(c.last_at).toLocaleDateString('zh-CN')}</span><i class="wp-arr">›</i></button>`).join('') || '<div class="empty-tip">暂无转账记录，去私聊里给好友转账后这里会出现快捷入口</div>'}</div>
<div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>`);
};
$('btnTransfer').onclick = async () => {
if (!currentChat || currentChat.kind!== 'private') return toast('转账只能在私聊里用');
walletTransferTo39(currentChat.id, currentChat.name);
};
async function openTransfer(tid) {
try {
const t = await api('/api/wallet/transfer/' + tid);
const st = { pending: '待收款', claimed: '已收款', refunded: '已退回'}[t.status];
openModal(`<div style="text-align:center; padding:14px 0;">
<div style="font-size:44px;">💸</div>
<div style="font-size:32px; font-weight:800; margin:6px 0;">${YUAN(t.amount_cents)}</div>
<div style="color:var(--muted); font-size:13px; line-height:1.9;">${esc(t.from_name)} → ${esc(t.to_name)}<br>${esc(t.note || '转账')} · 状态：${st}<br>单号 ${esc(t.order_no)}${t.discount_cents > 0 ? `<br>🎀 转账优惠：实付 ${YUAN(t.paid_cents)} · 平台补贴 ${YUAN(t.discount_cents)}` : ''}</div>
${t.status === 'pending' && t.to_id === me.id? '<button class="primary" id="tfClaim" style="margin-top:12px;">点击收款</button>': ''}
<div class="m-row" style="justify-content:center;"><button class="ghost" onclick="closeModal()">关闭</button></div></div>`);
const btn = $('tfClaim');
if (btn) btn.onclick = async () => {
if (btn.disabled) return; btn.disabled = true; btn.textContent = '收款中…';
try { const d = await api('/api/wallet/transfer/' + tid + '/claim', { method: 'POST'}); toast('已收款 ✅ 余额 ' + YUAN(d.balance_cents)); closeModal();}
catch (e) { btn.disabled = false; btn.textContent = '点击收款'; toast(uiErrText38(e));}
};
} catch (e) { toast(uiErrText38(e));}
}
/* 红包 */
$('btnRedpacket').onclick = async () => {
if (!currentChat) return toast('先进一个会话');
/* (v1.11·I) 先开页、就绪校验并行（填金额期间完成）：旧版等两次网络才开页，退出后还会迟到弹窗 */
const readyP111 = requireWalletReady().catch(() => false);
const isGroup = currentChat.kind === 'group';
openModal(`<h3>发红包 🧧</h3>
<p style="color:var(--muted); font-size:12.5px;">余额 <span id="rpBal111">${walletState ? YUAN(walletState.balance_cents) : '加载中…'}</span> · </p>
<div class="row" style="margin:10px 0;">
<button class="ghost small" id="rpModeLucky">🍀 拼手气红包</button>
<button class="ghost small" id="rpModeEqual">🎯 普通等额红包</button>
<span id="rpModeTip" style="font-size:12px; color:var(--muted);">拼手气：金额随机</span>
</div>
${isGroup? '<input id="rpCount" type="number" min="1" max="100" value="5" placeholder="红包个数" style="width:100%; margin-bottom:8px;">': ''}
<input id="rpTotal" type="number" min="0.01" step="0.01" placeholder="¥ 总金额" style="width:100%; font-size:19px; margin-bottom:8px;">
<input id="rpBless" placeholder="祝福语" value="恭喜发财，大吉大利" style="width:100%;">
<div id="rpMsg" style="color:var(--badge); min-height:20px; margin-top:6px;"></div>
<div class="m-row"><button class="ghost" onclick="closeModal()">取消</button>
<button class="primary" id="rpGo" style="background:linear-gradient(135deg,#f2541b,#e33e12);">塞钱进红包</button></div>`);
let mode = 'lucky';
const setMode = m => { mode = m; $('rpModeTip').textContent = m === 'lucky'? '拼手气：金额随机': '普通：每人等额'; $('rpModeLucky').classList.toggle('primary', m === 'lucky'); $('rpModeEqual').classList.toggle('primary', m === 'equal');};
setMode('lucky');
readyP111.then(() => { const b = $('rpBal111'); if (b && walletState) b.textContent = YUAN(walletState.balance_cents); });
$('rpModeLucky').onclick = () => setMode('lucky');
$('rpModeEqual').onclick = () => setMode('equal');
$('rpGo').onclick = () => {
const total = Math.round(parseFloat($('rpTotal').value) * 100);
const count = isGroup? Math.floor(Number($('rpCount').value) || 1): 1;
if (!total || total <= 0) { $('rpMsg').textContent = '金额必须大于 0'; return;}
if (total < count) { $('rpMsg').textContent = '总金额至少保证每人 ¥0.01'; return;}
if (walletState && total > walletState.balance_cents) { $('rpMsg').textContent = '余额不足'; return;}
/* (v1.11·I) 点击即弹键盘；钱包就绪/最新余额后台并行，提交时拦截（服务端另验余额/风控/限额/青少年） */
payInstant111({ anchor: $('rpGo'), amount_cents: total, needWalletReady: true,
  precheck: () => readyP111.then(ok => (ok || (walletState && walletState.has_pay_password)) ? (walletState && total > walletState.balance_cents ? '余额不足' : true) : '钱包还没准备好，请先设置支付密码') }, async (pw, err) => {
try {
await api('/api/wallet/redpacket/send', { method: 'POST', idem: true, body: { chatKind: currentChat.kind, targetId: currentChat.id, mode, total_cents: total, count, blessing: $('rpBless').value.trim(), payPassword: pw}});
closeModal(); toast('红包已发出 🧧'); loadHistory();
} catch (e) { err(e.message);}
});
};
};
async function openRedpacket(pid) {
try {
const p = await api('/api/wallet/redpacket/' + pid);
const canClaim = p.status === 'active' &&!p.my_claim &&!(p.chat_kind === 'private' && p.sender_id === me.id);
openModal(`<div style="text-align:center; padding:8px 0;">
<img class="avatar" src="${avatarUrl(p.sender_avatar, p.sender_name)}" style="width:56px; height:56px;">
<div style="margin-top:6px;">${esc(p.sender_name)} 的红包</div>
<div style="font-size:19px; font-weight:700; margin:6px 0;">${esc(p.blessing)}</div>
${p.my_claim? `<div style="font-size:34px; font-weight:800; color:#f2541b;">${YUAN(p.my_claim)}</div><div style="color:var(--muted); font-size:12.5px;">已存入零钱（演示）</div>`
: p.status!== 'active'? `<div style="color:var(--muted);">${p.status === 'finished'? '红包已抢完': '红包已过期，余额已退回'}</div>`
: canClaim? '<button class="primary" id="rpClaim" style="width:92px; height:92px; border-radius:50%; font-size:30px; background:linear-gradient(135deg,#f7b731,#ee7d06);">開</button><div style="color:var(--muted); font-size:12px; margin-top:6px;">点 開 领红包</div>'
: '<div style="color:var(--muted);">看看大家的手气</div>'}
<div style="text-align:left; margin-top:16px;">
<div style="font-size:12.5px; color:var(--muted); margin-bottom:6px;">已领取 ${p.claims.length}/${p.count} 个，共 ${YUAN(p.claims.reduce((s, c) => s + c.amount_cents, 0))}/${YUAN(p.total_cents)}</div>
${p.claims.map(c => `<div class="board-item"><div style="display:flex; justify-content:space-between;"><span>${esc(c.username)}</span><b>${YUAN(c.amount_cents)}</b></div><div class="b-meta">${fmtTime(c.created_at)}</div></div>`).join('')}
</div>
<div class="m-row" style="justify-content:center;"><button class="ghost" onclick="closeModal()">关闭</button></div></div>`);
const btn = $('rpClaim');
if (btn) btn.onclick = async () => {
if (btn.disabled) return; btn.disabled = true;
btn.textContent = '🎉';
try {
const d = await api('/api/wallet/redpacket/' + pid + '/claim', { method: 'POST'});
toast('抢到 ' + YUAN(d.amount_cents) + ' 🧧');
setTimeout(() => openRedpacket(pid), 450);
} catch (e) { toast(uiErrText38(e)); openRedpacket(pid);}
};
} catch (e) { toast(uiErrText38(e));}
}
/* 位置 + 名片 */
$('btnLocation').onclick = () => {
if (!navigator.geolocation) return toast('浏览器不支持定位');
navigator.geolocation.getCurrentPosition(pos => {
sendPayload({ type: 'location', content: JSON.stringify({ lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6), name: '我的位置'})});
}, () => toast('定位失败，请允许定位权限'));
};
$('btnCard').onclick = () => {
if (!currentChat) return;
sendPayload({ type: 'contact', content: JSON.stringify({ userId: me.id, username: me.username, avatar: me.avatar})});
};
/* ---------- 在线状态 + 心情 ---------- */
const MOODS = [['🐠', '好运锦鲤'], ['🙏', '水逆退散'], ['🌞', '嗨到飞起'], ['🌸', '元气满满'], ['😶', '一言难尽'], ['🌀', '难得糊涂'], ['😔', 'emo中'], ['🎃', '我太难了'], ['🪷', '我想开了'], ['💣', '我没事'], ['🧊', '想静静'], ['🥥', '悠哉哉']];
function renderMoods() {
const row = $('moodRow');
if (!row) return;
row.innerHTML = MOODS.map(([e, t]) => `<button type="button" class="ghost small" data-mood="${e} ${t}">${e} ${t}</button>`).join('') +
'<button type="button" class="ghost small" data-mood="">清除心情</button>';
row.querySelectorAll('button').forEach(b => b.onclick = async () => {
await api('/api/auth/presence', { method: 'PUT', body: { mood: b.dataset.mood}});
me.mood = b.dataset.mood;
toast(b.dataset.mood? '心情已设置：' + b.dataset.mood: '心情已清除');
});
}
renderMoods();
function syncPresenceControls() {
  if (!me) return;
  const p = $('setPresence'); if (p && me.presence_mode) p.value = me.presence_mode;
  const n = $('setNetStatus'); if (n) n.value = me.net_status || '';
}
$('setPresence').onchange = async () => { await api('/api/auth/presence', { method: 'PUT', body: { presence: $('setPresence').value}}); me.presence_mode = $('setPresence').value; toast('状态已更新');};
$('setNetStatus').onchange = async () => { await api('/api/auth/presence', { method: 'PUT', body: { net_status: $('setNetStatus').value}}); me.net_status = $('setNetStatus').value; toast('网络状态展示已更新');};
function presenceLabel(u) {
if (!u) return '';
if (u.presence_mode === 'invisible' ||!u.online) return '○ 离线';
const dot = { online: '🟢', busy: '🔴 忙碌', away: '🟡 离开', dnd: '🌙 请勿打扰'}[u.presence_mode || 'online'] || '🟢';
const net = u.net_status? u.net_status + ' ': '';
return `${dot === '🟢'? '🟢 ' + net + '在线': dot}${u.mood? ' · ' + u.mood: ''}`;
}
/* ---------- 多账号切换 ---------- */
function savedAccounts() { try { return JSON.parse(localStorage.getItem('xc_accounts') || '[]');} catch { return [];}}
function rememberAccount() {
if (!me ||!token) return;
const list = savedAccounts().filter(a => a.id!== me.id);
list.unshift({ id: me.id, account: me.account, username: me.username, avatar: me.avatar, token, refreshToken: localStorage.getItem('xc_refresh') || '' });
localStorage.setItem('xc_accounts', JSON.stringify(list.slice(0, 6)));
}
/* (35·E) 切换账号整改：玻璃面板 + 当前账号卡 + 切换两步确认（防误触/防重复）+ 退出独立确认 */
function closeModalDissolve35() {
  const box = document.getElementById('modalBox');
  if (box && window.DissolveFX) { try { window.DissolveFX.play(box, {}); } catch {} }
  closeModal();
}
$('btnAccounts').onclick = () => {
rememberAccount();
const list = savedAccounts();
const cur = list.find(a => a.id === me.id) || { username: me.username, account: me.account, avatar: me.avatar, id: me.id };
const others = list.filter(a => a.id !== me.id);
openModal(`<h3>切换账号</h3>
<div class="acct35-cur">
  <img class="avatar" src="${avatarUrl(cur.avatar, cur.username)}">
  <div class="grow"><div class="name">${esc(cur.account || cur.username)}<span class="acct35-tag">当前</span></div><div class="preview">${esc(cur.username)}</div></div>
  <button class="ghost small acct35-outline" onclick="askLogout35()">退出登录</button>
</div>
${others.map(a => `<div class="list-item acct35-row" onclick="askSwitchAccount35(${a.id})"><img class="avatar" src="${avatarUrl(a.avatar, a.username)}">
<div class="grow"><div class="name">${esc(a.username)}</div><div class="preview">${esc(a.account)}</div></div>
<button class="ghost small" onclick="event.stopPropagation(); forgetAccount(${a.id});">移除</button></div>`).join('') || '<div class="empty-tip">暂无其他保存的账号</div>'}
<div class="m-row acct35-bottom">
  <button class="ghost" onclick="rememberAccount(); closeModalDissolve35(); logout(true);">登录另一个账号</button>
  <button class="ghost danger-outline" onclick="askLogout35()">退出当前账号</button>
</div>
<div class="m-row"><button class="ghost" onclick="closeModalDissolve35()">关闭</button></div>
<p style="color:var(--muted); font-size:12px;">切换会用保存在本机的登录态直接进入，不用重新输密码；公共设备上请慎用。</p>`);
};
function askSwitchAccount35(id) {
const a = savedAccounts().find(x => x.id === id);
if (!a) return;
openModal(`<h3>切换账号</h3>
<div class="acct35-cur"><img class="avatar" src="${avatarUrl(a.avatar, a.username)}">
<div class="grow"><div class="name">${esc(a.username)}</div><div class="preview">${esc(a.account)}</div></div></div>
<p style="font-size:14.5px; margin:10px 0;">确定要切换到该账号吗？</p>
<div class="m-row"><button class="ghost" id="swCancel35" onclick="closeModalDissolve35(); document.getElementById('btnAccounts').click();">取消</button>
<button class="primary" id="swOk35" onclick="doSwitchAccount35(${a.id}, this)">确定切换</button></div>`);
}
function doSwitchAccount35(id, btn) {
if (btn) { btn.disabled = true; btn.textContent = '切换中…'; }
document.querySelectorAll('#modalBox button').forEach(b => { b.disabled = true; });
switchAccount(id);
}
function askLogout35() {
openModal(`<h3>退出登录</h3>
<p style="font-size:14.5px; margin:10px 0;">确定要退出当前账号吗？退出后将清除本机保存的该账号登录态，需要重新输入密码登录。</p>
<div class="m-row"><button class="ghost" onclick="closeModalDissolve35(); document.getElementById('btnAccounts').click();">取消</button>
<button class="primary" id="loOk35" onclick="doLogout35(this)">退出登录</button></div>`);
}
function doLogout35(btn) {
if (btn) { btn.disabled = true; btn.textContent = '退出中…'; }
try { localStorage.setItem('xc_accounts', JSON.stringify(savedAccounts().filter(a => a.id !== me.id))); } catch {}
closeModal();
logout();
}
/* (R1) 多账号本地数据隔离：草稿/置顶/偏好等 xc_* 本地键按账号分命名空间存放，
   切换时先封存当前账号、再解封目标账号，杜绝 A 账号看到 B 账号的草稿与本地状态。
   全局键（令牌、账号列表、命名空间本体、E2EE 私钥——本身已按 uid 命名）不参与封存。 */
const XC_GLOBAL_KEYS = ['xc_token', 'xc_refresh', 'xc_accounts'];
function xcStashCurrent() {
  try {
    if (!me || !me.id) return;
    const pack = {};
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('xc_') || XC_GLOBAL_KEYS.includes(k) || k.startsWith('xc_ns_') || k.startsWith('xc_e2ee_')) continue;
      pack[k] = localStorage.getItem(k);
      localStorage.removeItem(k);
    }
    localStorage.setItem('xc_ns_' + me.id, JSON.stringify(pack));
  } catch {}
}
function xcRestoreFor(uid) {
  try {
    const raw = localStorage.getItem('xc_ns_' + uid);
    if (!raw) return;
    const pack = JSON.parse(raw || '{}');
    Object.entries(pack).forEach(([k, v]) => { if (v !== null) localStorage.setItem(k, v); });
  } catch {}
}
function switchAccount(id) {
const a = savedAccounts().find(x => x.id === id);
if (!a) return;
xcStashCurrent();
localStorage.setItem('xc_token', a.token);
if (a.refreshToken) localStorage.setItem('xc_refresh', a.refreshToken); else localStorage.removeItem('xc_refresh');
xcRestoreFor(id);
location.reload();
}
function forgetAccount(id) {
localStorage.setItem('xc_accounts', JSON.stringify(savedAccounts().filter(a => a.id!== id)));
$('btnAccounts').click();
}
/* ---------- 媒体解码工具 ---------- */
$('btnMediaTools').onclick = () => {
openModal(`<h3>🧰 媒体解码工具</h3>
<h4>🖼 图片解码 / 转码</h4>
<p style="color:var(--muted); font-size:12.5px;">本地解码图片，查看真实格式与尺寸，一键转 PNG / JPG / WebP（浏览器原生解码，最快）。</p>
<label class="ghost small">选择图片<input type="file" id="mtImg" accept="image/*" hidden></label>
<div id="mtImgInfo" style="font-size:13px; margin:8px 0; line-height:1.8;"></div>
<div class="row"><select id="mtFmt"><option value="image/png">转 PNG</option><option value="image/jpeg">转 JPG</option><option value="image/webp">转 WebP</option></select>
<button class="primary small" id="mtConv">转换并下载</button></div>
<h4 style="margin-top:18px;">🎬 视频解码信息</h4>
<p style="color:var(--muted); font-size:12.5px;">读取视频元数据、截取任意一帧为图片，并检测本机浏览器支持的解码格式。</p>
<label class="ghost small">选择视频<input type="file" id="mtVid" accept="video/*" hidden></label>
<div id="mtVidInfo" style="font-size:13px; margin:8px 0; line-height:1.8;"></div>
<div class="row"><button class="ghost small" id="mtSnap">截取当前帧为图片</button></div>
<video id="mtVideo" controls style="width:100%; margin-top:10px; border-radius:12px;" class="hidden"></video>
<div id="mtCodec" style="font-size:12px; color:var(--muted); margin-top:10px; line-height:1.8;"></div>
<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
let imgObj = null;
$('mtImg').onchange = e => {
const f = e.target.files[0]; if (!f) return;
const url = URL.createObjectURL(f);
const im = new Image();
im.onload = () => {
imgObj = im;
$('mtImgInfo').innerHTML = `文件名：${esc(f.name)}<br>真实格式：${esc(f.type || '未知')} · 大小：${(f.size / 1024).toFixed(1)} KB<br>分辨率：${im.naturalWidth} × ${im.naturalHeight}`;
};
im.src = url;
};
$('mtConv').onclick = () => {
if (!imgObj) return toast('先选一张图片');
const c = document.createElement('canvas');
c.width = imgObj.naturalWidth; c.height = imgObj.naturalHeight;
c.getContext('2d').drawImage(imgObj, 0, 0);
c.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'converted.' + $('mtFmt').value.split('/')[1]; a.click();}, $('mtFmt').value, 0.92);
};
let vidUrl = null;
$('mtVid').onchange = e => {
const f = e.target.files[0]; if (!f) return;
vidUrl = URL.createObjectURL(f);
const v = $('mtVideo');
v.src = vidUrl; v.classList.remove('hidden');
v.onloadedmetadata = () => {
$('mtVidInfo').innerHTML = `文件名：${esc(f.name)}<br>容器格式：${esc(f.type || '未知')} · 大小：${(f.size / 1048576).toFixed(2)} MB<br>分辨率：${v.videoWidth} × ${v.videoHeight} · 时长：${v.duration.toFixed(1)} 秒`;
const codecs = ['video/mp4; codecs="avc1.640028, mp4a.40.2"', 'video/mp4; codecs="hev1.1.6.L93.B0"', 'video/webm; codecs="vp9, opus"', 'video/webm; codecs="vp8, vorbis"', 'video/mp4; codecs="av01.0.05M.08"'];
$('mtCodec').innerHTML = '本机解码支持：<br>' + codecs.map(c => `${(window.MediaSource? MediaSource.isTypeSupported(c): v.canPlayType(c))? '✅': '❌'} ${esc(c)}`).join('<br>');
};
};
$('mtSnap').onclick = () => {
const v = $('mtVideo');
if (!v.videoWidth) return toast('先选视频并播放到想截的那一帧');
const c = document.createElement('canvas');
c.width = v.videoWidth; c.height = v.videoHeight;
c.getContext('2d').drawImage(v, 0, 0);
c.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'frame.png'; a.click();}, 'image/png');
};
};
/* ---------- 聊天 DIY ---------- */
/* 气泡皮肤工艺（与装扮中心预览共用同一套参数）：按款式名第 3 段映射 */
const BUBBLE_FINISH = { '柔光': 'soft', '果冻': 'jelly', '幻彩': 'irid', '典藏': 'cole', '传说': 'legend' };
function bubbleFinishOf(name) { const seg = String(name || '').split('·'); return BUBBLE_FINISH[(seg[2] || '').trim()] || ''; }
function bubbleTextOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '')); if (!m) return '';
  const n = parseInt(m[1], 16), r = (n >> 16) & 255, gg = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * gg + 0.114 * b) > 150 ? '#1f2a1a' : '#ffffff';
}
function applyDiy() {
const g = k => localStorage.getItem('xc_diy_' + k);
if (g('bme')) document.documentElement.style.setProperty('--bubble-me', g('bme'));
document.body.dataset.bf = g('bme') ? (g('bme_finish') || 'soft') : '';
const btx = g('bme') ? bubbleTextOn(g('bme')) : '';
if (btx) document.documentElement.style.setProperty('--bubble-me-text', btx);
if (g('bother')) document.documentElement.style.setProperty('--bubble-other', g('bother'));
document.body.classList.toggle('diy-square', g('avatar') === 'square');
document.body.classList.toggle('diy-notime', g('notime') === '1');
document.body.classList.toggle('diy-font-rounded', g('font') === 'rounded');
document.body.classList.toggle('diy-font-mono', g('font') === 'mono');
const set = (id, v) => { const el = $(id); if (el && v) el.value = v;};
set('diyBubbleMe', g('bme')); set('diyBubbleOther', g('bother'));
set('diyAvatarShape', g('avatar') || 'round'); set('diyFont', g('font') || '');
const nt = $('diyHideTime'); if (nt) nt.checked = g('notime') === '1';
}
$('diyBubbleMe').onchange = () => { localStorage.setItem('xc_diy_bme', $('diyBubbleMe').value); applyDiy();};
$('diyBubbleOther').onchange = () => { localStorage.setItem('xc_diy_bother', $('diyBubbleOther').value); applyDiy();};
$('diyAvatarShape').onchange = () => { localStorage.setItem('xc_diy_avatar', $('diyAvatarShape').value); applyDiy();};
$('diyFont').onchange = () => { localStorage.setItem('xc_diy_font', $('diyFont').value); applyDiy();};
$('diyHideTime').onchange = () => { localStorage.setItem('xc_diy_notime', $('diyHideTime').checked? '1': ''); applyDiy();};
$('diyReset').onclick = () => { ['bme', 'bother', 'avatar', 'font', 'notime'].forEach(k => localStorage.removeItem('xc_diy_' + k)); document.documentElement.style.removeProperty('--bubble-me'); document.documentElement.style.removeProperty('--bubble-other'); applyDiy(); toast('DIY 已重置');};
applyDiy();

/* ================= 本轮扩展六：微信布局 / 动画风格 / 通讯录字母索引 ================= */
function openWalletFromDiscover() { $('btnWallet').click(); }
function openMediaTools() { $('btnMediaTools').click(); }
/* switchNav 扩展：发现页 */
const _switchNav6 = switchNav;
switchNav = function (nav) {
  document.querySelectorAll('.page').forEach(p => p.classList.add('hidden')); /* 5.0.160 切页不串：先全隐再显目标页 */
  const _ae = document.getElementById('aiChatEntry157'); if (_ae) _ae.classList.toggle('hidden', nav !== 'chats');
  document.querySelectorAll('#pageChats [class*="task-card"],#pageChats [class*="growth-card"]').forEach(el => el.classList.toggle('hidden', nav !== 'chats'));
  if (nav === 'settingsdetail') { const el = $('pageSettingsDetail'); if (el) el.classList.remove('hidden'); }
  _switchNav6(nav);
  if (nav === 'wxdiscover') $('pageWxdiscover').classList.remove('hidden');
  if (nav === 'momentcompose') { $('pageMomentCompose').classList.remove('hidden'); renderMomentMedia(); setTimeout(() => { const t = $('momentInput'); if (t) t.focus(); }, 60); }
  if (nav === 'redeem') { $('pageRedeem').classList.remove('hidden'); setTimeout(() => { const i = $('redeemInput'); if (i) i.focus(); }, 60); }
  if (nav === 'addfriend') { $('pageAddFriend').classList.remove('hidden'); loadRequests().then(list => { const h = $('afReqHint'); if (h) { const p = (list || []).filter(r => r.status === 'pending').length; h.textContent = p ? p + ' 条待处理' : ''; } }).catch(() => {}); setTimeout(() => { const i = $('afPageKw'); if (i) i.focus(); }, 60); }
  if (nav === 'newfriends') { $('pageNewFriends').classList.remove('hidden'); renderNewFriendsPage(); }
  document.querySelectorAll('#wxTabs button').forEach(b => {
    const map = { chats: 'chats', friends: 'friends', wxdiscover: 'wxdiscover', settings: 'settings' };
    b.classList.toggle('active', map[b.dataset.wx] === nav
      || (b.dataset.wx === 'wxdiscover' && ['moments', 'momentcompose', 'discover', 'checkin', 'albums', 'favorites', 'vault'].includes(nav))
      || (b.dataset.wx === 'friends' && ['addfriend', 'newfriends'].includes(nav))
      || (b.dataset.wx === 'settings' && (nav === 'redeem' || nav === 'settingsdetail')));
  });
};
document.querySelectorAll('#wxTabs button').forEach(b => b.onclick = () => switchNav(b.dataset.wx));
/* 布局与动画 */
function applyLayoutAnim() {
  const layout = localStorage.getItem('xc_layout') || (window.innerWidth <= 700 ? 'wx' : 'classic');
  /* (13) 登录门禁：未登录（authView 可见）时标签栏绝不出现，登录后才按布局显示 */
  const loggedIn = $('authView') && $('authView').classList.contains('hidden');
  const showTabs = loggedIn && (layout === 'wx' || window.innerWidth <= 700);
  document.body.classList.toggle('has-wx-tabs', showTabs);
  $('wxTabs').classList.toggle('hidden', !showTabs);
  const anim = localStorage.getItem('xc_anim') || 'soft';
  document.body.classList.remove('anim-soft', 'anim-bouncy', 'anim-fast', 'anim-none', 'anim-user');
  document.body.classList.add('anim-' + anim);
  /* 用户显式选过动画模式 → 打上 anim-user 并摘掉 lite 的动画压制（用户选择优先于自动轻量） */
  if (localStorage.getItem('xc_anim')) { document.body.classList.add('anim-user'); document.body.classList.remove('lite'); }
  const sl = $('setLayout'); if (sl) sl.value = localStorage.getItem('xc_layout') || 'classic';
  const sa = $('setAnim'); if (sa) sa.value = anim;
}
$('setLayout').onchange = () => { localStorage.setItem('xc_layout', $('setLayout').value); applyLayoutAnim(); toast('布局已切换'); };
$('setAnim').onchange = () => {
  localStorage.setItem('xc_anim', $('setAnim').value); applyLayoutAnim();
  /* 立即重播一次当前页进入动画，让新模式当场可见（之前切换后要等下次切页才感知，像没反应） */
  const pg = $('pageSettings');
  if (pg) { pg.style.animation = 'none'; void pg.offsetWidth; pg.style.animation = ''; }
  toast('动画风格已切换：' + $('setAnim').selectedOptions[0].textContent.replace('动画：', ''));
};
applyLayoutAnim();
/* 通讯录：字母索引模式（设置里切换沿用布局选择——此处用独立开关按钮注入） */
/* (R11) 通讯录拼音首字母：用每字母的拼音边界字 + zh 排序规则推断首字母（无需拼音库） */
const _pyInitialCache = new Map();
function pyInitialOf(name) {
  const s = String(name || '').trim();
  if (!s) return '#';
  const ch = s.charAt(0);
  if (_pyInitialCache.has(ch)) return _pyInitialCache.get(ch);
  const key = pyInitialOfRaw(ch);
  if (_pyInitialCache.size < 2000) _pyInitialCache.set(ch, key);
  return key;
}
function pyInitialOfRaw(ch) {
  if (/[a-zA-Z]/.test(ch)) return ch.toUpperCase();
  if (!/[㐀-鿿]/.test(ch)) return '#';
  /* 多音字姓氏按姓氏读音归组（排序规则默认按常用读音，会把 曾/单/解 等归错组） */
  const SURNAME_PY = { '曾': 'Z', '单': 'S', '解': 'X', '仇': 'Q', '朴': 'P', '查': 'Z', '区': 'O', '覃': 'Q', '乐': 'Y', '盖': 'G', '缪': 'M', '冼': 'X', '种': 'C', '繁': 'P', '笪': 'D', '庹': 'T', '蒯': 'K', '郤': 'X' };
  if (SURNAME_PY[ch]) return SURNAME_PY[ch];
  const BOUNDS = [['A', '阿'], ['B', '芭'], ['C', '嚓'], ['D', '搭'], ['E', '蛾'], ['F', '发'], ['G', '噶'], ['H', '哈'], ['J', '击'], ['K', '喀'], ['L', '垃'], ['M', '妈'], ['N', '拿'], ['O', '哦'], ['P', '啪'], ['Q', '期'], ['R', '然'], ['S', '撒'], ['T', '塌'], ['W', '挖'], ['X', '昔'], ['Y', '压'], ['Z', '匝']];
  let key = '#';
  try {
    for (const [L, b] of BOUNDS) { if (ch.localeCompare(b, 'zh-Hans-CN') >= 0) key = L; else break; }
  } catch (e) { return '#'; }
  return key;
}
/* (R11) 通讯录右侧 A–Z 索引轨：挂在 #chatListView 上（不随列表滚动），点字母跳组 */
function setAzRailWx(keys) {
  const host = document.getElementById('chatListView');
  if (!host) return;
  let rail = document.getElementById('azRailWx');
  if (!keys || !keys.length) { if (rail) rail.remove(); return; }
  if (!rail) {
    rail = document.createElement('div');
    rail.id = 'azRailWx';
    rail.className = 'az-rail-wx';
    host.appendChild(rail);
    rail.addEventListener('click', e => {
      const b = e.target.closest('button[data-azkey]'); if (!b) return;
      const list = document.getElementById('sideList'); if (!list) return;
      if (b.dataset.azkey === '__top') { list.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      let h = list.querySelector('.az-head[data-az="' + b.dataset.azkey + '"]');
      if (!h && typeof xcFlushFriendChunks === 'function') { xcFlushFriendChunks(list); h = list.querySelector('.az-head[data-az="' + b.dataset.azkey + '"]'); }
      if (h) h.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  }
  rail.innerHTML = '<button type="button" data-azkey="__top">↑</button>' + keys.map(k => `<button type="button" data-azkey="${k}">${k}</button>`).join('');
}
const _rf6 = renderFriendsList;
renderFriendsList = function (el) {
  if (localStorage.getItem('xc_contacts_az') === '0') {
    setAzRailWx(null);
    _rf6(el);
    const bar = document.createElement('div');
    bar.className = 'cq-mode-row';
    bar.innerHTML = '<span class="cq-mode-link" onclick="localStorage.removeItem(\'xc_contacts_az\'); renderSideList();">按字母排序 ›</span>';
    el.prepend(bar);
    /* QQ 式右侧字母轨：按分组名首字母跳组，与分组模式共存 */
    const heads = [...el.querySelectorAll('.group-head')];
    const seen = new Map();
    for (const h of heads) {
      const nm = (h.querySelector('.cq-gh-name') || h.querySelector('span') || {}).textContent || '';
      const ch = (nm.trim().charAt(0) || '#').toUpperCase();
      const key = /[A-Z]/.test(ch) ? ch : '#';
      if (!seen.has(key)) seen.set(key, h);
    }
    if (seen.size > 1) {
      const rail = document.createElement('div');
      rail.className = 'cq-rail';
      rail.innerHTML = [...seen.entries()].map(([k]) => `<button type="button" data-rail="${k}">${k}</button>`).join('');
      rail.addEventListener('click', e => {
        const b = e.target.closest('button[data-rail]'); if (!b) return;
        const h = seen.get(b.dataset.rail); if (h) h.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
      el.appendChild(rail);
    }
    return;
  }
  /* (R11) 默认视图：星标朋友 + 拼音首字母 A–Z 分组（# 在末尾）+ 我的群聊 */
  const friendRowAz = f => `
      <div class="list-item" onclick="showProfile(${f.friend_id})">
        <img class="avatar" loading="lazy" decoding="async" src="${avatarUrl(f.avatar, f.username)}">
        <div class="grow"><div class="name">${f.starred ? ic20('starFill', 11) + ' ' : ''}${esc(f.remark || f.username)}${roleBadge(f.role)}${f.remark ? ' <span class="preview">(' + esc(f.username) + ')</span>' : ''}</div><div class="preview">${esc(f.signature || presenceLabel(f))}</div></div>
        <span class="dot ${f.online ? 'on' : ''}"></span>
        <button class="ghost small" onclick="event.stopPropagation(); openChat('private', ${f.friend_id})">发消息</button>
      </div>`;
  /* 预计算首字母+排序键（旧版排序比较器里逐次算拼音+localeCompare，好友多时明显卡） */
  const collator = new Intl.Collator('zh-Hans-CN', { sensitivity: 'base' });
  const decorated = friendsData.friends.map(f => ({ f, k: pyInitialOf(f.remark || f.username), name: String(f.remark || f.username || '') }));
  decorated.sort((a, b) => (a.k !== b.k ? (a.k === '#' ? 1 : b.k === '#' ? -1 : (a.k < b.k ? -1 : 1)) : collator.compare(a.name, b.name)));
  const groups = {};
  for (const d of decorated) (groups[d.k] = groups[d.k] || []).push(d.f);
  const keys = Object.keys(groups).sort((a, b) => a === '#' ? 1 : b === '#' ? -1 : (a < b ? -1 : 1));
  const segments = [{ rows: 0, html: '<div class="cq-mode-row"><span class="cq-mode-link" onclick="localStorage.setItem(\'xc_contacts_az\',\'0\'); renderSideList();">‹ 按分组看</span></div>' }];
  const starred = decorated.filter(d => d.f.starred).map(d => d.f);
  if (starred.length) xcPushRowSegments(segments, '<div class="az-head" data-az="☆">星标朋友</div>', starred.map(friendRowAz));
  for (const k of keys) xcPushRowSegments(segments, `<div class="az-head" data-az="${k}">${esc(k)}</div>`, groups[k].map(friendRowAz));
  xcPushRowSegments(segments, '<div class="group-head">我的群聊</div>', myGroups.length ? myGroups.map(g => `
    <div class="list-item" onclick="openChat('group', ${g.id})">
      <img class="avatar" loading="lazy" decoding="async" src="${avatarUrl(g.avatar, g.name)}">
      <div class="grow"><div class="name">${esc(g.name)}</div><div class="preview">${g.member_count} 人</div></div>
    </div>`) : ['<div class="empty-tip">暂无群聊</div>']);
  if (!friendsData.friends.length && !myGroups.length && window.__xcFriendsLoaded) {
    el.innerHTML = segments[0].html + '<div class="empty-tip">暂无好友，用上方搜索框找人吧</div>';
  } else xcRenderFriendSegments(el, segments);
  setAzRailWx(keys);
};
/* 底部 Tab 角标同步 */
const _updBadges6 = updateBadges;
updateBadges = function () {
  _updBadges6();
  try {
    const total = conversations.reduce((s, c) => s + (c.unread || 0), 0);
    const b1 = $('wxChatBadge');
    if (b1) { b1.textContent = total > 99 ? '99+' : total; b1.classList.toggle('hidden', !total); }
    const b2 = $('wxReqBadge');
    if (b2) { const n = (window._reqCount || 0); b2.textContent = n; b2.classList.toggle('hidden', !n); }
  } catch {}
};
/* 实时广播（后台推送） */
const _initSocket6 = typeof initSocket === 'function' ? initSocket : null;

/* ================= 本轮扩展七：会员中心 / 成长等级 / 商城 ================= */
function growthIconsHtml(g) {
  if (!g || !g.icons) return '';
  const map = { star: ['starFill', 'g-star'], moon: ['moon', 'g-moon'], sun: ['sun', 'g-sun'], crown: ['crown', 'g-crown'], kitty: ['cat', 'g-kitty'] };
  return g.icons.map(i => { const [ic, c] = map[i.type] || ['starFill', 'g-star']; return `<span class="g-ico ${c}" title="${esc(i.label)}">${ic20(ic, 13)}</span>`; }).join('');
}
async function claimGift(giftId, el) {
  try {
    const d = await api('/api/membership/gift/' + giftId + '/claim', { method: 'POST', body: {} });
    toast(`已领取 ${d.level >= 2 ? 'SVIP' : 'VIP'} ${d.days} 天`);
    if (el) { el.querySelector('.rp-sub').textContent = '已领取'; el.onclick = null; el.style.opacity = '.65'; }
    const m = await api('/api/auth/me'); me = m; renderMe();
  } catch (e) { toast(uiErrText38(e)); }
}
/* 钱包变动实时提醒 */
const _cs7 = connectSocket;
connectSocket = async function () {
  await _cs7();
  socket.on('wallet:notify', d => { if (d && d.text) toast(d.text); });
};
/* ---------- 会员中心（仿 QQ 会员充值页） ---------- */
let msSel = { level: 2, months: 1 };
$('btnMembership').onclick = async () => { openMembership(); };
/* 会员三套合并：统一进 XC1170 会员中心（权益对比/开通/赠送/自动续费/SVIP专属/兑换都在那一页）；
   下方旧 modal 实现仅作 XC1170 未加载时兜底，不再作为独立入口。 */
async function openMembership() {
  if (window.XC1170 && typeof window.XC1170.open === 'function') return window.XC1170.open('vip');
  return openMembershipLegacy();
}
async function openMembershipLegacy() {
  const d = await api('/api/membership/plans').catch(e => { toast(uiErrText38(e)); return null; });
  if (!d) return;
  const vipName = d.vip.level >= 2 ? 'SVIP' : d.vip.level >= 1 ? 'VIP' : '普通用户';
  openModal(`<div style="background:linear-gradient(135deg,#2e3238,#191b1f); border:1px solid rgba(212,175,55,.35); border-radius:16px; padding:17px; color:#fff; margin-bottom:13px;">
      <div style="display:flex; align-items:center; gap:12px;">
        <img class="avatar" src="${avatarUrl(me.avatar, me.username)}" style="width:52px; height:52px; border:2.4px solid rgba(255,255,255,.75);">
        <div><div style="font-weight:800; font-size:17px;">${esc(me.username)} ${growthIconsHtml(d.growth)}</div>
        <div style="font-size:12.5px; opacity:.92;">${vipName}${d.vip.until ? ' · 到期 ' + new Date(d.vip.until).toLocaleDateString('zh-CN') : ''} · 成长值 ${esc(d.growth.value)}（${esc(d.growth.months)} 个月）</div></div>
      </div>
      <div style="font-size:11.5px; opacity:.85; margin-top:9px;">成长进阶：星星 ×4 = 月亮，月亮 ×4 = 太阳，太阳 ×4 = 皇冠，皇冠 ×4 = Hello Kitty（最高）· VIP 成长×2、SVIP×3 · 余额 ${YUAN(d.balance_cents)}</div>
    </div>
    <div class="row">
      <button class="ghost small" id="msTabVip">VIP 会员</button>
      <button class="ghost small" id="msTabSvip">SVIP 超级会员</button>
      <span style="font-size:12px; color:var(--muted);">用钱包余额开通，云端自动扣款</span>
    </div>
    <div class="plan-grid" id="msPlans"></div>
    <label style="display:flex; gap:7px; align-items:center; font-size:13.5px;"><input type="checkbox" id="msAuto" class="ios-sw" ${d.autoRenew.level ? 'checked' : ''}> 自动续费（到期前自动扣余额续上，可随时关）</label>
    <div class="row" style="margin-top:11px;">
      <button class="primary" id="msBuy" style="flex:1;">立即开通</button>
      <button class="ghost" id="msGift">赠送好友</button>
      <button class="ghost" onclick="closeModal(); switchNav('redeem')">兑换邀请码</button>
    </div>
    <div id="msMsg" style="color:var(--badge); min-height:19px; margin-top:6px;"></div>
    <div style="font-size:12px; color:var(--muted); line-height:1.8;">
      <b>VIP 特权</b>：红名、成长×2、原画质、好友1000、建群20、大群500人、专属勋章、商城9折、签到成长翻倍、会员表情专辑。<br>
      <b>SVIP 特权</b>：含 VIP 全部 + 成长×3、炫彩渐变名、主页封面、撤回24小时、好友/建群不限、商城8折、隐身访问、反馈优先、入场特效。
    </div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  const renderPlans = () => {
    const plans = d.plans[msSel.level].months;
    $('msPlans').innerHTML = Object.entries(plans).map(([m, p]) => `
      <div class="plan-cell ${Number(m) === msSel.months ? 'sel' : ''}" data-m="${m}">
        <div class="pm">${m} 个月${Number(m) === 12 ? '（包年）' : ''}</div><div class="pp">¥${(p / 100).toFixed(0)}</div>
        <div class="pm">¥${(p / 100 / Number(m)).toFixed(1)}/月</div>
      </div>`).join('');
    document.querySelectorAll('.plan-cell').forEach(c => c.onclick = () => { msSel.months = Number(c.dataset.m); renderPlans(); });
    $('msTabVip').classList.toggle('primary', msSel.level === 1);
    $('msTabSvip').classList.toggle('primary', msSel.level === 2);
  };
  $('msTabVip').onclick = () => { msSel.level = 1; renderPlans(); };
  $('msTabSvip').onclick = () => { msSel.level = 2; renderPlans(); };
  renderPlans();
  $('msBuy').onclick = async () => {
    if (!d.walletUnlocked) { $('msMsg').textContent = '你的钱包已被管理员禁用，暂时无法购买'; return; }
    payInstant111({ anchor: $('msBuy'), needWalletReady: true }, async (pw, err) => { // (v1.11·I) 点击即弹，就绪校验并行/提交拦截
      try {
        const r = await api('/api/membership/buy', { method: 'POST', body: { level: msSel.level, months: msSel.months, payPassword: pw, autoRenew: $('msAuto').checked } });
        closeModal(); toast(`🎉 开通成功！有效期到 ${new Date(r.until).toLocaleDateString('zh-CN')}`);
        const m = await api('/api/auth/me'); me = m; renderMe();
      } catch (e) { err(e.message); }
    });
  };
  $('msGift').onclick = async () => {
    const fid = await uiPickFriend('赠送给哪位好友？');
    if (!fid) return;
    payInstant111({ anchor: $('msGift'), needWalletReady: true }, async (pw, err) => { // (v1.11·I) 选人后即弹，就绪校验并行/提交拦截
      try {
        await api('/api/membership/gift', { method: 'POST', body: { to: Number(fid), level: msSel.level, months: msSel.months, payPassword: pw } });
        closeModal(); toast('🎁 会员卡已发送到你们的聊天里，对方点卡片就能领取');
      } catch (e) { err(e.message); }
    });
  };
}
/* ---------- 虚拟商城 ---------- */
let shopCat = '';
$('btnShop').onclick = () => openShop();
async function openShop() {
  openModal(`<h3>🛍 虚拟商城</h3>
    <div class="row"><input id="shopKw" placeholder="搜商品（500 件）" style="flex:1;"><button class="ghost small" id="shopBag">🎒 我的背包</button></div>
    <div class="row" id="shopCats" style="flex-wrap:wrap; margin:10px 0;"></div>
    <div id="shopGrid" class="shop-grid" style="max-height:52vh; overflow-y:auto;"></div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  $('shopBag').onclick = openInventory;
  let timer;
  $('shopKw').oninput = () => { clearTimeout(timer); timer = setTimeout(() => loadShopItems(), 260); };
  loadShopItems();
}
async function loadShopItems() {
  const kw = ($('shopKw') && $('shopKw').value.trim()) || '';
  const d = await api('/api/shop/items?category=' + encodeURIComponent(shopCat) + '&q=' + encodeURIComponent(kw)).catch(() => null);
  if (!d) return;
  $('shopCats').innerHTML = '<button class="ghost small" data-c="">全部</button>' + d.categories.map(c => `<button class="ghost small" data-c="${esc(c.key)}">${esc(c.icon)} ${esc(c.name)}</button>`).join('') +
    `<span style="font-size:12px; color:var(--muted);">共 ${d.total} 件${d.discount < 1 ? ' · 你享 ' + (d.discount * 10) + ' 折' : ''}</span>`;
  document.querySelectorAll('#shopCats button').forEach(b => b.onclick = () => { shopCat = b.dataset.c; loadShopItems(); });
  window.__shopPrice29 = Object.assign(window.__shopPrice29 || {}, Object.fromEntries(d.items.map(i => [i.id, i.final_cents]))); // (29) 价格表：buyItem 传金额上下文
  $('shopGrid').innerHTML = d.items.map(i => `
    <div class="shop-card"><div class="ic" style="background:linear-gradient(160deg,rgba(127,127,127,.14),rgba(127,127,127,.05));border-radius:12px">${esc(i.icon && i.icon !== '◆' ? i.icon : '🎁')}</div>
      <div class="nm">${esc(i.name)} <span class="rar-${esc(i.rarity)}" style="font-size:11px;">${esc(i.rarity)}</span></div>
      <div class="ds">${esc(i.desc)}${i.growth_points ? '（+' + i.growth_points + ' 成长值）' : ''}</div>
      <div class="pr">${YUAN(i.final_cents)}${i.final_cents !== i.price_cents ? ' <s style="color:var(--muted); font-size:11.5px;">' + YUAN(i.price_cents) + '</s>' : ''}</div>
      <button class="primary small" style="width:100%;" data-xcarg1="${esc(i.id)}" onclick="buyItem(this.dataset.xcarg1, this)">${i.owned ? '再买一件' : '购买'}</button>
      <button class="ghost small" style="width:100%; margin-top:4px;" data-xcarg1="${esc(i.id)}" data-xcarg2="${esc(i.name)}" onclick="buyLaterF7(this.dataset.xcarg1, this.dataset.xcarg2, ${i.final_cents})">⏰ 先享后付（10分钟内付）</button>
    </div>`).join('') || '<div class="empty-tip">没有找到商品</div>';
}
async function buyItem(itemId, anchorEl) {
  payInstant111({ anchor: anchorEl || null, needWalletReady: true, amount_cents: (window.__shopPrice29 || {})[itemId] }, async (pw, err) => { // (v1.11·I) 点击即弹
    try {
      const d = await api('/api/shop/buy', { method: 'POST', body: { itemId, payPassword: pw } });
      toast('购买成功 ✅' + (d.growth_applied ? ` 成长值 +${d.growth_applied}` : ' 已放入背包'));
      if (window.refreshMeStatus) refreshMeStatus(true);
      loadShopItems();
    } catch (e) { err(e.message); }
  }); // (29) 金额上下文在 payInstant111 opts 里传（供扫脸分档）
}
async function openInventory() {
  const d = await api('/api/shop/inventory').catch(() => null);
  if (!d) return;
  openModal(`<h3>🎒 我的背包</h3>
    <div style="max-height:55vh; overflow-y:auto;">
    ${d.items.map(r => `<div class="board-item"><div style="display:flex; justify-content:space-between; align-items:center;">
      <span>${esc(r.icon || '🎁')} ${esc(r.name)} ×${r.qty}</span>
      <span>${r.def && ['frame', 'title', 'badge', 'car', 'entrance'].includes(r.def.effect) ? `<button class="ghost small" data-xcarg1="${esc(r.item_id)}" onclick="equipItem(this.dataset.xcarg1)">装备</button>` : ''}
      ${r.def && r.def.effect === 'bubble' ? `<button class="ghost small" data-xcarg1="${esc(r.item_id)}" onclick="equipBubble(this.dataset.xcarg1)">使用气泡</button>` : ''}
      ${r.category === 'rename' ? `<button class="ghost small" onclick="useRename()">使用改名</button>` : ''}</span></div>
      <div class="b-meta">${r.def ? esc(r.def.desc) : ''}</div></div>`).join('') || '<div class="empty-tip">背包空空，去商城逛逛</div>'}
    </div>
    <div class="m-row"><button class="ghost" onclick="openShop()">回商城</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
}
async function equipItem(itemId) {
  try { const d = await api('/api/shop/equip', { method: 'POST', body: { itemId } }); toast('已装备：' + d.value); const m = await api('/api/auth/me'); me = m; renderMe(); }
  catch (e) { toast(uiErrText38(e)); }
}
async function equipBubble(itemId) {
  try {
    const d = await api('/api/shop/equip', { method: 'POST', body: { itemId } });
    if (d.bubbleColor) { localStorage.setItem('xc_diy_bme', d.bubbleColor); localStorage.setItem('xc_diy_bme_finish', bubbleFinishOf(d.name)); applyDiy(); toast('气泡皮肤已换上：' + d.name); }
  } catch (e) { toast(uiErrText38(e)); }
}
async function useRename() {
  const cid = await uiPrompt('输入新的小聊号（4-20 位）：');
  if (!cid) return;
  try { const d = await api('/api/shop/use-rename', { method: 'POST', body: { customId: cid } }); toast('小聊号已改成 ' + d.custom_id); openInventory(); }
  catch (e) { toast(uiErrText38(e)); }
}

/* ================= 本轮扩展八：官方认证 + 抖音/快手特性 ================= */
function badgesHtml(u) {
  if (!u || !u.badges || !u.badges.length) return '';
  return u.badges.map(b => `<span class="vbadge ${esc(b.color)}" title="${esc(b.label)}（${b.kind === 'official' ? '企业/机构认证' : '个人认证'}）">✓</span>`).join('');
}
/* 认证申请 */
$('btnVerify').onclick = async () => {
  /* round15：认证入口统一走新版申请页（材料表单+协议勾选）；新页不可用时回退旧简版 */
  if (typeof openCertApply37 === 'function') { openCertApply37(); return; }
  const d = await api('/api/verify/me').catch(() => null);
  if (!d) return;
  openModal(`<h3>✔️ 官方认证</h3>
    ${d.badges.length ? `<div style="margin-bottom:9px;">你已拥有的认证：${d.badges.map(b => `<span class="vbadge ${esc(b.color)}">✓</span> ${esc(b.label)} <a href="#" onclick="removeBadge(${b.id}); return false;">移除</a>`).join('<br>')}</div>` : ''}
    ${d.apps.filter(a => a.status === 'pending').map(a => `<div class="b-meta">⏳ 「${esc(a.label)}」审核中…</div>`).join('')}
    ${d.apps.filter(a => a.status === 'rejected').slice(0, 2).map(a => `<div class="b-meta">❌ 「${esc(a.label)}」被驳回，可修改后重新提交</div>`).join('')}
    <label>认证类型</label>
    <select id="vfKind"><option value="personal">🟡 个人认证（金色徽章）</option><option value="official">🔵 企业/机构认证（蓝色徽章）</option></select>
    <label>认证头衔</label><input id="vfLabel" placeholder="如：美食博主 / 星辰科技官方账号">
    <label>申请理由（给管理员看）</label><input id="vfReason" placeholder="简单说明你的身份或机构">
    <div class="b-meta">每人最多 2 个认证；提交后管理员在后台审核，通过后全站名字旁显示徽章。</div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="vfSubmit">提交申请</button></div>`);
  $('vfSubmit').onclick = async () => {
    try {
      const r = await api('/api/verify/apply', { method: 'POST', body: { kind: $('vfKind').value, label: $('vfLabel').value.trim(), reason: $('vfReason').value.trim() } });
      closeModal(); toast('✅ ' + r.msg);
    } catch (e) { toast(uiErrText38(e)); }
  };
};
async function removeBadge(id) { if (!await uiConfirm('撤销这个认证徽章？', { danger: true, okText: '撤销' })) return; await api('/api/verify/badge/' + id, { method: 'DELETE' }); closeModal(); $('btnVerify').click(); }
/* 青少年模式（抖音） */
$('btnTeen').onclick = () => {
  const on = localStorage.getItem('xc_teen') === '1';
  if (on) { localStorage.removeItem('xc_teen'); document.body.classList.remove('teen'); toast('青少年模式已关闭'); }
  else { localStorage.setItem('xc_teen', '1'); document.body.classList.add('teen'); toast('🧒 青少年模式已开：只看好友动态，注意休息哦'); switchNav('moments'); }
};
if (localStorage.getItem('xc_teen') === '1') document.body.classList.add('teen');
/* 不感兴趣（抖音）：本地隐藏该作者 */
function notInterested(uid) {
  const s = new Set(JSON.parse(localStorage.getItem('xc_hidden_authors') || '[]'));
  s.add(uid); localStorage.setItem('xc_hidden_authors', JSON.stringify([...s]));
  toast('已减少推荐该作者的内容'); loadMoments(); if (typeof loadDiscover === 'function') loadDiscover(true);
}
const _lm8 = loadMoments;
loadMoments = async function () {
  await _lm8();
  const hidden = new Set(JSON.parse(localStorage.getItem('xc_hidden_authors') || '[]'));
  if (!hidden.size) return;
  // 重新拉取并过滤
  const list = await api('/api/moments/feed');
  $('momentFeed').innerHTML = list.filter(m => !hidden.has(m.user_id) || m.user_id === me.id).map(m => momentHtml(m)).join('') || '<div class="empty-tip">暂无动态</div>';
};
/* 评论回复（盖楼）与置顶 */
let replyToMap = {};
function replyComment(mid, cid, name) {
  const box = $('cbox-' + mid); if (box) box.classList.remove('hidden');
  const inp = $('cinput-' + mid); if (inp) { inp.placeholder = '回复 @' + name + '…'; inp.focus(); }
  replyToMap[mid] = cid;
}
const _pc8 = postComment;
postComment = async function (id) {
  const v = $('cinput-' + id).value.trim(); if (!v) return;
  await api('/api/moments/' + id + '/comments', { method: 'POST', body: { content: v, replyTo: replyToMap[id] || null } });
  delete replyToMap[id];
  loadMoments();
};
async function pinMomentComment(cid) { await api('/api/moments/comments/' + cid + '/pin', { method: 'POST', body: {} }); toast('评论已置顶 📌'); loadMoments(); }
/* 分享到私聊（抖音） */
async function shareMomentToChat(mid) {
  const fid = await uiPickFriend('把这条作品分享给哪位好友？');
  if (!fid) return;
  try {
    await api('/api/share-moment', { method: 'POST', body: { to: Number(fid), momentId: mid } });
    toast('已分享给好友 📤');
  } catch (e) { toast(uiErrText38(e)); }
}
/* 作品加热（快手粉条） */
async function boostMoment(mid, anchorEl) {
  if (!await uiConfirm('花 ¥5.00 给这条作品加热 24 小时？（发现页优先展示）')) return;
  payInstant111({ anchor: anchorEl || null, needWalletReady: true, amount_cents: 500 }, async (pw, err) => { // (v1.11·I) 确认后即弹
    try { await api('/api/moments/' + mid + '/boost', { method: 'POST', body: { payPassword: pw } }); toast('🔥 加热成功！24 小时内优先展示'); }
    catch (e) { err(e.message); }
  });
}
/* 发现页新增：视频流 / 同城 / 热搜（抖音）+ 双列开关（快手） */
(function () {
  const head = document.querySelector('.disc-tabs');
  if (!head) return;
  const bV = document.createElement('button'); bV.className = 'tab-btn'; bV.innerHTML = ic20('video', 14) + ' 视频';
  const bL = document.createElement('button'); bL.className = 'tab-btn'; bL.innerHTML = ic20('pin', 14) + ' 同城';
  head.appendChild(bV); head.appendChild(bL);
  const gridBtn = document.createElement('button'); gridBtn.className = 'ghost small'; gridBtn.innerHTML = ic20('grid', 13) + ' 双列';
  gridBtn.style.marginLeft = '8px';
  gridBtn.onclick = () => { $('noteGrid').classList.toggle('discover-grid2'); toast($('noteGrid').classList.contains('discover-grid2') ? '双列瀑布流（快手式）' : '单列模式'); };
  head.appendChild(gridBtn);
  async function showHot() {
    const hot = await api('/api/moments/hot').catch(() => []);
    if (!hot.length) return;
    const div = document.createElement('div'); div.className = 'hot-list'; div.id = 'hotList';
    /* (38·AA3) 热搜榜保留：emoji 火焰改 IC20 线性图标，前三名用既有 r1/r2/r3 排名色块 */
    div.innerHTML = '<div class="hot-title">' + ic20('flame', 15) + '<span>热搜榜</span></div>' + hot.map((h, i) => `<div class="hot-row" data-xcarg1="${esc(h.tag)}" onclick="openTagPage(this.dataset.xcarg1)"><span class="hot-rank${i < 3 ? ' r' + (i + 1) : ''}">${h.rank}</span><span>#${esc(h.tag)}</span><span style="margin-left:auto; color:var(--muted); font-size:12px;">热度 ${h.score}</span></div>`).join('');
    const old = $('hotList'); if (old) old.remove();
    $('noteGrid').before(div);
  }
  /* (v1.16.4) 热搜榜在发现页、生日提醒在通讯录，都不是消息首屏；
   * 旧版 app.js 解析期就发请求抢首屏带宽。推迟到空闲再拉，页面打开
   * 前通常已就绪。 */
  setTimeout(() => { if (window.requestIdleCallback) requestIdleCallback(showHot, { timeout: 4000 }); else showHot(); }, 3500);
  function bindVideoFeed44() {
    if (window._vfIO44) window._vfIO44.disconnect();
    const vids = [...document.querySelectorAll('.video-feed video')];
    const strip = (v) => { try { v.pause(); } catch {} if (v.getAttribute('src')) { v.dataset.src = v.getAttribute('src'); v.removeAttribute('src'); try { v.load(); } catch {} } };
    window.__stopVideoFeed44 = () => vids.forEach(strip);
    vids.forEach(v => {
      v.addEventListener('click', () => {
        if (!v.getAttribute('src') && v.dataset.src) { vids.forEach(o => { if (o !== v) strip(o); }); v.src = v.dataset.src; v.play().catch(() => {}); }
      });
      v.addEventListener('play', () => vids.forEach(o => { if (o !== v) strip(o); }));
    });
    if ('IntersectionObserver' in window) {
      window._vfIO44 = new IntersectionObserver(entries => {
        entries.forEach(en => {
          const v = en.target;
          if (en.isIntersecting) { if (v.dataset.poster && !v.poster) v.poster = v.dataset.poster; }
          else strip(v); // 滑出/切页（display:none 同样触发）立即停播并中止下载
        });
      }, { rootMargin: '320px', threshold: 0.05 });
      vids.forEach(v => window._vfIO44.observe(v));
    }
  }
  bV.onclick = async () => {
    document.querySelectorAll('.disc-tabs .tab-btn').forEach(b => b.classList.remove('active')); bV.classList.add('active');
    const list = await api('/api/moments/videos').catch(() => []);
    /* (Bug1) 发现页「视频」tab 采用点击播放（非自动播）：发现页是浏览页，
       自动播正是用户投诉的卡顿/费流量来源；沉浸式快刷保留自动播当前条。
       全部卡片只挂封面（懒加载）+ preload=none 零视频字节；同时只允许一条播放，
       滑出屏幕立即摘源中止下载，poster 占位不阻塞滑动。 */
    $('noteGrid').innerHTML = '<div class="video-feed">' + (list.map(m => `
      <div class="vf-card" ondblclick="dblLike(event, ${m.id}, this)">
        ${m.videos.map(v => `<video data-src="${esc(v)}" controls playsinline preload="none" data-poster="${esc(m.cover || '')}"></video>`).join('')}
        <div class="vf-meta"><b>@${esc(m.username)}</b> ${badgesHtml(m)}<div>${esc(m.content || '')}</div>
        <div style="font-size:12px; opacity:.85;">❤️ ${m.likeCount} · 💬 ${m.commentCount} · 双击可点赞</div></div>
      </div>`).join('') || '<div class="empty-tip">还没有公开视频作品，去发一条吧</div>') + '</div>';
    bindVideoFeed44();
    $('discMore').style.display = 'none';
  };
  bL.onclick = async () => {
    document.querySelectorAll('.disc-tabs .tab-btn').forEach(b => b.classList.remove('active')); bL.classList.add('active');
    const d = await api('/api/moments/local').catch(() => null);
    if (!d) return;
    if (d.needRegion) { $('noteGrid').innerHTML = '<div class="empty-tip">先在「设置 → 个人资料」里填地区，就能看同城动态啦</div>'; return; }
    $('noteGrid').innerHTML = `<div class="group-head">📍 ${esc(d.region)} · 同城老铁</div>` + (d.list.map(m => noteCardHtml(m)).join('') || '<div class="empty-tip">同城还没有公开动态</div>');
    bindPosterPlaceholders38($('noteGrid'));
    $('discMore').style.display = 'none';
  };
})();
async function openTagPage(tag) {
  const d = await api('/api/moments/tag/' + encodeURIComponent(tag)).catch(() => null);
  if (!d) return;
  openModal(`<h3>#${esc(d.tag)}</h3><div class="b-meta">${d.count} 条作品 · ${d.authors} 位作者参与</div>
    <div style="max-height:55vh; overflow-y:auto;">${d.list.map(m => `<div class="board-item"><b>${esc(m.username)}</b>：${esc(m.content || '')}<div class="b-meta">❤️ ${m.likeCount} · ${fmtTime(m.created_at)}</div></div>`).join('') || '暂无'}</div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
}
/* 双击点赞 + 爱心动画（抖音） */
async function dblLike(ev, mid, card) {
  const heart = document.createElement('div');
  heart.className = 'heart-burst'; heart.textContent = '❤️';
  const r = card.getBoundingClientRect();
  heart.style.left = (ev.clientX - r.left - 26) + 'px'; heart.style.top = (ev.clientY - r.top - 26) + 'px';
  card.appendChild(heart); setTimeout(() => heart.remove(), 750);
  await api('/api/moments/' + mid + '/like', { method: 'POST', body: {} }).catch(() => {});
}
/* 资料卡追加：粉丝榜 / 橱窗 / 亲密度 */
const _sp8 = showProfile;
showProfile = async function (uid) {
  await _sp8(uid);
  try {
    const [fans, showcase, intimacy] = await Promise.all([
      api('/api/profile/' + uid + '/fans').catch(() => []),
      api('/api/profile/' + uid + '/showcase').catch(() => []),
      uid !== me.id ? api('/api/profile/' + uid + '/intimacy').catch(() => null) : Promise.resolve(null),
    ]);
    const box = document.querySelector('.modal-card');
    if (!box) return;
    let html = '';
    if (intimacy) html += `<div class="p-line">🤝 老铁亲密度：${intimacy.score}（${esc(intimacy.level)}，互发 ${intimacy.messages} 条）</div>`;
    if (fans && fans.length) html += `<div class="p-line">🏆 粉丝榜：${fans.slice(0, 3).map(f => esc(f.username) + '（❤️' + f.likes + '）').join(' · ')}</div>`;
    if (showcase && showcase.length) html += `<div class="p-line">🛍 橱窗：${showcase.slice(0, 6).map(s => (s.icon || '🎁') + ' ' + esc(s.name)).join(' · ')}</div>`;
    if (html) { const d = document.createElement('div'); d.innerHTML = html; box.insertBefore(d, box.querySelector('.comment-input-row') || box.lastChild); }
  } catch {}
};

(function () {
  const sel = $('setCamFilter');
  if (sel) {
    sel.value = localStorage.getItem('xc_cam_filter') || '';
    sel.onchange = () => { localStorage.setItem('xc_cam_filter', sel.value); toast(sel.value ? '拍照滤镜已设置，下次拍照自动套用' : '已恢复原图'); };
  }
  if (document.body.classList.contains('teen')) { const n = document.querySelector('[data-nav="discover"]'); if (n) n.style.display = 'none'; }
})();

/* ================= 本轮扩展九：置顶玻璃公告 / 会员字体气泡 / 免费实用功能 ================= */
/* 置顶公告（后台设置，图+文，液态玻璃，可关闭） */
const _la9 = loadAnnouncement;
loadAnnouncement = async function () {
  const d0 = await _la9();
  try {
    const d = d0 || await api('/api/announcements/latest');
    const a = d && d.announcement;
    if (a && a.pinned_top && String(localStorage.getItem('xc_topann_dismissed') || '') !== String(a.id)) {
      const old = document.querySelector('.glass-ann'); if (old) old.remove();
      const div = document.createElement('div');
      div.className = 'glass-ann';
      div.innerHTML = `<button class="ga-close" title="关闭">✕</button>
        ${a.image ? `<img src="${esc(a.image)}" onerror="this.remove()">` : ''}
        <div class="ga-title">📌 官方公告</div><div class="ga-body">${esc(a.content)}</div>`;
      div.querySelector('.ga-close').onclick = () => { localStorage.setItem('xc_topann_dismissed', a.id); div.remove(); api('/api/announcements/' + a.id + '/dismiss', { method: 'POST', body: {} }).catch(() => {}); };
      document.body.appendChild(div);
    }
  } catch {}
};
/* 字体与气泡按等级解锁：普通=默认字体+默认气泡；VIP 解锁字体与气泡色；SVIP 再加专属字体 */
const _ad9 = applyDiy;
applyDiy = function () {
  _ad9();
  const lv = (me && me.vip_level) || 0;
  if (lv < 1) {
    document.documentElement.style.removeProperty('--bubble-me');
    document.documentElement.style.removeProperty('--bubble-other');
    document.body.classList.remove('diy-font-kai', 'diy-font-song', 'diy-font-round2', 'diy-font-hand');
    return;
  }
  const f = localStorage.getItem('xc_diy_font') || '';
  document.body.classList.toggle('diy-font-kai', f === 'kai');
  document.body.classList.toggle('diy-font-song', f === 'song');
  document.body.classList.toggle('diy-font-round2', f === 'round2');
  document.body.classList.toggle('diy-font-hand', f === 'hand' && lv >= 2);
};
(function () {
  const sel = $('diyFont');
  if (sel) {
    sel.innerHTML = `<option value="">默认字体</option><option value="rounded">圆体（免费）</option><option value="mono">等宽（免费）</option>
      <option value="kai">楷体（VIP）</option><option value="song">宋体（VIP）</option><option value="round2">圆润手写风（VIP）</option><option value="hand">手写体（SVIP 专属）</option>`;
    sel.value = localStorage.getItem('xc_diy_font') || '';
    const lock = document.createElement('div');
    lock.className = 'b-meta'; lock.id = 'diyLockNote';
    sel.parentElement && sel.parentElement.appendChild(lock);
    const paint = () => { const lv = (me && me.vip_level) || 0; lock.textContent = lv >= 2 ? '👑 SVIP：全部字体 + 自定义气泡颜色已解锁' : lv >= 1 ? '⭐ VIP：字体与气泡颜色已解锁（手写体为 SVIP 专属）' : '🔒 普通用户只能用默认/圆体/等宽字体与默认气泡，开通 VIP 解锁字体与气泡定制'; };
    paint(); setTimeout(paint, 1200);
    sel.onchange = () => {
      const lv = (me && me.vip_level) || 0;
      const v = sel.value;
      if (['kai', 'song', 'round2'].includes(v) && lv < 1) { toast('🔒 这个字体是 VIP 专属，去会员中心开通吧'); sel.value = localStorage.getItem('xc_diy_font') || ''; return; }
      if (v === 'hand' && lv < 2) { toast('🔒 手写体是 SVIP 专属'); sel.value = localStorage.getItem('xc_diy_font') || ''; return; }
      localStorage.setItem('xc_diy_font', v); applyDiy();
    };
    ['diyBubbleMe', 'diyBubbleOther'].forEach(id => {
      const el = $(id); if (!el) return;
      el.addEventListener('change', () => {
        if (!((me && me.vip_level) || 0)) { toast('🔒 自定义气泡颜色是 VIP 功能'); applyDiy(); }
      });
    });
  }
})();
/* 群聊顶部工具条：公告横幅 + 接龙入口（开群聊时注入） */
const _oc9 = openChat;
openChat = async function (kind, id) {
  await _oc9(kind, id);
  const old = $('groupTopBar'); if (old) old.remove();
  if (kind !== 'group') return;
  try {
    const g = await api('/api/groups/' + id);
    const bar = document.createElement('div');
    bar.id = 'groupTopBar';
    bar.className = 'hot-list';
    bar.style.margin = '8px 12px';
    bar.innerHTML = `${g.announcement ? '📢 ' + esc(g.announcement) + ' · ' : ''}<a href="#" id="gtChain">🔗 群接龙</a> · <a href="#" id="gtFiles">🗂 群文件</a>`;
    const head = document.querySelector('.chat-head') || document.querySelector('#chatPane');
    if (head && head.parentElement) head.parentElement.insertBefore(bar, head.nextSibling);
    $('gtChain').onclick = e => { e.preventDefault(); openChains(id); };
    $('gtFiles').onclick = e => { e.preventDefault(); openGroupFiles(id); };
  } catch {}
};
/* 全部已读按钮 */
(function () {
  const head = document.querySelector('#pageChats .page-head') || document.querySelector('.page-head');
  if (!head) return;
  const b = document.createElement('button');
  b.className = 'ghost small'; b.textContent = '✓ 全部已读';
  b.onclick = async () => { await api('/api/f2/conversations/read-all', { method: 'POST', body: {} }); toast('已全部标为已读'); if (typeof loadConversations === 'function') loadConversations(); };
  head.appendChild(b);
})();
/* 私聊文件柜 */
async function openPeerFiles(uid) {
  const rows = await api('/api/f2/conversations/' + uid + '/files').catch(() => []);
  openModal(`<h3>🗂 聊天文件柜</h3><div style="max-height:55vh; overflow-y:auto;">
    ${rows.map(r => `<div class="board-item">${r.type === 'image' ? `<img src="${esc(r.content)}" style="max-width:130px; border-radius:9px;">` : r.type === 'video' ? `<video src="${esc(r.content)}" controls style="max-width:200px; border-radius:9px;"></video>` : `<a href="${/^\/uploads\//.test(String(r.content || '')) ? esc(r.content) : '#'}" target="_blank" rel="noopener">📄 打开文件</a>`}<div class="b-meta">${fmtTime(r.created_at)}</div></div>`).join('') || '<div class="empty-tip">这个会话还没有图片/视频/文件</div>'}
    </div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
}
/* 生日提醒（通讯录顶部）(v1.16.4) 同上：空闲再拉，不抢消息首屏 */
setTimeout(async function () {
  try {
    const list = await api('/api/friends/birthdays');
    if (list && list.length) {
      const page = $('pageFriends') || $('pageContacts') || $('chatListView'); /* fix1300 通讯录与消息共用 sideList，原容器 id 不存在致生日提醒永不显示 */
      if (page) {
        const div = document.createElement('div');
        div.className = 'hot-list';
        div.dataset.xcContactsExtra = '1';
        div.classList.toggle('hidden', currentNav !== 'friends');
        div.innerHTML = '<b>🎂 好友生日提醒</b>' + list.map(f => `<div class="hot-row"><span>${esc(f.username)} · ${f.days === 0 ? '今天生日！' : f.days + ' 天后'}</span><button class="primary small" style="margin-left:auto;" data-xcarg1="${esc(f.username)}" onclick="openChat(${f.id}, this.dataset.xcarg1)">送祝福</button></div>`).join('');
        const sl1300 = $('sideList'); if (sl1300 && page.contains(sl1300)) page.insertBefore(div, sl1300); else page.prepend(div);
      }
    }
  } catch {}
}, 4200);
/* 群接龙 + 定时禁言（群资料页追加按钮） */
async function openChains(gid) {
  const list = await api('/api/f2/groups/' + gid + '/chains').catch(() => []);
  openModal(`<h3>🔗 群接龙</h3>
    <div class="row"><input id="chainTitle" placeholder="接龙主题，如：周六聚餐报名" style="flex:1;"><button class="primary small" id="chainNew">发起</button></div>
    <div style="max-height:50vh; overflow-y:auto; margin-top:10px;">
    ${list.map(c => `<div class="board-item"><b>${esc(c.title)}</b><div class="b-meta">${c.items.map((it, i) => (i + 1) + '. ' + esc(it.username)).join(' · ') || '还没人接龙'}</div>
      <button class="ghost small" onclick="joinChain(${c.id}, ${gid})">＋ 我来接龙</button></div>`).join('') || '<div class="empty-tip">暂无接龙</div>'}
    </div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  $('chainNew').onclick = async () => {
    const t = $('chainTitle').value.trim(); if (!t) return;
    await api('/api/f2/groups/' + gid + '/chains', { method: 'POST', body: { title: t } });
    openChains(gid);
  };
}
async function joinChain(cid, gid) { await api('/api/f2/chains/' + cid + '/join', { method: 'POST', body: {} }); openChains(gid); }
async function muteMemberTimed(gid, uid) {
  let mins = await uiPick({ title: '定时禁言多久？', def: 10, options: [
    { value: 10, label: '10 分钟' }, { value: 60, label: '1 小时' }, { value: 1440, label: '1 天' },
    { value: 10080, label: '7 天' }, { value: 'custom', label: '自定义时长', sub: '自己填分钟数' }] });
  if (!mins) return;
  if (mins === 'custom') { mins = await uiPrompt('禁言多少分钟？', { def: '10', numeric: true }); if (!mins) return; }
  try { await api('/api/f2/groups/' + gid + '/mute', { method: 'POST', body: { userId: uid, minutes: Number(mins) } }); toast('已定时禁言 ' + mins + ' 分钟'); }
  catch (e) { toast(uiErrText38(e)); }
}
/* @所有人强提醒 */
const _cs9 = connectSocket;
connectSocket = async function () {
  await _cs9();
  socket.on('group:atall', d => { toast('📣 群里有人 @所有人：' + ((d.msg && d.msg.content) || '').slice(0, 40)); });
  /* 表情漫游：VIP 登录后拉取云端最近表情 */
  if (((me && me.vip_level) || 0) > 0) {
    api('/api/f2/roam/recent_stickers').then(d => { if (d && d.value) localStorage.setItem('xc_recent_stk', d.value); }).catch(() => {});
  }
};

/* ================= 本轮扩展十：微信式语音 + 50 功能前端 ================= */
/* (13) 按住说话已移至 features36（绑定在语音模式的「按住说话」大按钮上，不再与模式切换钮共用元素） */
/* ---- 语音播放：单例播放/暂停、倍速、连播下一条、未听红点消除 ---- */
let curAudio = null, curBubble = null, voiceSpeed = 1;
function playVoice(el, url, mid) {
  localStorage.setItem('xc_vplayed_' + mid, '1');
  const dot = el.querySelector('.v-dot'); if (dot) dot.remove();
  if (curAudio && curBubble === el) { curAudio.pause(); curAudio = null; el.classList.remove('playing'); curBubble = null; return; }
  if (curAudio) { curAudio.pause(); if (curBubble) curBubble.classList.remove('playing'); }
  curAudio = new Audio(url); curAudio.playbackRate = voiceSpeed; curBubble = el;
  el.classList.add('playing');
  curAudio.onended = () => {
    el.classList.remove('playing'); curAudio = null; curBubble = null;
    /* (32·G) 取消连播：语音不自动播放下一条，由用户逐条点播 */
  };
  curAudio.play().catch(() => toast('音频播放失败'));
}
document.addEventListener('contextmenu', e => {
  const b = e.target.closest && e.target.closest('.voice-bubble');
  if (!b) return;
  e.preventDefault();
  voiceSpeed = voiceSpeed === 1 ? 1.5 : voiceSpeed === 1.5 ? 2 : 1;
  toast('语音播放速度：' + voiceSpeed + 'x（对后续播放生效）');
});
/* ---- 工具箱：提醒/计算器/二维码/番茄钟/随机决定 ---- */
async function openReminders() {
  const list = await api('/api/f3/reminders').catch(() => []);
  openModal(`<h3>⏰ 我的提醒</h3>
    <div class="row"><input id="rmTitle" placeholder="提醒事项" style="flex:1;"><input id="rmAt" type="datetime-local"><button class="primary small" id="rmAdd">添加</button></div>
    <div style="max-height:46vh; overflow-y:auto; margin-top:10px;">${list.map(r => `<div class="board-item" style="${r.done ? 'opacity:.5;' : ''}"><b>${esc(r.title)}</b><div class="b-meta">${new Date(r.at).toLocaleString('zh-CN')} ${r.done ? '· 已完成' : ''}</div>
      ${r.done ? '' : `<button class="ghost small" onclick="doneReminder(${r.id})">完成</button>`} <button class="ghost small" onclick="delReminder(${r.id})">删除</button></div>`).join('') || '<div class="empty-tip">暂无提醒</div>'}</div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  $('rmAdd').onclick = async () => {
    const at = new Date($('rmAt').value).getTime();
    if (!$('rmTitle').value.trim() || !at) { toast('填标题和时间'); return; }
    await api('/api/f3/reminders', { method: 'POST', body: { title: $('rmTitle').value.trim(), at } });
    openReminders();
  };
}
async function doneReminder(id) { await api('/api/f3/reminders/' + id + '/done', { method: 'POST', body: {} }); openReminders(); }
async function delReminder(id) { if (!await uiConfirm('删除这条提醒？', { danger: true, okText: '删除' })) return; await api('/api/f3/reminders/' + id, { method: 'DELETE' }); openReminders(); }
(function checkReminders() {
  setTimeout(async () => {
    try {
      const list = await api('/api/f3/reminders');
      const due = list.filter(r => !r.done && r.at <= Date.now() && !sessionStorage.getItem('xc_rm_' + r.id));
      due.forEach(r => { sessionStorage.setItem('xc_rm_' + r.id, '1'); toast('⏰ 提醒：' + r.title); });
    } catch {}
  }, 4000);
})();
function openTools() {
  openModal(`<h3>🧰 工具箱</h3>
    <div class="row" style="flex-wrap:wrap;">
      <button class="ghost" onclick="openReminders()">⏰ 提醒</button>
      <button class="ghost" onclick="openCalculator()">🧮 计算器</button>
      <button class="ghost" onclick="openQrGen()">🔳 二维码生成</button>
      <button class="ghost" onclick="openPomodoro()">🍅 番茄钟</button>
      <button class="ghost" onclick="openDecider()">🎲 帮我决定</button>
      <button class="ghost" onclick="openFeedback()">💬 意见反馈${(me && me.vip_level) ? '（会员优先）' : ''}</button>
      <button class="ghost" onclick="openChat('private', ${me.id})">📁 文件传输助手</button>
    </div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
}
function openCalculator() {
  openModal(`<h3>🧮 计算器</h3><input id="calcExpr" placeholder="输入算式，如 12.5*8+3" style="font-size:17px;">
    <div class="row" style="margin-top:9px;"><button class="primary" id="calcGo">计算</button><span id="calcOut" style="font-weight:800; font-size:17px;"></span></div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  $('calcGo').onclick = () => {
    const v = $('calcExpr').value.trim();
    if (!/^[0-9+\-*/.() %]+$/.test(v)) { $('calcOut').textContent = '算式不合法'; return; }
    try { $('calcOut').textContent = '= ' + (Math.round(Function('return (' + v + ')')() * 10000) / 10000); } catch { $('calcOut').textContent = '算式错误'; }
  };
}
function openQrGen() {
  openModal(`<h3>🔳 二维码生成</h3><input id="qrText" placeholder="输入文字或链接"><div style="text-align:center; margin-top:12px;" id="qrBox"></div>
    <div class="m-row"><button class="primary" id="qrGo">生成</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  $('qrGo').onclick = () => { const t = $('qrText').value.trim(); if (t) { $('qrBox').innerHTML = '<canvas id="qrCanvas" style="border-radius:12px;"></canvas>'; drawQrLocal($('qrCanvas'), t, 210); } };
}
/* (R1) 本地二维码绘制：内容不出设备（此前用 api.qrserver.com 在线生成，等于把内容发给第三方） */
function drawQrLocal(canvas, text, size) {
  if (!canvas) return;
  if (typeof window.qrcode !== 'function') { /* fix1298 二维码库懒加载未就绪不再静默空白 */
    if (window.__xcMarkFeatures) window.__xcMarkFeatures(true).then(() => {
      if (typeof window.qrcode === 'function' && canvas.isConnected) drawQrLocal(canvas, text, size);
      else if (window.toast) toast('二维码生成器加载失败，请稍后再试');
    });
    else if (window.toast) toast('二维码生成器加载中，请稍后再点生成');
    return;
  }
  size = size || 210;
  const qr = window.qrcode(0, 'M'); qr.addData(String(text)); qr.make();
  const n = qr.getModuleCount(); const cell = Math.max(1, Math.floor(size / n)); const real = cell * n;
  canvas.width = real; canvas.height = real;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, real, real);
  ctx.fillStyle = '#111';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(c * cell, r * cell, cell, cell);
}
window.drawQrLocal = drawQrLocal;
/* (R3) 缩略图约定路径：/uploads/image/<f> 的缩略图在 /uploads/image/thumb/<f>.jpg（服务端上传时生成） */
function thumbUrlOf(url) {
  if (typeof url !== 'string') return url;
  const m = url.match(/^(\/uploads\/(?:image|avatar)\/)([^/]+)$/);
  if (!m) return url;
  return m[1] + 'thumb/' + m[2].replace(/\.[^.]+$/, '') + '.webp'; /*174 WebP缩略 onerror回原图*/
}
window.thumbUrlOf = thumbUrlOf;
let pomoTimer = null;
function openPomodoro() {
  openModal(`<h3>🍅 番茄钟</h3><div style="text-align:center; font-size:40px; font-weight:800;" id="pomoClock">25:00</div>
    <div class="row" style="justify-content:center;"><button class="primary" id="pomoStart">开始专注</button><button class="ghost" id="pomoStop">停止</button></div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  let left = 25 * 60;
  $('pomoStart').onclick = () => {
    clearInterval(pomoTimer);
    pomoTimer = setInterval(() => {
      left--;
      const el = $('pomoClock'); if (!el) { clearInterval(pomoTimer); return; }
      el.textContent = String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0');
      if (left <= 0) { clearInterval(pomoTimer); toast('🍅 番茄钟到！休息一下吧'); }
    }, 1000);
  };
  $('pomoStop').onclick = () => { clearInterval(pomoTimer); left = 25 * 60; const el = $('pomoClock'); if (el) el.textContent = '25:00'; };
}
function openDecider() {
  openModal(`<h3>🎲 帮我决定</h3><input id="decInput" placeholder="候选项用空格隔开，如 火锅 烧烤 麻辣烫">
    <div style="text-align:center; font-size:21px; font-weight:800; margin:13px 0;" id="decOut">?</div>
    <div class="m-row"><button class="primary" id="decGo">抽一个</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  $('decGo').onclick = () => {
    const opts = $('decInput').value.trim().split(/\s+/).filter(Boolean);
    if (opts.length < 2) { $('decOut').textContent = '至少给两个选项'; return; }
    $('decOut').textContent = '🎉 ' + opts[Math.floor(Math.random() * opts.length)];
  };
}
function openFeedback() {
  openModal(`<h3>💬 意见反馈</h3><textarea id="fbText" rows="4" placeholder="写下你的建议或遇到的问题…"></textarea>
    <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="fbGo">提交</button></div>`);
  $('fbGo').onclick = async () => {
    try { const d = await api('/api/f3/feedback', { method: 'POST', body: { content: $('fbText').value.trim() } }); closeModal(); toast(d.priority ? '已提交，会员反馈优先处理 ⭐' : '已提交，谢谢反馈'); }
    catch (e) { toast(uiErrText38(e)); }
  };
}
/* 设置页加工具箱入口 */
(function () {
  const anchor = $('btnMediaTools');
  if (anchor && anchor.parentElement) {
    const b = document.createElement('button');
    b.className = 'ghost small'; b.textContent = '🧰 工具箱';
    b.onclick = openTools;
    anchor.parentElement.appendChild(b);
  }
  const anchor2 = $('btnGlobalSearch');
  if (anchor2 && anchor2.parentElement) {
    const b = document.createElement('button');
    b.className = 'ghost small'; b.textContent = '📁 文件传输助手';
    b.onclick = () => openChat('private', me.id);
    anchor2.parentElement.appendChild(b);
  }
})();
/* Tapback：双击或长按消息弹出六个反应，贴在气泡角上（落库 + 实时同步） */
document.addEventListener('dblclick', e => {
  const row = e.target.closest && e.target.closest('.msg-row');
  if (row && row._msg) openTapback(row._msg, row);
});
let lpTimer = null;
document.addEventListener('pointerdown', e => {
  const row = e.target.closest && e.target.closest('.msg-row');
  if (!row || !row._msg) return;
  if (e.target.closest && e.target.closest('video, .tapback-pop, .msg-menu48')) return;
  clearTimeout(lpTimer);
  const x = e.clientX, y = e.clientY;
  lpTimer = setTimeout(() => {
    if (typeof window.__msgLongPress48 === 'function') window.__msgLongPress48(row._msg, row, x, y);
    else openTapback(row._msg, row);
  }, 300);
});
['pointerup', 'pointermove', 'pointercancel'].forEach(ev => document.addEventListener(ev, () => clearTimeout(lpTimer), { passive: true }));
/* 定时发布动态 */
async function scheduleMoment() {
  const when = await uiPrompt('定时发布的时间（如 2026-11-29 20:00）');
  if (!when) return;
  const at = new Date(when.replace(' ', 'T')).getTime();
  if (!at || at < Date.now()) { toast('时间不正确'); return; }
  const content = ($('momentInput') && $('momentInput').value.trim()) || '';
  if (!content) { toast('先在发布框写好内容'); return; }
  try { await api('/api/f3/moments/schedule', { method: 'POST', body: { content, publishAt: at } }); toast('⏰ 已设定时发布：' + when); }
  catch (e) { toast(uiErrText38(e)); }
}
(function () {
  const pub = $('btnPublish');
  if (pub && pub.parentElement) {
    const b = document.createElement('button');
    b.className = 'ghost small'; b.textContent = '⏰ 定时';
    b.onclick = scheduleMoment;
    pub.parentElement.appendChild(b);
  }
})();

/* 浏览器适配：百度浏览器/百度App/UC/老内核 → 自动轻量模式（关模糊与动画，明显减少卡顿） */
(function () {
  const ua = navigator.userAgent || '';
  const lite = /baidubrowser|baiduboxapp|UCBrowser|QQBrowser\/[1-9]\.|MiuiBrowser\/1[0-2]\./i.test(ua)
    || !CSS || !CSS.supports || !CSS.supports('backdrop-filter', 'blur(2px)');
  if (lite) { document.body.classList.add('lite'); localStorage.setItem('xc_lite', '1'); }
  /* 屏幕比例自适应：超宽屏居中限宽，竖屏手机全幅 */
  const setVh = () => document.documentElement.style.setProperty('--vh', (window.innerHeight * 0.01) + 'px');
  setVh();
  window.addEventListener('resize', () => { clearTimeout(window._vhT); window._vhT = setTimeout(setVh, 120); }, { passive: true });
  window.addEventListener('orientationchange', () => setTimeout(setVh, 200), { passive: true });
})();

/* =====================================================================
   2026-12-05 全局增强：可拖拽 iOS 开关 / SVIP 粒子消散 / 共同好友
   ===================================================================== */
(function () {
  /* ---------- 可拖拽 iOS 开关（全站 .ios-sw/.mc-switch 统一委托） ----------
     拖动跟手（圆钮 transform 驱动）、过半吸附、松手弹簧过冲回稳（CSS cubic-bezier(.34,1.45,.44,1)）、
     颜色随拖动位置在灰↔绿之间实时插值；纯点击时保持原生 checkbox 行为与 change 事件不变；
     低端降级：不支持 Pointer Events 的环境自动退回原生点击切换。 */
  const SW_MAX = 19;
  const lerpC = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  let swD = null, swSuppress = false;
  document.addEventListener('click', e => {
    if (swSuppress && e.target && e.target.classList && (e.target.classList.contains('ios-sw') || e.target.classList.contains('mc-switch'))) {
      e.preventDefault(); e.stopImmediatePropagation(); swSuppress = false;
    }
  }, true);
  if (window.PointerEvent) {
    document.addEventListener('pointerdown', e => {
      const el = e.target.closest && e.target.closest('.ios-sw, .mc-switch');
      if (!el || el.disabled) return;
      swD = { el, x0: e.clientX, base: el.checked ? SW_MAX : 0, pos: el.checked ? SW_MAX : 0, moved: false };
      el.classList.add('sw-drag');
      try { el.setPointerCapture(e.pointerId); } catch {}
    });
    document.addEventListener('pointermove', e => {
      if (!swD) return;
      const dx = e.clientX - swD.x0;
      if (Math.abs(dx) > 3) swD.moved = true;
      if (!swD.moved) return;
      swD.pos = Math.max(0, Math.min(SW_MAX, swD.base + dx));
      swD.el.style.setProperty('--swx', swD.pos + 'px');
      const c = lerpC([233, 233, 234], [52, 199, 89], swD.pos / SW_MAX);
      swD.el.style.background = `rgb(${c[0]},${c[1]},${c[2]})`;
    });
    const swEnd = () => {
      if (!swD) return;
      const { el, pos, moved } = swD; swD = null;
      el.classList.remove('sw-drag');
      el.style.removeProperty('--swx');
      el.style.background = '';
      if (moved) {
        const want = pos > SW_MAX / 2;
        if (want !== el.checked) { el.checked = want; el.dispatchEvent(new Event('change', { bubbles: true })); }
        swSuppress = true; setTimeout(() => { swSuppress = false; }, 350);
      }
    };
    document.addEventListener('pointerup', swEnd);
    document.addEventListener('pointercancel', swEnd);
  }

  /* ---------- SVIP 粒子消散（HarmonyOS 风格）：关闭弹窗/删动态等破坏性动作触发 ----------
     状态来自 /api/f14/svip/state（后端字段 particle_dissolve_harmony / particle_level，仅 SVIP 可开）；
     粒子沿手势方向飘散、紫蓝微光；数量按强度与设备性能自适应；普通用户/未开启时走普通淡出（直接返回 false）。 */
  let _pt = null;
  async function ptState() {
    if (_pt) return _pt;
    try {
      const s = await api('/api/f14/svip/state');
      _pt = { on: !!(s && s.is_svip && s.particle && s.particle.on && s.particle.level > 0), level: s && s.particle ? s.particle.level : 0 };
    } catch { _pt = { on: false, level: 0 }; }
    return _pt;
  }
  window.refreshParticleState = () => { _pt = null; ptState(); };
  window.dissolveEl = async function (el, dirX) {
    if (!el || !el.getBoundingClientRect) return false;
    /* (21) 装扮动态总开关关掉时粒子全静止（含本消散与 features42 的迸发场景，口径统一） */
    if (document.body.classList.contains('dress-fx-off')) return false;
    const st = await ptState(); if (!st.on) return false;
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false;
    let n = [0, 26, 48, 80][st.level] || 48;
    if ((navigator.hardwareConcurrency || 8) <= 4) n = Math.ceil(n * 0.6);
    if (document.body.classList.contains('lite')) n = Math.ceil(n * 0.5);
    const cv = document.createElement('canvas'); cv.className = 'dissolve-canvas';
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = r.width * dpr; cv.height = r.height * dpr;
    cv.style.left = r.left + 'px'; cv.style.top = r.top + 'px'; cv.style.width = r.width + 'px'; cv.style.height = r.height + 'px';
    document.body.appendChild(cv);
    const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    const dir = dirX || 1;
    const ps = Array.from({ length: n }, () => ({
      x: Math.random() * r.width, y: Math.random() * r.height,
      vx: (0.35 + Math.random() * 0.95) * dir, vy: -(0.12 + Math.random() * 0.6),
      s: 1.1 + Math.random() * 2.6, life: 1, decay: 0.010 + Math.random() * 0.013,
    }));
    const t0 = performance.now();
    (function frame(t) {
      ctx.clearRect(0, 0, r.width, r.height);
      let alive = false;
      for (const p of ps) {
        if (p.life <= 0) continue; alive = true;
        p.x += p.vx * 2.3; p.y += p.vy * 2.3; p.vy -= 0.006; p.life -= p.decay;
        ctx.globalAlpha = Math.max(0, p.life) * 0.85;
        ctx.fillStyle = Math.random() < 0.5 ? '#0071e3' : '#d4af37';
        ctx.shadowColor = 'rgba(124,92,255,.8)'; ctx.shadowBlur = 6;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (alive && t - t0 < 1700) requestAnimationFrame(frame); else cv.remove();
    })(t0);
    return true;
  };
  /* 关闭弹窗时触发（原有关闭逻辑不变，粒子只是叠加的视觉层） */
  const _closeModal0 = closeModal;
  closeModal = function () {
    const box = $('modalBox'), mask = $('modalMask');
    if (box && mask && !mask.classList.contains('hidden')) dissolveEl(box, 1);
    _closeModal0();
  };
  /* 删除动态时触发 */
  if (typeof deleteMoment === 'function') {
    const _delMoment0 = deleteMoment;
    deleteMoment = async function (id) {
      const btn = document.querySelector(`[onclick="deleteMoment(${id})"]`);
      const card = btn && btn.closest('.moment');
      if (card) { dissolveEl(card, -1); card.style.transition = 'opacity .45s'; card.style.opacity = '.25'; }
      const _r = await _delMoment0(id);
      if (card && document.contains(card)) card.style.opacity = ''; /* fix1297 取消删除恢复不透明度 */
      return _r;
    };
  }

  /* ---------- 共同好友：主页与好友申请处展示，可点开名单 ---------- */
  window.showMutualFriends = async function (uid) {
    const d = await api('/api/friends/mutual/' + uid).catch(() => null); if (!d) return;
    if (d.hidden) {
      openModal(`<h3>共同好友</h3><div class="empty-tip">对方或你已关闭「共同好友可见」，名单不展示。<br>可在 设置 → 好友权限 里调整。</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
      return;
    }
    openModal(`<h3>共同好友（${d.count} 人）</h3>` +
      (d.list.map(u => `<div class="list-item" onclick="closeModal(); showProfile(${u.id})"><img class="avatar" src="${avatarUrl(u.avatar, u.username)}"><div class="grow"><div class="name">${esc(u.username)}</div><div class="preview">${esc(u.signature || '')}</div></div></div>`).join('') || '<div class="empty-tip">暂无共同好友</div>') +
      `<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  const _showProfile0 = showProfile;
  showProfile = async function (uid) {
    await _showProfile0(uid);
    if (!window.me || uid === me.id) return;
    const d = await api('/api/friends/mutual/' + uid).catch(() => null);
    if (!d || (!d.count && !d.hidden)) return;
    const head = document.querySelector('#profileCard .p-head');
    if (head && !$('mutualLine')) {
      const div = document.createElement('div');
      div.className = 'p-line'; div.id = 'mutualLine';
      /* (13) 任一方关闭「共同好友可见」→ 只显示已隐藏说明，不显示数量与名单 */
      div.innerHTML = d.hidden
        ? `<span style="color:var(--muted); font-size:13px;">共同好友已隐藏</span>`
        : `<span class="mutual-link" onclick="showMutualFriends(${uid})">共同好友 ${d.count} 人 ›</span>`;
      head.appendChild(div);
    }
  };
  const _rnf0 = renderNewFriendsPage;
  renderNewFriendsPage = async function () {
    await _rnf0();
    const list = await loadRequests().catch(() => []);
    const rows = document.querySelectorAll('#nfList .af-row');
    rows.forEach((row, i) => {
      const r = (list || [])[i];
      if (!r || r.status !== 'pending') return;
      api('/api/friends/mutual/' + r.from_id).then(d => {
        if (d && d.count) {
          const pv = row.querySelector('.preview');
          if (pv) pv.innerHTML += ` · <span class="mutual-link" onclick="showMutualFriends(${r.from_id})">共同好友 ${d.count} 人</span>`;
        }
      }).catch(() => {});
    });
  };
})();
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
