/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (23) 模块12 安全管家 · 文件特征扫描引擎（务实版）
// 引擎口径如实：默认使用「特征引擎」（文件头魔数 + 恶意内容模式 + 自定义特征库）；
// 若服务器装有 ClamAV（clamscan 在 PATH 中），状态接口会如实标注可用并在手动扫描时调用，
// 没装就只用特征引擎，绝不假装在跑 ClamAV。
// 自定义特征存 sec_signatures，管理员后台可增删——这就是本站的「自定义病毒库」。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const db = require('../db');

db.exec(`CREATE TABLE IF NOT EXISTS sec_signatures (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, kind TEXT, value TEXT, note TEXT DEFAULT '',
  builtin INTEGER DEFAULT 0, created_by INTEGER DEFAULT 0, created_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS sec_quarantine (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0, file_name TEXT DEFAULT '',
  stored_path TEXT DEFAULT '', sha256 TEXT DEFAULT '', hit TEXT DEFAULT '', status TEXT DEFAULT 'quarantined',
  release_reason TEXT DEFAULT '', created_at INTEGER DEFAULT 0, handled_by INTEGER DEFAULT 0, handled_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS sec_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT DEFAULT '', detail TEXT DEFAULT '',
  user_id INTEGER DEFAULT 0, ip TEXT DEFAULT '', handled INTEGER DEFAULT 0, created_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS sec_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER DEFAULT 0, action TEXT DEFAULT '', detail TEXT DEFAULT '', created_at INTEGER DEFAULT 0
)`);

// 内置特征（首次启动种入，builtin=1 不可删、可停用——停用走删除接口拦截，简化为不可删）
const BUILTINS = [
  { name: 'Windows 可执行文件（MZ 头）', kind: 'magic', value: '4d5a', note: 'PE/EXE/DLL 文件头' },
  { name: 'Linux 可执行文件（ELF 头）', kind: 'magic', value: '7f454c46', note: 'ELF 文件头' },
  { name: 'WebShell 特征：eval+请求参数', kind: 'pattern', value: 'eval\\s*\\(\\s*\\$_(POST|GET|REQUEST|COOKIE)', note: 'PHP WebShell 常见形态' },
  { name: 'WebShell 特征：base64_decode+请求参数', kind: 'pattern', value: 'base64_decode\\s*\\(\\s*\\$_(POST|GET|REQUEST)', note: 'PHP WebShell 常见形态' },
  { name: 'WebShell 特征：assert+请求参数', kind: 'pattern', value: 'assert\\s*\\(\\s*\\$_(POST|GET|REQUEST)', note: 'PHP WebShell 常见形态' },
  { name: '脚本注入：图片/文本中夹带 <script', kind: 'pattern', value: '<script[\\s>]', note: '伪装文件里藏脚本标签' },
  { name: '脚本注入：PHP 短标签代码块', kind: 'pattern', value: '<\\?php', note: '非 PHP 文件中出现 PHP 代码' },
];
try {
  const n = db.prepare('SELECT COUNT(*) c FROM sec_signatures WHERE builtin=1').get().c;
  if (!n) {
    const ins = db.prepare('INSERT INTO sec_signatures(name, kind, value, note, builtin, created_by, created_at) VALUES (?,?,?,?,1,0,?)');
    BUILTINS.forEach(b => ins.run(b.name, b.kind, b.value, b.note, Date.now()));
  }
} catch {}

const settings = require('./site-settings'); // (性能优化5) 5s TTL 缓存 + 写失效
function policy(key, dflt) {
  try {
    const v = settings.get('sec_' + key);
    return v === null ? dflt : v;
  } catch { return dflt; }
}
function setPolicy(key, val) {
  settings.set('sec_' + key, String(val));
}

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

// 特征判定（head=文件头样本，hash=全文件 sha256）：scanBuffer/scanFile 共用
function evaluateSigs(head, hash) {
  const sigs = db.prepare('SELECT * FROM sec_signatures').all();
  const headHex = head.slice(0, 8).toString('hex');
  const text = head.slice(0, 512 * 1024).toString('latin1'); // 只扫前 512KB 文本特征，2G 小机性能红线
  const hashOn = policy('hash_blacklist', '1') === '1'; // 策略 hash_blacklist 关 → 跳过 hash 类特征
  for (const s of sigs) {
    try {
      if (s.kind === 'hash' && !hashOn) continue;
      if (s.kind === 'hash' && s.value.toLowerCase() === hash) return { hit: s.name, sha256: hash };
      if (s.kind === 'magic' && headHex.startsWith(s.value.toLowerCase())) {
        return { hit: s.name, sha256: hash };
      }
      if (s.kind === 'pattern') {
        const re = new RegExp(s.value, 'i');
        if (re.test(text)) return { hit: s.name, sha256: hash };
      }
    } catch {}
  }
  return { hit: null, sha256: hash };
}
// 扫描一个 Buffer：返回 {hit: 命中特征名|null, sha256}
function scanBuffer(buf, filename = '') {
  return evaluateSigs(buf, sha256(buf));
}
/* (性能优化·流式哈希) 扫文件：流式算全文件 sha256（hash 黑名单口径完整），
 * 只留头 512KB 做 magic/pattern 判定；旧版整文件 readFileSync 进内存
 * （分片组装后视频可达 100MB，同步整读冻结事件循环+内存尖峰）。 */
async function scanFile(filePath, filename = '') {
  const hash = crypto.createHash('sha256');
  const headChunks = [];
  let headLen = 0;
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
    if (headLen < 512 * 1024) {
      const take = chunk.subarray(0, 512 * 1024 - headLen);
      headChunks.push(take); headLen += take.length;
    }
  }
  return evaluateSigs(Buffer.concat(headChunks), hash.digest('hex'));
}
async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

// ClamAV 可用性（探测一次并缓存 10 分钟）
let _clam = null, _clamAt = 0;
function clamAvailable(cb) {
  if (_clam !== null && Date.now() - _clamAt < 600000) return cb(_clam);
  execFile('clamscan', ['--version'], { timeout: 4000 }, (err, stdout) => {
    _clam = !err && /ClamAV/i.test(String(stdout || ''));
    _clamAt = Date.now();
    cb(_clam);
  });
}
function clamScanFile(filePath, cb) {
  execFile('clamscan', ['--no-summary', filePath], { timeout: 30000 }, (err, stdout) => {
    if (err && err.code !== 1) return cb(null); // 工具异常不下结论
    const infected = /FOUND/i.test(String(stdout || ''));
    cb(infected ? String(stdout).split(':').pop().trim() : null);
  });
}

const QUAR_DIR = path.join(__dirname, '../../data/quarantine');
// 命中后隔离：把文件挪进非 Web 目录（/data 不对外服务），登记隔离区
async function quarantineFile(filePath, { userId = 0, fileName = '', hit = '' } = {}) {
  try {
    fs.mkdirSync(QUAR_DIR, { recursive: true });
    const hash = await sha256File(filePath); // 流式哈希，不整文件读内存
    const dest = path.join(QUAR_DIR, hash + '.bin');
    if (!fs.existsSync(dest)) await fs.promises.copyFile(filePath, dest);
    fs.unlinkSync(filePath);
    const info = db.prepare('INSERT INTO sec_quarantine(user_id, file_name, stored_path, sha256, hit, created_at) VALUES (?,?,?,?,?,?)')
      .run(userId, fileName, dest, hash, hit, Date.now());
    if (policy('alert_on_hit', '1') === '1') db.prepare('INSERT INTO sec_alerts(type, detail, user_id, created_at) VALUES (?,?,?,?)')
      .run('file_quarantine', `文件「${fileName}」命中特征：${hit}，已隔离`, userId, Date.now());
    return Number(info.lastInsertRowid);
  } catch { return 0; }
}

function audit(adminId, action, detail) {
  try { db.prepare('INSERT INTO sec_audit(admin_id, action, detail, created_at) VALUES (?,?,?,?)').run(adminId, action, String(detail || '').slice(0, 500), Date.now()); } catch {}
}

function signatureVersion() {
  const r = db.prepare('SELECT COUNT(*) c, MAX(created_at) m FROM sec_signatures').get();
  return { count: r.c, updated_at: r.m || 0, version: 'SIG-' + (r.m ? new Date(r.m).toISOString().slice(0, 10).replace(/-/g, '') : '0') + '.' + r.c };
}

module.exports = { scanBuffer, scanFile, sha256, sha256File, quarantineFile, clamAvailable, clamScanFile, policy, setPolicy, audit, signatureVersion, QUAR_DIR };
