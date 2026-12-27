/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.14) 后台前端静态契约自测：node public/admin/v114-contract.test.js
 * 不被 index.html / admin-perf.js 加载，仅供发版前核对接口路径与关键口径。 */
'use strict';
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const read = f => fs.readFileSync(path.join(dir, f), 'utf8');
let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

const v114 = read('v114.js'), ops4 = read('ops4.js'), v113 = read('v113.js');
const admin = read('admin.js'), perf = read('admin-perf.js');

/* 用户详情聚合与兜底接口 */
for (const p of ['/admin/api/users/', '/full-profile', '/center',
  '/admin/api/v113/device/list', '/admin/api/v113/login-history',
  '/admin/api/v113/face/users/', '/ticket',
  '/admin/api/nfc/records', '/admin/api/bluetooth/logs']) {
  ok(v114.includes(p), 'v114 calls ' + p);
}
ok(v114.includes('window.openUcDetail'), 'v114 overrides openUcDetail');
ok(v114.includes('刷新最新') && v114.includes('_t='), 'detail pulls fresh (cache-bust)');
ok(v114.includes('重试这一块'), 'section independent retry');
for (const btn of ['walletAdmin(', 'accountLimitAdmin(', 'freezeWallet(', 'resetLoginPwAdmin(',
  'resetPayPwAdmin(', 'setVipDirect(', 'banUser(', 'forceLogout(']) {
  ok(v114.includes(btn), 'detail keeps button ' + btn);
}
/* 账户限制封顶 */
ok(admin.includes('fmtLimitCents') && admin.includes('1e14'), 'admin limit cap helper');
ok(v114.includes('limitTxt(u.admin_daily_limit_cents)'), 'detail limit uses cap');
/* NFC / 蓝牙页与注册 */
for (const p of ['/admin/api/nfc/config', '/admin/api/bluetooth/config',
  'v114nfc', 'v114bluetooth', 'NFC 管理', '蓝牙管理', '红包有效期', '断开策略']) {
  ok(v114.includes(p), 'v114 nfc/bt ' + p);
}
ok(perf.includes('/admin/v114.js'), 'admin-perf loads v114');
ok(perf.indexOf('v114.js') < perf.indexOf('mobile.js'), 'v114 before mobile (grid collects)');
ok(perf.includes('full-profile'), 'perf never caches full-profile');
/* IP 风控对齐真实接口，不再调不存在路径 */
for (const p of ['/ip-risk/overview', '/ip-rules', '/ip-risk/settings', 'ip_or_cidr', 'proxyBlock', 'regionsBlocked']) {
  ok(ops4.includes(p), 'ops4 ip ' + p);
}
ok(!ops4.includes("api('/ip-risk/block'") && !ops4.includes("api('/ip-risk/batch-block'"),
  'ops4 no dead ip-risk block endpoints');
/* 健康探针按 items 实算 + 告警原因 */
ok(ops4.includes('counted.length') && ops4.includes('告警原因') && ops4.includes("'na'"),
  'ops4 health counts from items, na excluded, alert reasons');
/* v113 字段对齐 */
for (const p of ['can_view_image', 'server_ip', 'ip_region', 'location_status', 'banned:']) {
  ok(v113.includes(p), 'v113 field ' + p);
}
ok(v113.includes('未授权定位') && v113.includes('未上报'), 'v113 empty-data reasons');
/* 无廉价 emoji（v114 新增代码） */
ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(v114), 'v114 no emoji');

console.log(`v114 contract: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
