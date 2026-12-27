/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (24) 后台综合安全：越权检测 / XSS&CSRF / DDoS / 敏感文件巡检 / 安全自查中心
// 全部规则真实对应服务端校验点（utils/sec24.js + server.js 中间件 + sockets/friends 链路），无假开关。
const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { adminAuth, hasPerm, isOwner } = require('../middleware/admin-auth');
const { JWT_SECRET } = require('../middleware/auth');
const sec24 = require('../utils/sec24');
const { safeArr } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */

db.exec(`CREATE TABLE IF NOT EXISTS sec_inspection (
  id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT, kind TEXT DEFAULT '', detail TEXT DEFAULT '',
  status TEXT DEFAULT 'open', note TEXT DEFAULT '', found_at INTEGER DEFAULT 0, handled_by INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS sec_sca_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, bad_below TEXT, severity TEXT DEFAULT 'medium',
  fix TEXT DEFAULT '', note TEXT DEFAULT '', created_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS sec_selfcheck (
  id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER DEFAULT 0, created_at INTEGER DEFAULT 0,
  score INTEGER DEFAULT 0, summary TEXT DEFAULT '', report TEXT DEFAULT ''
)`);
// SCA 离线规则种子（已知高危版本下限，管理员可增补）
const SCA_SEED = [
  ['ws', '8.17.1', 'high', '升级 ws 到 >=8.17.1', 'CVE-2024-37890：畸形帧拒绝服务'],
  ['jsonwebtoken', '9.0.0', 'high', '升级 jsonwebtoken 到 >=9.0.0', '旧版密钥混淆/算法绕过风险'],
  ['semver', '7.5.2', 'high', '升级 semver 到 >=7.5.2', 'CVE-2022-25883：正则拒绝服务'],
  ['express', '4.19.2', 'medium', '升级 express 到 >=4.19.2', 'CVE-2024-29041：开放重定向'],
  ['follow-redirects', '1.15.6', 'medium', '升级 follow-redirects 到 >=1.15.6', '跨域重定向泄露敏感请求头'],
  ['socket.io', '4.7.5', 'low', '保持 socket.io 为最新补丁版', '基线巡检规则'],
];
try {
  if (!db.prepare('SELECT COUNT(*) c FROM sec_sca_rules').get().c) {
    const ins = db.prepare('INSERT INTO sec_sca_rules(name, bad_below, severity, fix, note, created_at) VALUES (?,?,?,?,?,?)');
    SCA_SEED.forEach(r => ins.run(r[0], r[1], r[2], r[3], r[4], Date.now()));
  }
} catch {}

const router = express.Router();
router.use(adminAuth);
router.use((req, res, next) => {
  if (!hasPerm(req.admin, 'security')) return res.status(403).json({ code: 403, msg: require('../middleware/admin-auth').permDeniedMsg('security'), perm: 'security' });
  /* v1.23.21 配置下发不能关闭安全模块：子管理员可调参数，但关闭越权/XSS/蠕虫/泄露防护仅站长 */
  if (req.method === 'POST' && /\/config$/.test(req.path) && !isOwner(req.admin)) {
    const b = req.body || {};
    if (b.enabled === false || b.xss_enabled === false || b.worm_enabled === false) {
      return res.status(403).json({ code: 403, msg: '关闭安全防护模块仅站长可操作', perm: 'owner' });
    }
  }
  next();
});
const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

/* ================= 模块1：越权行为检测 ================= */
router.get('/idor/status', (req, res) => {
  res.json({
    config: {
      enabled: sec24.on('idor_detect', '1'),
      window_sec: sec24.num('idor_window_sec', 300),
      max_denied: sec24.num('idor_max_denied', 12),
      block_sec: sec24.num('idor_block_sec', 600),
    },
    hits_today: db.prepare('SELECT COUNT(*) c FROM sec_idor_hits WHERE created_at>=?').get(today0()).c,
    recent_hits: db.prepare('SELECT h.*, u.username FROM sec_idor_hits h LEFT JOIN users u ON u.id=h.uid ORDER BY h.id DESC LIMIT 50').all(),
    active_blocks: db.prepare("SELECT b.*, u.username FROM sec_idor_blocks b LEFT JOIN users u ON b.who='u' || u.id WHERE b.until>? ORDER BY b.until DESC").all(Date.now()),
    audited_endpoints_note: '全站带资源 ID 接口已逐个审计：消息删除/订单详情/退款/留言删除/打卡/文件/股票/支付记录均以会话 uid 校验归属；越权统一返回「无权访问该资源」且不区分资源是否存在。',
  });
});
router.post('/idor/config', (req, res) => {
  const b = req.body || {};
  if (typeof b.enabled === 'boolean') sec24.set('idor_detect', b.enabled ? '1' : '0');
  ['idor_window_sec', 'idor_max_denied', 'idor_block_sec'].forEach(k => {
    const key = k.replace('idor_', '');
    if (b[key] !== undefined) sec24.set(k, String(Math.max(1, Math.floor(Number(b[key]) || 0))));
  });
  sec24.audit(req.admin.id, 'idor_config', JSON.stringify(b).slice(0, 200));
  res.json({ ok: true });
});
router.post('/idor/unblock', (req, res) => {
  db.prepare('DELETE FROM sec_idor_blocks WHERE who=?').run(String((req.body || {}).who || ('u' + (Number((req.body || {}).user_id) || 0))));
  sec24.audit(req.admin.id, 'idor_unblock', 'user ' + (req.body || {}).user_id);
  res.json({ ok: true });
});

/* ================= 模块2：XSS & CSRF 防护 ================= */
router.get('/xss/status', (req, res) => {
  const byCat = {};
  db.prepare('SELECT scene AS category, COUNT(*) c FROM sec_content_blocks WHERE created_at>=? GROUP BY scene').all(today0())
    .forEach(r => { byCat[r.category] = r.c; });
  res.json({
    config: {
      xss_enabled: sec24.on('xss_screen', '1'),
      xss_action: sec24.get('xss_action', 'block'),
      worm_enabled: sec24.on('worm_detect', '1'),
      worm_window_sec: sec24.num('worm_window_sec', 60),
      worm_action: sec24.get('worm_action', 'mute'),
      worm_msg_max: sec24.num('worm_msg_max', 40),
      worm_dup_max: sec24.num('worm_dup_max', 6),
      worm_friend_max: sec24.num('worm_friend_max', 10),
      csrf_enabled: true, // server.js 同源校验常开，无关闭口（关闭即裸奔，不提供假开关）
    },
    stats_today: byCat,
    builtin_patterns: sec24.xssPatterns().map(p => p.name),
    custom_patterns: db.prepare("SELECT id, name, value AS pattern, note FROM sec_signatures WHERE kind='pattern' AND note LIKE 'xss:%' ORDER BY id").all(),
    blocks: db.prepare('SELECT b.*, u.username FROM sec_content_blocks b LEFT JOIN users u ON u.id=b.user_id ORDER BY b.id DESC LIMIT 80').all(),
  });
});
router.post('/xss/config', (req, res) => {
  const b = req.body || {};
  if (typeof b.xss_enabled === 'boolean') sec24.set('xss_screen', b.xss_enabled ? '1' : '0');
  if (typeof b.worm_enabled === 'boolean') sec24.set('worm_detect', b.worm_enabled ? '1' : '0');
  if (['limit', 'mute'].includes(b.worm_action)) sec24.set('worm_action', b.worm_action);
  if (['alert', 'block', 'block_mute'].includes(b.xss_action)) sec24.set('xss_action', b.xss_action);
  ['worm_window_sec', 'worm_msg_max', 'worm_dup_max', 'worm_friend_max', 'xss_mute_min', 'worm_mute_min'].forEach(k => {
    if (b[k] !== undefined) sec24.set(k, String(Math.max(1, Math.floor(Number(b[k]) || 0))));
  });
  sec24.audit(req.admin.id, 'xss_config', JSON.stringify(b).slice(0, 200));
  res.json({ ok: true });
});
router.post('/xss/patterns', (req, res) => {
  const b = req.body || {};
  const pat = String(b.pattern || '').trim();
  if (pat.length < 3 || pat.length > 200) return res.status(400).json({ msg: '特征需 3-200 字符' });
  try { new RegExp(pat, 'i'); } catch { return res.status(400).json({ msg: '特征不是合法正则' }); }
  const info = db.prepare("INSERT INTO sec_signatures(name, kind, value, note, builtin, created_by, created_at) VALUES (?, 'pattern', ?, ?, 0, ?, ?)")
    .run(String(b.name || '自定义').slice(0, 30), pat, 'xss:' + String(b.name || '自定义').slice(0, 30), req.admin.id, Date.now());
  sec24.audit(req.admin.id, 'xss_pattern_add', pat.slice(0, 80));
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.delete('/xss/patterns/:id', (req, res) => {
  db.prepare("DELETE FROM sec_signatures WHERE id=? AND note LIKE 'xss:%'").run(req.params.id);
  sec24.audit(req.admin.id, 'xss_pattern_del', '#' + req.params.id);
  res.json({ ok: true });
});
router.post('/xss/blocks/:id/release', (req, res) => {
  const reason = String((req.body || {}).reason || '').trim();
  if (!reason) return res.status(400).json({ msg: '放行必须填写理由（留痕审计）' });
  const r = db.prepare('SELECT * FROM sec_content_blocks WHERE id=?').get(req.params.id);
  if (!r) return res.status(404).json({ msg: '记录不存在' });
  db.prepare("UPDATE sec_content_blocks SET status='released', release_reason=?, handled_by=?, handled_at=? WHERE id=?").run(reason.slice(0, 200), req.admin.id, Date.now(), req.params.id);
  sec24.audit(req.admin.id, 'xss_block_release', '#' + req.params.id + ' 理由：' + reason.slice(0, 120));
  res.json({ ok: true, note: '已标记放行（仅审计标记，被拦内容未发布，用户需重新发布）' });
});
router.delete('/xss/blocks/:id', (req, res) => {
  db.prepare('DELETE FROM sec_content_blocks WHERE id=?').run(req.params.id);
  sec24.audit(req.admin.id, 'xss_block_delete', '#' + req.params.id);
  res.json({ ok: true });
});

/* ================= 模块3：DDoS 流量防护 ================= */
router.get('/ddos/status', (req, res) => {
  const total = os.totalmem(), free = os.freemem();
  let wsOnline = null;
  try { if (global.__io && global.__io.engine) wsOnline = global.__io.engine.clientsCount; } catch {}
  res.json({
    cpu_load: os.loadavg(),
    cpu_cores: os.cpus().length,
    mem_used_pct: Math.round((1 - free / total) * 100),
    mem_free_mb: Math.round(free / 1048576), mem_total_mb: Math.round(total / 1048576),
    proc_mem_mb: Math.round(process.memoryUsage().rss / 1048576),
    uptime_sec: Math.floor(process.uptime()),
    ws_online: wsOnline,
    blocks_today: db.prepare("SELECT COUNT(*) c FROM sec_alerts WHERE type IN ('ddos','scan_block','ratelimit','leak') AND created_at>=?").get(today0()).c,
    captcha_flags_active: db.prepare('SELECT COUNT(*) c FROM sec_captcha_flags WHERE until>?').get(Date.now()).c,
    ip_rules_active: (() => { try { return db.prepare("SELECT COUNT(*) c FROM sec_ip_rules WHERE kind='black'").get().c; } catch { return 0; } })(),
    config: {
      rl_login_max: sec24.num('rl_login_max', 30),
      rl_upload_max: sec24.num('rl_upload_max', 60),
      rl_pay_max: sec24.num('rl_pay_max', 30),
      rl_scan_max: sec24.num('rl_scan_max', 60),
      rl_vip_mult: sec24.num('rl_vip_mult', 2),
      ws_max_per_account: sec24.num('ws_max_per_account', 5),
      degrade_on: sec24.on('degrade_on', '0'),
      degrade_cpu_pct: sec24.num('degrade_cpu_pct', 85),
      degrade_mem_pct: sec24.num('degrade_mem_pct', 88),
      degrade_items: sec24.get('degrade_items', 'moments,wall'),
      degraded_now: sec24.degradedItems(),
    },
    note: '本页为应用层防护（限流/验证/降级/封禁）。上游流量清洗与 CDN 抗 D 属云厂商侧能力，不在本站范围内。',
  });
});
router.post('/ddos/config', (req, res) => {
  const b = req.body || {};
  ['rl_login_max', 'rl_upload_max', 'rl_pay_max', 'rl_scan_max', 'rl_vip_mult', 'ws_max_per_account', 'degrade_cpu_pct', 'degrade_mem_pct']
    .forEach(k => { if (b[k] !== undefined) sec24.set(k, String(Math.max(1, Math.floor(Number(b[k]) || 0)))); });
  if (typeof b.degrade_on === 'boolean') sec24.set('degrade_on', b.degrade_on ? '1' : '0');
  if (b.degrade_items !== undefined) {
    const items = String(b.degrade_items).split(',').map(s => s.trim()).filter(s => ['moments', 'wall', 'stats'].includes(s));
    sec24.set('degrade_items', items.join(','));
  }
  sec24.audit(req.admin.id, 'ddos_config', JSON.stringify(b).slice(0, 200));
  res.json({ ok: true });
});

// 一键维护模式（复用既有 maintenance 设置 + IP 白名单 maintenance_ips）
router.post('/ddos/maintenance', (req, res) => {
  const b = req.body || {};
  const setSetting = (k, v) => require('../utils/site-settings').set(k, v); // 写穿透缓存，维护模式立即生效
  if (typeof b.on === 'boolean') setSetting('maintenance', b.on ? '1' : '0');
  if (b.ips !== undefined) setSetting('maintenance_ips', String(b.ips).slice(0, 300));
  sec24.audit(req.admin.id, 'maintenance', JSON.stringify(b).slice(0, 200));
  res.json({ ok: true });
});
router.get('/ddos/maintenance', (req, res) => {
  const g = k => { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : ''; };
  res.json({ on: g('maintenance') === '1', ips: g('maintenance_ips') });
});

/* ================= 模块4：敏感文件与目录防护 + 巡检 ================= */
function runInspection() {
  const root = path.join(__dirname, '..', '..');
  const badExt = ['.sql', '.bak', '.zip', '.tar', '.tgz', '.key', '.pem', '.dump', '.swp', '.log'];
  const findings = [];
  let scanned = 0;
  const walk = (dir, depth) => {
    if (depth > 6 || scanned > 8000) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (scanned > 8000) return;
      const p = path.join(dir, e.name);
      const rel = path.relative(root, p);
      if (e.isDirectory()) {
        if (['node_modules', '.git'].includes(e.name)) continue;
        walk(p, depth + 1);
      } else {
        scanned++;
        const lower = e.name.toLowerCase();
        const ext = path.extname(lower);
        const inPublic = rel.startsWith('public' + path.sep) || rel.startsWith('public/');
        const inData = rel.startsWith('data' + path.sep) || rel.startsWith('data/');
        if (lower === '.env') { findings.push({ path: rel, kind: 'config', detail: '.env 存在（正常运行所需）；请确认文件权限为 600 且不对外提供下载' }); continue; }
        if (badExt.includes(ext) && (inPublic || !inData)) {
          findings.push({ path: rel, kind: 'sensitive_file', detail: `敏感后缀文件 ${ext} 出现在 ${inPublic ? '对外静态目录 public/' : '站点目录'}，可能被直链下载` });
        }
        if (lower.endsWith('.env.bak') || lower.includes('backup')) {
          findings.push({ path: rel, kind: 'backup_file', detail: '疑似备份文件，可能含配置/数据' });
        }
      }
    }
  };
  walk(root, 0);
  const now = Date.now();
  const ins = db.prepare('INSERT INTO sec_inspection(path, kind, detail, found_at) VALUES (?,?,?,?)');
  let added = 0;
  for (const f of findings) {
    const dup = db.prepare("SELECT id FROM sec_inspection WHERE path=? AND status='open'").get(f.path);
    if (!dup) { ins.run(f.path, f.kind, f.detail, now); added++; }
  }
  return { scanned, found: findings.length, added };
}
router.get('/leak/status', (req, res) => {
  res.json({
    config: {
      enabled: sec24.on('leak_enabled', '1'),
      suffixes: sec24.get('leak_suffixes', ''),
      paths: sec24.get('leak_paths', ''),
      scan404_max: sec24.num('scan404_max', 20),
      scan404_window_sec: sec24.num('scan_window_sec', 60),
    },
    blocks_today: db.prepare("SELECT COUNT(*) c FROM sec_alerts WHERE type IN ('leak','scan_block') AND created_at>=?").get(today0()).c,
    inspections: db.prepare('SELECT * FROM sec_inspection ORDER BY id DESC LIMIT 100').all(),
    defaults_note: '默认拦截后缀：.sql/.env/.bak/.git/.log/.tar/.key/.conf/.ini/.swp/.dump/.db/.sqlite/.pem；.zip 不拦（站内有正常 zip 下载，改走业务接口校验）。',
  });
});
router.post('/leak/config', (req, res) => {
  const b = req.body || {};
  if (typeof b.enabled === 'boolean') sec24.set('leak_enabled', b.enabled ? '1' : '0');
  if (b.suffixes !== undefined) sec24.set('leak_suffixes', String(b.suffixes).slice(0, 500));
  if (b.paths !== undefined) sec24.set('leak_paths', String(b.paths).slice(0, 500));
  if (b.scan404_max !== undefined) sec24.set('scan404_max', String(Math.max(1, Math.floor(Number(b.scan404_max) || 0))));
  if (b.scan404_window_sec !== undefined) sec24.set('scan_window_sec', String(Math.max(1, Math.floor(Number(b.scan404_window_sec) || 0))));
  sec24.audit(req.admin.id, 'leak_config', JSON.stringify(b).slice(0, 200));
  res.json({ ok: true });
});
router.post('/leak/inspect', (req, res) => {
  const r = runInspection();
  sec24.audit(req.admin.id, 'leak_inspect', `扫描 ${r.scanned} 个文件，新检出 ${r.added} 项`);
  res.json({ ok: true, ...r });
});
router.post('/leak/ignore', (req, res) => {
  const b = req.body || {};
  const note = String(b.note || '').trim();
  if (!note) return res.status(400).json({ msg: '标记忽略必须填写备注（留痕）' });
  db.prepare("UPDATE sec_inspection SET status='ignored', note=?, handled_by=? WHERE id=?").run(note.slice(0, 200), req.admin.id, Number(b.id) || 0);
  sec24.audit(req.admin.id, 'leak_ignore', '#' + b.id + ' ' + note.slice(0, 100));
  res.json({ ok: true });
});

/* ================= 模块7：安全自查中心 ================= */
function cmpVer(a, b) {
  const pa = String(a).split('.').map(x => parseInt(x, 10) || 0);
  const pb = String(b).split('.').map(x => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) { if (pa[i] !== pb[i]) return pa[i] - pb[i]; }
  return 0;
}
function installedDeps() {
  const root = path.join(__dirname, '..', '..');
  const out = {};
  try {
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
    Object.entries(lock.packages || {}).forEach(([k, v]) => {
      if (k.startsWith('node_modules/') && v && v.version) out[k.slice('node_modules/'.length)] = v.version;
    });
  } catch {}
  if (!Object.keys(out).length) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
      Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }).forEach(n => {
        try { out[n] = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', n, 'package.json'), 'utf8')).version; } catch {}
      });
    } catch {}
  }
  return out;
}
async function runSelfCheck(adminId) {
  const findings = [];
  const add = (item, severity, type, detail, fix) => findings.push({ item, severity, type, detail, fix: fix || '' });
  const port = process.env.PORT || 3000;
  const base = `http://127.0.0.1:${port}`;
  // 1) 端口与资产基线（真检测：读本机监听表）
  try {
    let out = '';
    try { out = execSync('ss -tln 2>/dev/null || netstat -tln 2>/dev/null || true', { timeout: 5000 }).toString(); } catch {}
    const ports = new Set();
    out.split('\n').forEach(l => { const m = l.match(/[:.](\d+)\s/); if (m) ports.add(Number(m[1])); });
    const highRisk = { 3306: 'MySQL', 6379: 'Redis', 27017: 'MongoDB', 5432: 'PostgreSQL', 9200: 'Elasticsearch', 2375: 'Docker' };
    Object.entries(highRisk).forEach(([p, name]) => {
      if (ports.has(Number(p))) add(`高危端口 ${p}（${name}）正在监听`, 'high', 'check', '本机监听表中发现该端口；若监听 0.0.0.0 且云防火墙放行，数据库可能被公网直连', '云厂商防火墙只放行业务端口（80/443/面板），数据库端口仅本机或内网监听');
    });
    if (ports.has(22)) add('SSH 端口 22 正在监听', 'medium', 'check', '远程管理端口开放（云服务器常见）', '使用密钥登录、关闭密码登录，并限制来源 IP');
    if (ports.size) add('本机监听端口基线', 'info', 'check', '当前监听端口：' + [...ports].sort((a, b) => a - b).join(', '), '');
    else add('端口基线', 'low', 'check', '未能读取监听表（ss/netstat 不可用），已跳过', '在服务器上手动执行 ss -tln 核对');
  } catch (e) { add('端口基线', 'low', 'check', '检测异常：' + e.message, ''); }
  // 2) 响应头版本暴露（真检测：自请求）
  let homeHeaders = {};
  try {
    const r = await fetch(base + '/', { redirect: 'manual' });
    r.headers.forEach((v, k) => { homeHeaders[k] = v; });
    if (homeHeaders['x-powered-by']) add('X-Powered-By 暴露技术栈', 'medium', 'check', '响应头含 ' + homeHeaders['x-powered-by'], '已在 server.js 隐藏（app.disable x-powered-by），若仍出现请检查反代是否注入');
    if (homeHeaders['server']) add('Server 头暴露版本', 'low', 'check', '响应头含 Server: ' + homeHeaders['server'], '在反向代理层删除或改写 Server 头');
    ['x-content-type-options', 'x-frame-options', 'content-security-policy'].forEach(h => {
      if (!homeHeaders[h]) add(`安全响应头缺失：${h}`, 'medium', 'check', '本站首页响应未携带该头', '在 server.js 安全头中间件补齐');
    });
  } catch (e) { add('响应头检查', 'low', 'check', '自请求失败：' + e.message, ''); }
  // 3) SCA 组件漏洞（真检测：依赖清单 × 离线规则库）
  try {
    const deps = installedDeps();
    const rules = db.prepare('SELECT * FROM sec_sca_rules').all();
    let hit = 0;
    rules.forEach(r => {
      const v = deps[r.name];
      if (v && cmpVer(v, r.bad_below) < 0) { hit++; add(`组件 ${r.name}@${v} 命中高危规则`, r.severity, 'check', `${r.note || ''}（规则：低于 ${r.bad_below}）`, r.fix); }
    });
    add('组件依赖基线', 'info', 'check', `已比对 ${Object.keys(deps).length} 个依赖 × ${rules.length} 条离线规则，命中 ${hit} 项`, '');
  } catch (e) { add('SCA 扫描', 'low', 'check', '异常：' + e.message, ''); }
  // 4) Web 自查：敏感路径可达性 + 目录列表（真检测：自请求本站）
  for (const p of ['/.env', '/.git/config', '/data/chat.db', '/package.json', '/src/server.js']) {
    try {
      const r = await fetch(base + p, { redirect: 'manual' });
      if (r.status === 200) add(`敏感路径可直达：${p}`, 'high', 'check', '本站返回 200，文件可能泄露', '检查敏感路径拦截中间件与静态目录配置');
    } catch {}
  }
  add('敏感路径自测', 'info', 'check', '已对 /.env、/.git/config、/data/chat.db、/package.json、/src/server.js 发起自请求，未返回 200 的即为拦截生效', '');
  try {
    const r = await fetch(base + '/uploads/', { redirect: 'manual' });
    const body = await r.text();
    if (/index of/i.test(body)) add('uploads 目录列表开启', 'high', 'check', '/uploads/ 返回了目录索引', '关闭目录列表（express.static 默认不列目录，若经反代请检查其 autoindex）');
  } catch {}
  // 5) 暴力破解看板（真数据：login_logs）
  try {
    const day = db.prepare("SELECT COUNT(*) c FROM risk_events WHERE kind='login_fail' AND created_at>=?").get(Date.now() - 86400000).c;
    const top = db.prepare("SELECT detail AS ip, COUNT(*) c FROM risk_events WHERE kind='login_fail' AND created_at>=? GROUP BY detail ORDER BY c DESC LIMIT 5").all(Date.now() - 86400000);
    add('近 24 小时登录失败', day > 200 ? 'medium' : 'info', 'check', `失败 ${day} 次；Top IP：${top.map(t => `${t.ip}×${t.c}`).join('、') || '无'}。现行策略：同账号 10 分钟失败 5 次锁定 10 分钟，登录接口另有分级限流与验证码网关`, day > 200 ? '在安全管控中心把高频失败 IP 加入黑名单' : '');
  } catch { add('暴力破解看板', 'info', 'check', 'risk_events 暂无数据', ''); }
  // 6) 业务逻辑自检（真检测：隔离测试账号，走真实 HTTP 接口验越权/管理员拦截）
  try {
    const suf = cryptoRnd();
    const hash = bcrypt.hashSync('ScTest1234', 8);
    const ia = db.prepare("INSERT INTO users(account, username, password_hash, created_at) VALUES (?, ?, ?, ?)").run('sc_a_' + suf, '自查A', hash, Date.now());
    const ib = db.prepare("INSERT INTO users(account, username, password_hash, created_at) VALUES (?, ?, ?, ?)").run('sc_b_' + suf, '自查B', hash, Date.now());
    const aId = Number(ia.lastInsertRowid), bId = Number(ib.lastInsertRowid);
    const io = db.prepare("INSERT INTO pay_order(order_no, pay_uid, receive_uid, amount_cents, status, created_at, expire_at) VALUES (?,?,?,100,'success',?,?)")
      .run('SC' + suf, bId, bId, Date.now(), Date.now() + 900000);
    const orderId = Number(io.lastInsertRowid);
    const tokA = jwt.sign({ uid: aId, tv: 0 }, JWT_SECRET, { expiresIn: '5m' });
    try {
      const r1 = await fetch(`${base}/api/pay/order-detail?id=${orderId}`, { headers: { Authorization: 'Bearer ' + tokA } });
      const j1 = await r1.json().catch(() => ({}));
      if (r1.status === 403 && j1.msg === '无权访问该资源') add('越权自检：A 查 B 的支付订单', 'info', 'check', '返回 403「无权访问该资源」，归属校验生效', '');
      else add('越权自检：A 查 B 的支付订单', 'high', 'check', `异常返回 ${r1.status} ${JSON.stringify(j1).slice(0, 100)}`, '立即检查 /api/pay/order-detail 归属校验');
      const r2 = await fetch(`${base}/admin/api/sec24/idor/status`, { headers: { Authorization: 'Bearer ' + tokA } });
      if (r2.status === 401 || r2.status === 403) add('越权自检：普通账号调管理员接口', 'info', 'check', `返回 ${r2.status}，垂直权限拦截生效`, '');
      else add('越权自检：普通账号调管理员接口', 'high', 'check', `异常返回 ${r2.status}`, '立即检查 adminAuth');
    } finally {
      db.prepare('DELETE FROM pay_order WHERE id=?').run(orderId);
      db.prepare('DELETE FROM users WHERE id IN (?,?)').run(aId, bId);
      db.prepare('DELETE FROM sec_idor_hits WHERE uid=?').run(aId);
      db.prepare("DELETE FROM sec_idor_blocks WHERE who='u' || ?").run(aId);
    }
  } catch (e) { add('业务逻辑自检', 'low', 'check', '异常：' + e.message, ''); }
  // 7) 服务器基线（真检测）
  try {
    const admins = db.prepare("SELECT COUNT(*) c FROM users WHERE role IN ('owner','admin')").get().c;
    add('管理员账号基线', admins > 5 ? 'medium' : 'info', 'check', `当前 owner/admin 账号 ${admins} 个`, admins > 5 ? '清理闲置管理员账号' : '');
    const root = path.join(__dirname, '..', '..');
    const envPath = path.join(root, '.env');
    if (fs.existsSync(envPath)) {
      const mode = fs.statSync(envPath).mode & 0o777;
      add('.env 文件权限', (mode & 0o077) ? 'medium' : 'info', 'check', `.env 权限为 ${mode.toString(8)}`, (mode & 0o077) ? '执行 chmod 600 .env' : '');
      add('JWT_SECRET 长度', (process.env.JWT_SECRET || '').length >= 32 ? 'info' : 'high', 'check', `当前长度 ${(process.env.JWT_SECRET || '').length}（不显示内容）`, '改成 32 位以上随机字符串（改后全员需重新登录）');
    }
    const openIns = db.prepare("SELECT COUNT(*) c FROM sec_inspection WHERE status='open'").get().c;
    add('敏感文件巡检', openIns ? 'medium' : 'info', 'check', `巡检未处理项 ${openIns} 个（与「敏感文件与目录防护」页共用结果）`, openIns ? '到巡检页逐项处理或标记忽略' : '');
  } catch (e) { add('服务器基线', 'low', 'check', '异常：' + e.message, ''); }
  // 建议清单（非检测项，如实标注）
  add('无线网络安全', 'low', 'advice', '建议条目（非本站检测）：服务器/办公 Wi-Fi 使用 WPA3、关闭 WPS、访客网络隔离', '');
  add('客户端逆向防护', 'low', 'advice', '建议条目：前端代码默认可被查看，切勿在前端存放密钥；关键校验全部放服务端（本站已按此执行）', '');
  add('提权与权限最小化', 'low', 'advice', '建议条目：应用进程使用普通用户运行、sudo 仅限运维账号、定期审计管理员列表', '');
  const score = Math.max(0, 100 - findings.reduce((s, f) => s + (f.severity === 'high' ? 15 : f.severity === 'medium' ? 6 : f.severity === 'low' ? 2 : 0), 0));
  const summary = `得分 ${score}；高危 ${findings.filter(f => f.severity === 'high').length}、中危 ${findings.filter(f => f.severity === 'medium').length}、低危 ${findings.filter(f => f.severity === 'low').length}、提示 ${findings.filter(f => f.severity === 'info').length}（其中建议条目 ${findings.filter(f => f.type === 'advice').length} 条，非检测结论）`;
  const info = db.prepare('INSERT INTO sec_selfcheck(admin_id, created_at, score, summary, report) VALUES (?,?,?,?,?)')
    .run(adminId, Date.now(), score, summary, JSON.stringify(findings));
  return { id: Number(info.lastInsertRowid), score, summary, findings };
}
function cryptoRnd() { return Math.random().toString(36).slice(2, 8) + Date.now().toString(36); }
let lastCheckAt = 0;
router.post('/selfcheck/run', async (req, res) => {
  if (Date.now() - lastCheckAt < 60000) return res.status(429).json({ msg: '自查频率限制：每分钟最多一次' });
  lastCheckAt = Date.now();
  try {
    const r = await runSelfCheck(req.admin.id);
    sec24.audit(req.admin.id, 'selfcheck_run', r.summary);
    res.json({ ok: true, ...r });
  } catch (e) { res.status(500).json({ msg: '自查执行失败：' + e.message }); }
});
router.get('/selfcheck/list', (req, res) => res.json(db.prepare('SELECT id, admin_id, created_at, score, summary FROM sec_selfcheck ORDER BY id DESC LIMIT 20').all()));
router.get('/selfcheck/latest', (req, res) => {
  const r = db.prepare('SELECT * FROM sec_selfcheck ORDER BY id DESC LIMIT 1').get();
  if (!r) return res.json({ ok: true, latest: null, actions: HANDLE_ACTIONS37 });
  let findings = []; try { findings = JSON.parse(r.report || '[]'); } catch {}
  res.json({ ok: true, latest: { id: r.id, admin_id: r.admin_id, created_at: r.created_at, score: r.score, summary: r.summary, auto: Number(r.admin_id) === 0, findings_count: findings.length, findings }, handled: handledMap37(r.created_at), actions: HANDLE_ACTIONS37 });
});

router.get('/selfcheck/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM sec_selfcheck WHERE id=?').get(req.params.id);
  if (!r) return res.status(404).json({ msg: '报告不存在' });
  try { r.findings = JSON.parse(r.report || '[]'); } catch { r.findings = []; }
  delete r.report;
  r.handled = handledMap37(r.created_at);
  res.json(r);
});
router.get('/selfcheck/:id/export', (req, res) => {
  const r = db.prepare('SELECT * FROM sec_selfcheck WHERE id=?').get(req.params.id);
  if (!r) return res.status(404).json({ msg: '报告不存在' });
  const findings = safeArr(r.report);
  const lines = [`小聊安全自查报告 #${r.id}`, `时间：${new Date(r.created_at).toLocaleString('zh-CN')}`, r.summary, ''];
  findings.forEach((f, i) => lines.push(`${i + 1}. [${f.severity}][${f.type === 'advice' ? '建议条目' : '真实检测'}] ${f.item}\n   ${f.detail}${f.fix ? '\n   修复建议：' + f.fix : ''}`));
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="selfcheck-${r.id}.txt"`);
  res.send(lines.join('\n'));
  sec24.audit(req.admin.id, 'selfcheck_export', '#' + r.id);
});
/* ================= (37·F) 定时自查 + 一键处理 + AI 风险总结 =================
   定时自查：服务启动 90 秒后首查，之后每日一查（本地日期内无记录才跑），结果落 sec_selfcheck（admin_id=0 表示系统自动）。
   一键处理：只挂有真实处理动作的项；执行结果记 sec_handle37，读取最新报告时按「处理时间 > 报告时间」回写已处理状态。
   病毒口径：本站只有特征引擎查杀，未安装 ClamAV，页面与文案一律如实标注，绝不声称「实时杀毒」。 */
db.exec(`CREATE TABLE IF NOT EXISTS sec_handle37 (
  id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT, detail TEXT DEFAULT '', admin_id INTEGER DEFAULT 0, created_at INTEGER DEFAULT 0
)`);
const HANDLE_ACTIONS37 = {
  quarantine_expired: '清理隔离区过期文件（>30 天）',
  scan_tokens_close: '关闭过期扫码/登录令牌',
  alert_sessions_logout: '强制下线异常会话（近 24h 有未处理登录告警的账号）',
};
function handledMap37(sinceTs) {
  const m = {};
  try { db.prepare('SELECT action, MAX(created_at) t FROM sec_handle37 WHERE created_at>? GROUP BY action').all(sinceTs || 0).forEach(r => { m[r.action] = r.t; }); } catch {}
  return m;
}
router.post('/selfcheck/handle', (req, res) => {
  const action = String((req.body || {}).action || '');
  if (!HANDLE_ACTIONS37[action]) return res.status(400).json({ msg: '该项没有自动处理手段，请按报告中的修复建议人工处理' });
  const t = Date.now();
  let affected = 0; let detail = '';
  try {
    if (action === 'quarantine_expired') {
      const rows = db.prepare("SELECT * FROM sec_quarantine WHERE status='quarantined' AND created_at<?").all(t - 30 * 86400000);
      for (const q of rows) {
        try { if (q.stored_path) { const p = require('path').isAbsolute(q.stored_path) ? q.stored_path : require('path').join(__dirname, '..', '..', q.stored_path); if (require('fs').existsSync(p)) require('fs').unlinkSync(p); } } catch {}
        db.prepare("UPDATE sec_quarantine SET status='cleaned37', handled_by=?, handled_at=? WHERE id=?").run(req.admin.id, t, q.id);
        affected++;
      }
      detail = `清理过期隔离文件 ${affected} 个`;
    } else if (action === 'scan_tokens_close') {
      const a = db.prepare("DELETE FROM scan_login_sessions WHERE status='pending' AND created_at<?").run(t - 10 * 60000).changes;
      let b = 0, c = 0;
      try { b = db.prepare('DELETE FROM face_tickets WHERE used=0 AND expires_at<?').run(t).changes; } catch {}
      try { c = db.prepare('DELETE FROM face_challenges WHERE used=0 AND expires_at<?').run(t).changes; } catch {}
      affected = a + b + c;
      detail = `关闭过期扫码会话 ${a} 个、过期人脸票据 ${b} 个、过期人脸挑战 ${c} 个`;
    } else if (action === 'alert_sessions_logout') {
      const uids = db.prepare("SELECT DISTINCT user_id FROM sec_alerts WHERE handled=0 AND user_id>0 AND created_at>?").all(t - 24 * 3600000).map(r => r.user_id);
      for (const uid of uids) { db.prepare('UPDATE users SET token_version=COALESCE(token_version,0)+1 WHERE id=?').run(uid); try { require('../utils/tokens').revokeAllRefresh(uid); } catch {} affected++; }
      db.prepare("UPDATE sec_alerts SET handled=1 WHERE handled=0 AND user_id>0 AND created_at>?").run(t - 24 * 3600000);
      detail = `已强制下线 ${affected} 个异常账号并标记告警已处理`;
    }
  } catch (e) { return res.status(500).json({ msg: '处理失败：' + e.message }); }
  db.prepare('INSERT INTO sec_handle37 (action, detail, admin_id, created_at) VALUES (?,?,?,?)').run(action, detail, req.admin.id, t);
  sec24.audit(req.admin.id, 'selfcheck_handle37', detail);
  res.json({ ok: true, action, affected, detail });
});
router.post('/selfcheck/:id/ai-summary', async (req, res) => {
  const r = db.prepare('SELECT * FROM sec_selfcheck WHERE id=?').get(req.params.id);
  if (!r) return res.status(404).json({ msg: '报告不存在' });
  let core = null; try { core = require('../utils/ai-core'); } catch {}
  if (!core || !core.configured()) return res.json({ ok: true, ai_summary: '', note: 'AI 未配置：以下为结构化自查结果，无 AI 风险总结。' });
  let findings = []; try { findings = JSON.parse(r.report || '[]'); } catch {}
  try {
    /* 输入仅限自查结构化结果（条目/等级/说明），不含任何用户隐私数据 */
    const out = await core.callUpstream({ role: 'admin', messages: [
      { role: 'system', content: '你是网站安全助理。根据给定的安全自查结构化结果写一段 2-3 句风险总结：先说整体风险等级，再点名最该先处理的项。不要编造结果里没有的内容。' },
      { role: 'user', content: '自查得分：' + r.score + '；摘要：' + r.summary + '；条目：' + JSON.stringify(findings.map(f => ({ item: f.item, severity: f.severity, detail: f.detail }))) },
    ] });
    res.json({ ok: true, ai_summary: String(out.text || '').slice(0, 500), model: out.model });
  } catch (e) { res.json({ ok: true, ai_summary: '', note: 'AI 总结生成失败：' + String(e.message || e).slice(0, 100) }); }
});
let selfCheckTimer37 = null;
function scheduleDailySelfCheck37() {
  if (selfCheckTimer37) return;
  const runIfNeeded = async () => {
    try {
      const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
      const last = db.prepare('SELECT created_at FROM sec_selfcheck ORDER BY id DESC LIMIT 1').get();
      if (last && last.created_at >= dayStart.getTime()) return;
      await runSelfCheck(0);
    } catch {}
  };
  selfCheckTimer37 = setTimeout(() => { runIfNeeded(); setInterval(runIfNeeded, 6 * 3600000).unref(); }, 90000);
  if (selfCheckTimer37.unref) selfCheckTimer37.unref();
}
scheduleDailySelfCheck37();

router.get('/sca/rules', (req, res) => res.json(db.prepare('SELECT * FROM sec_sca_rules ORDER BY id').all()));
router.post('/sca/rules', (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.bad_below) return res.status(400).json({ msg: '组件名与高危版本下限必填' });
  const info = db.prepare('INSERT INTO sec_sca_rules(name, bad_below, severity, fix, note, created_at) VALUES (?,?,?,?,?,?)')
    .run(String(b.name).slice(0, 60), String(b.bad_below).slice(0, 20), ['high', 'medium', 'low'].includes(b.severity) ? b.severity : 'medium', String(b.fix || '').slice(0, 200), String(b.note || '').slice(0, 200), Date.now());
  sec24.audit(req.admin.id, 'sca_rule_add', String(b.name));
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.delete('/sca/rules/:id', (req, res) => {
  db.prepare('DELETE FROM sec_sca_rules WHERE id=?').run(req.params.id);
  sec24.audit(req.admin.id, 'sca_rule_del', '#' + req.params.id);
  res.json({ ok: true });
});

module.exports = router;
module.exports.runInspection = runInspection;
module.exports.runSelfCheck = runSelfCheck;
