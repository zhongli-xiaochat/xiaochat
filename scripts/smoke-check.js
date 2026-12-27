#!/usr/bin/env node
/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.63 全业务自检：服务器上直接 `npm run smoke`
 * 默认只读探活（不注册账号、不写生产数据）：本地文件/数据库/磁盘/内存/PM2 双服务/
 * 前台/后台/版本/测速/Socket.IO/人脸服务 + 各业务接口未登录探活（401/403=路由活着且鉴权正常，
 * 404/500=真故障）。完整隔离套件未随开源候选包分发。
 * 指定地址：npm run smoke -- --base https://example.com   机器可读：--json
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { execFile, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const JSON_OUT = args.includes('--json');

if (args.includes('--full')) { console.log('完整隔离套件未随开源候选包分发，请用默认只读探活。'); return; }

let pass = 0, warn = 0, fail = 0;
const rows = [];
function ok(name, cond, detail) {
  if (cond) { pass++; rows.push({ name, status: 'ok', detail: detail || '' }); if (!JSON_OUT) console.log('✅ ' + name + (detail ? '（' + detail + '）' : '')); }
  else { fail++; rows.push({ name, status: 'fail', detail: detail || '' }); if (!JSON_OUT) console.log('❌ ' + name + (detail ? '（' + detail + '）' : '')); }
}
function warning(name, detail) {
  warn++; rows.push({ name, status: 'warn', detail: detail || '' });
  if (!JSON_OUT) console.log('⚠️ ' + name + (detail ? '（' + detail + '）' : ''));
}

async function fetchTimeout(url, ms, opts) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms || 8000);
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: 'manual', method: (opts&&opts.method)||'GET', body: opts&&opts.body, headers: { 'User-Agent': 'xiaochat-smoke/5.0.175', ...((opts&&opts.headers)||{}) } });
    const text = await r.text();
    return { status: r.status, text, ms: Date.now() - t0, headers: r.headers };
  } finally { clearTimeout(t); }
}

function tcpProbe(host, port, ms) {
  return new Promise(resolve => {
    const sock = net.connect({ host, port });
    const done = v => { try { sock.destroy(); } catch {} resolve(v); };
    sock.setTimeout(ms || 2500);
    sock.on('connect', () => done(true));
    sock.on('timeout', () => done(false));
    sock.on('error', () => done(false));
  });
}

function pm2List() {
  return new Promise(resolve => {
    execFile('pm2', ['jlist'], { timeout: 8000 }, (err, stdout) => {
      if (err) return resolve(null);
      try { resolve(JSON.parse(stdout)); } catch { resolve(null); }
    });
  });
}

(async () => {
  if (!JSON_OUT) console.log('小聊全业务自检（只读，不写生产数据）');
  const V = require(path.join(ROOT, 'src/version.js'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  /* ---- 本地文件与版本 ---- */
  ok('版本号一致', pkg.version === V.name, 'v' + V.name + '/code ' + V.code);
  ok('自检命令已注册', !!(pkg.scripts && pkg.scripts.smoke), 'npm run smoke');
  for (const [name, rel] of [['前台页面文件', 'public/index.html'], ['后台页面文件', 'public/admin/index.html'], ['主服务入口', 'src/server.js'], ['人脸服务入口', 'face-svc/server.js']]) {
    ok(name, fs.existsSync(path.join(ROOT, rel)), rel);
  }

  /* ---- 数据库（只读打开，不改数据） ---- */
  const dbPath = path.join(ROOT, 'data/chat.db');
  if (!fs.existsSync(dbPath)) {
    warning('数据库文件', 'data/chat.db 不存在，首次启动会自动创建');
  } else {
    try {
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(dbPath, { readOnly: true });
      const qc = db.prepare('PRAGMA quick_check').get();
      const qcVal = qc && Object.values(qc)[0];
      ok('数据库完整性', qcVal === 'ok', String(qcVal));
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
      ok('数据库表数量', tables.length >= 50, tables.length + ' 张表');
      for (const t of ['users', 'wallets', 'wallet_txns']) ok('关键表 ' + t, tables.includes(t));
      const users = db.prepare('SELECT COUNT(*) c FROM users').get().c;
      ok('用户表可读', Number(users) >= 0, '共 ' + users + ' 个用户');
      db.close();
    } catch (e) { ok('数据库只读检查', false, e.message); }
  }

  /* ---- 磁盘 / 内存 / 上传目录 ---- */
  try {
    const st = fs.statfsSync(ROOT);
    const freeGB = st.bavail * st.bsize / 1073741824;
    if (freeGB < 0.5) ok('磁盘剩余空间', false, '仅剩 ' + freeGB.toFixed(2) + ' GB，先清理备份/日志');
    else if (freeGB < 2) warning('磁盘剩余空间', '仅剩 ' + freeGB.toFixed(2) + ' GB，建议清理旧备份');
    else ok('磁盘剩余空间', true, freeGB.toFixed(1) + ' GB');
  } catch (e) { warning('磁盘剩余空间', '无法读取：' + e.message); }
  const freeMemMB = Math.round(os.freemem() / 1048576);
  if (freeMemMB < 150) warning('可用内存', freeMemMB + ' MB，偏紧');
  else ok('可用内存', true, freeMemMB + ' MB');
  const upDir = path.join(ROOT, 'uploads');
  try { fs.accessSync(upDir, fs.constants.W_OK); ok('上传目录可写', true, 'uploads/'); }
  catch { warning('上传目录可写', 'uploads/ 不可写或不存在，图片/文件上传会失败'); }

  /* ---- PM2 双服务（服务器上才有，本地开发机跳过为警告） ---- */
  const procs = await pm2List();
  if (!procs) warning('PM2 进程检查', '本机没有 pm2 或读不到进程列表（服务器上应能读到）');
  else {
    for (const name of ['xiao-chat', 'face-svc']) {
      const p = procs.find(x => x.name === name);
      if (!p) { if (name === 'face-svc') warning('PM2 ' + name, '未在 PM2 里，人脸将降级密码验证'); else ok('PM2 ' + name, false, '未找到进程'); }
      else ok('PM2 ' + name, p.pm2_env && p.pm2_env.status === 'online', (p.pm2_env && p.pm2_env.status) + '，重启 ' + ((p.pm2_env && p.pm2_env.restart_time) || 0) + ' 次');
    }
  }

  /* ---- 确定探活地址：参数 > 环境变量 > 本机 3000 > 线上域名 ---- */
  let base = '';
  const bi = args.indexOf('--base');
  if (bi >= 0 && args[bi + 1]) base = args[bi + 1].replace(/\/$/, '');
  else if (process.env.XC_SMOKE_BASE) base = process.env.XC_SMOKE_BASE.replace(/\/$/, '');
  else {
    const local = 'http://127.0.0.1:' + (process.env.PORT || 3000);
    try { const r = await fetchTimeout(local + '/api/perf/ping', 3000); if (r.status < 500) base = local; } catch {}
    if (!base) base = local; /* fix1297 本地挂了就如实失败,不拿线上域名冒充本地自检;探远程用 --base */
  }
  if (!JSON_OUT) console.log('探活地址：' + base);

  async function probe(name, urlPath, accept, checkBody) {
    try {
      const r = await fetchTimeout(base + urlPath, 10000);
      let good = accept.includes(r.status);
      let detail = 'HTTP ' + r.status + '，' + r.ms + 'ms';
      if (good && checkBody) { const c = checkBody(r); if (c !== true) { good = false; detail += '，' + c; } }
      ok(name, good, detail);
      return r;
    } catch (e) { ok(name, false, '连不上：' + (e.cause && e.cause.code || e.message)); return null; }
  }

  /* ---- 页面与公开接口 ---- */
  await probe('前台首页', '/', [200], r => /<html/i.test(r.text) || '返回内容不是网页');
  await probe('后台页面', '/admin/', [200, 301, 302], r => r.status !== 200 || /<html/i.test(r.text) || '返回内容不是网页');
  await probe('版本接口', '/api/version/current', [200], r => {
    try {
      const j = JSON.parse(r.text); const d = j.data || j;
      const name = d.version_name || d.name;
      return name === V.name || ('线上版本 ' + name + '，本地代码 v' + V.name + '，先部署新版源码再自检');
    } catch { return '版本接口返回不是 JSON'; }
  });
  await probe('测速接口', '/api/perf/ping', [200]);
  /* 5.0.174+ 握手前鉴权：无凭证 403 且不发 sid 是预期安全行为，不是故障 */
  await probe('实时聊天通道无凭证拒绝', '/socket.io/?EIO=4&transport=polling', [403], r => !r.text.includes('\"sid\"') || '无凭证握手不应发 sid');
  /* 登录 ticket 握手应 200 发 sid：XC_SMOKE_WS_TICKET 直接给票，或 XC_SMOKE_AUTH_TOKEN 换票 */
  {
    let ticket = process.env.XC_SMOKE_WS_TICKET || '';
    if (!ticket && process.env.XC_SMOKE_AUTH_TOKEN) {
      try {
        const tr = await fetchTimeout(base + '/api/auth/ws-ticket', 10000, { method: 'POST', headers: { Authorization: 'Bearer ' + process.env.XC_SMOKE_AUTH_TOKEN, 'Content-Type': 'application/json' }, body: '{}' });
        ticket = (JSON.parse(tr.text) || {}).ticket || '';
        if (!ticket) ok('登录 ticket 换取', false, 'HTTP ' + tr.status);
      } catch (e) { ok('登录 ticket 换取', false, e.message); }
    }
    if (ticket) await probe('实时聊天通道登录ticket握手', '/socket.io/?EIO=4&transport=polling&ticket=' + encodeURIComponent(ticket), [200], r => r.text.includes('sid') || '握手响应异常');
    else if (!JSON_OUT) console.log('ℹ️ 登录 ticket 握手未测（未提供 XC_SMOKE_WS_TICKET/XC_SMOKE_AUTH_TOKEN，只读冒烟不登录）');
  }
  await probe('隐私政策页', '/privacy.html', [200]);
  await probe('用户协议页', '/terms.html', [200]);

  /* ---- 各业务接口未登录探活：401/403 说明路由活着且鉴权正常；404/500 才是故障 ---- */
  const biz = [
    ['钱包接口', '/api/wallet/me'],
    ['消息会话接口', '/api/messages/conversations'],
    ['好友接口', '/api/friends/list'],
    ['群聊接口', '/api/groups'],
    ['动态接口', '/api/moments/feed'],
    ['贷款接口', '/api/loan/me'],
    ['存款接口', '/api/deposit/me'],
    ['税务接口', '/api/tax/me'],
    ['相册接口', '/api/albums'],
    ['收藏接口', '/api/favorites'],
    ['打卡接口', '/api/checkin/status'],
    ['后台接口鉴权', '/admin/api/ops/overview'],
  ];
  for (const [name, p] of biz) await probe(name, p, [401, 403]); /* fix1297 未登录200=鉴权失效,必须失败 */

  /* ---- 人脸服务 TCP ---- */
  const facePort = Number(process.env.FACE_SVC_PORT || 3101);
  if (await tcpProbe('127.0.0.1', facePort)) ok('人脸服务端口', true, '127.0.0.1:' + facePort + ' 连通');
  else warning('人脸服务端口', '127.0.0.1:' + facePort + ' 连不上，人脸功能降级密码验证（查 pm2 logs face-svc）');

  if (JSON_OUT) console.log(JSON.stringify({ version: V, base, pass, warn, fail, rows }, null, 2));
  else {
    console.log('自检完成：✅ 通过 ' + pass + ' 项，⚠️ 警告 ' + warn + ' 项，❌ 失败 ' + fail + ' 项');
    console.log(fail ? '有失败项：把上面 ❌ 那几行截图发回来。' : '全部核心服务正常。完整 720 项全流程自检：npm run smoke -- --full');
  }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('自检本身出错：' + e.message); process.exit(1); });
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
