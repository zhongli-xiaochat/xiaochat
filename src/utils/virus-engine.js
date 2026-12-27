/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.15.0) 病毒查杀引擎（特征引擎，务实口径）
 * 能力：哈希黑名单（含 EICAR）+ 字符串特征 + 文件名模式 + 魔数识别 +
 *       扩展名伪装/双扩展名 + 脚本恶意片段（php/jsp/asp/sh/bat/ps1/vbs/js）+
 *       可执行识别（PE/ELF/Mach-O/DEX）+ 压缩包中央目录条目名风险（只读条目名，
 *       不解压、不执行）+ Office 宏文档特征（vbaProject 条目/宏扩展名/宏代码片段）。
 * 特征库：内置 src/data/virus-signatures.json，后台可导入 JSON 特征包合并、导出、
 *       配置更新源 URL 一键更新（失败如实返回继续用本地库，绝不假装成功）、
 *       定时检查配置+状态字段（auto_update/interval/last_check/next_check）。
 * 隔离区：data/quarantine/virus/（不在 uploads/ 下，公网不可访问）。
 * 表：virus_files / virus_scans / virus_signatures_meta（自建，沿 db.js 模式）。
 * 审计：v113_audit（与 v113/v114 同口径）+ 管理员另写 admin-log 哈希链。
 * 如实声明：这是特征引擎，不是 ClamAV 级全量病毒库；未知变种靠伪装/脚本/宏等
 * 行为特征兜底，结论分 safe / suspicious / malicious 三档，分数 0-100。 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../db');

const ROOT = path.join(__dirname, '../..');
const UPLOAD_ROOT = path.join(ROOT, 'uploads');
const DATA_DIR = path.join(ROOT, 'data');
const QUARANTINE_DIR = path.join(DATA_DIR, 'quarantine', 'virus');
const BUILTIN_PATH = path.join(__dirname, '../data/virus-signatures.json');
const SYNC_SCAN_LIMIT = 8 * 1024 * 1024;      // 上传同步快扫上限，超过走异步队列
const FULL_READ_LIMIT = 8 * 1024 * 1024;      // (性能优化·流式哈希) scanFile 全量读上限收至 8MB（与同步快扫一致），超过读头尾+流式哈希，不再整读 64MB
const TEXT_SCAN_LIMIT = 1024 * 1024;          // 内容特征扫描窗口（头 1MB + 尾 64KB 防尾部夹带）

/* ---------------- 建表 ---------------- */
function init() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS virus_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER DEFAULT 0,
    file_name TEXT DEFAULT '',
    stored_path TEXT DEFAULT '',
    original_path TEXT DEFAULT '',
    quarantine_path TEXT DEFAULT '',
    url TEXT DEFAULT '',
    size INTEGER DEFAULT 0,
    sha256 TEXT DEFAULT '',
    mime_guess TEXT DEFAULT '',
    verdict TEXT DEFAULT 'pending',
    score INTEGER DEFAULT 0,
    hits TEXT DEFAULT '[]',
    status TEXT DEFAULT 'active',
    source TEXT DEFAULT 'upload',
    handle_note TEXT DEFAULT '',
    handled_by INTEGER DEFAULT 0,
    handled_at INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_virus_files_user ON virus_files(user_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_virus_files_verdict ON virus_files(verdict, status, id DESC);
  CREATE INDEX IF NOT EXISTS idx_virus_files_sha ON virus_files(sha256);
  CREATE TABLE IF NOT EXISTS virus_scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_type TEXT DEFAULT 'user',
    actor_id INTEGER DEFAULT 0,
    scope TEXT DEFAULT '',
    total INTEGER DEFAULT 0,
    safe INTEGER DEFAULT 0,
    suspicious INTEGER DEFAULT 0,
    malicious INTEGER DEFAULT 0,
    quarantined INTEGER DEFAULT 0,
    duration_ms INTEGER DEFAULT 0,
    signature_version TEXT DEFAULT '',
    detail TEXT DEFAULT '{}',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_virus_scans_t ON virus_scans(created_at DESC);
  CREATE TABLE IF NOT EXISTS virus_signatures_meta (
    key TEXT PRIMARY KEY,
    value TEXT DEFAULT '',
    updated_at INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS v113_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_type TEXT DEFAULT 'admin', actor_id INTEGER DEFAULT 0,
    action TEXT DEFAULT '', target_type TEXT DEFAULT '', target_id TEXT DEFAULT '',
    detail TEXT DEFAULT '{}', ip TEXT DEFAULT '', created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_v113_audit_t ON v113_audit(created_at);
  `);
  try { fs.mkdirSync(QUARANTINE_DIR, { recursive: true }); } catch {}
}
init();

/* ---------------- 审计 ---------------- */
function audit(actorType, actorId, action, targetType, targetId, detail, ip) {
  try {
    db.prepare('INSERT INTO v113_audit(actor_type, actor_id, action, target_type, target_id, detail, ip, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(actorType || 'system', actorId || 0, String(action || '').slice(0, 60),
        String(targetType || '').slice(0, 40), String(targetId == null ? '' : targetId).slice(0, 80),
        JSON.stringify(detail || {}).slice(0, 2000), String(ip || ''), Date.now());
  } catch {}
  if (actorType === 'admin' && actorId) {
    try { require('./admin-log').writeLog(actorId, 'virus_' + action, targetType || '', Number(targetId) || 0, detail || {}, ip || ''); } catch {}
  }
}

/* ---------------- 特征库加载/合并 ---------------- */
function metaGet(key, dflt) {
  try {
    const r = db.prepare('SELECT value FROM virus_signatures_meta WHERE key=?').get(key);
    return r ? r.value : dflt;
  } catch { return dflt; }
}
function metaSet(key, value) {
  db.prepare(`INSERT INTO virus_signatures_meta(key, value, updated_at) VALUES (?,?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`)
    .run(key, String(value == null ? '' : value), Date.now());
}

let _builtin = null;
function builtinPack() {
  if (_builtin) return _builtin;
  try { _builtin = JSON.parse(fs.readFileSync(BUILTIN_PATH, 'utf8')); }
  catch { _builtin = { version: '0', updated_at: '', hash_blacklist: [], string_signatures: [], filename_patterns: [], content_patterns: [], magic_signatures: [], archive_risky_entry_patterns: [], dangerous_extensions: [], script_extensions: [], macro_extensions: [], benign_extensions: [] }; }
  return _builtin;
}

const PACK_LISTS = ['hash_blacklist', 'string_signatures', 'filename_patterns', 'content_patterns', 'magic_signatures', 'archive_risky_entry_patterns'];
const PACK_EXT_LISTS = ['dangerous_extensions', 'script_extensions', 'macro_extensions', 'benign_extensions'];

/* 校验并清洗外来特征包：条数/长度封顶、正则必须可编译，坏条目丢弃并计数（不整包拒绝） */
function sanitizePack(pack) {
  if (!pack || typeof pack !== 'object' || Array.isArray(pack)) throw new Error('特征包必须是 JSON 对象');
  const out = {
    name: String(pack.name || '导入特征包').slice(0, 80),
    version: String(pack.version || '').slice(0, 40),
    updated_at: String(pack.updated_at || '').slice(0, 40),
    source: String(pack.source || 'imported').slice(0, 80),
  };
  let dropped = 0;
  const cleanPatternList = (list, max) => {
    const res = [];
    for (const it of (Array.isArray(list) ? list : []).slice(0, max)) {
      if (!it || typeof it.pattern !== 'string' || !it.pattern || it.pattern.length > 500) { dropped++; continue; }
      try { new RegExp(it.pattern, 'i'); } catch { dropped++; continue; }
      res.push({
        id: String(it.id || ('imp-' + crypto.createHash('sha1').update(it.pattern).digest('hex').slice(0, 10))).slice(0, 60),
        name: String(it.name || it.id || '导入特征').slice(0, 120),
        category: String(it.category || '').slice(0, 30),
        pattern: it.pattern,
        score: Math.max(1, Math.min(100, Math.floor(Number(it.score) || 50))),
      });
    }
    return res;
  };
  out.hash_blacklist = [];
  for (const it of (Array.isArray(pack.hash_blacklist) ? pack.hash_blacklist : []).slice(0, 50000)) {
    if (!it || typeof it !== 'object') { dropped++; continue; }
    const sha = String(it.sha256 || '').toLowerCase();
    const md5 = String(it.md5 || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha) && !/^[0-9a-f]{32}$/.test(md5)) { dropped++; continue; }
    out.hash_blacklist.push({ ...( /^[0-9a-f]{64}$/.test(sha) ? { sha256: sha } : {}),
      ...( /^[0-9a-f]{32}$/.test(md5) ? { md5 } : {}),
      name: String(it.name || '哈希黑名单命中').slice(0, 120), severity: 'malicious' });
  }
  out.string_signatures = [];
  for (const it of (Array.isArray(pack.string_signatures) ? pack.string_signatures : []).slice(0, 2000)) {
    if (!it || typeof it.value !== 'string' || it.value.length < 6 || it.value.length > 300) { dropped++; continue; }
    out.string_signatures.push({ id: String(it.id || 'imp-str').slice(0, 60),
      name: String(it.name || '字符串特征命中').slice(0, 120), value: it.value,
      score: Math.max(1, Math.min(100, Math.floor(Number(it.score) || 80))) });
  }
  out.filename_patterns = cleanPatternList(pack.filename_patterns, 2000);
  out.content_patterns = cleanPatternList(pack.content_patterns, 5000);
  out.archive_risky_entry_patterns = cleanPatternList(pack.archive_risky_entry_patterns, 2000);
  out.magic_signatures = [];
  for (const it of (Array.isArray(pack.magic_signatures) ? pack.magic_signatures : []).slice(0, 500)) {
    if (!it || !/^[0-9a-f]{4,32}$/i.test(String(it.hex_prefix || ''))) { dropped++; continue; }
    out.magic_signatures.push({ id: String(it.id || 'imp-magic').slice(0, 60),
      name: String(it.name || '魔数特征').slice(0, 120),
      hex_prefix: String(it.hex_prefix).toLowerCase(),
      kind: String(it.kind || 'unknown').slice(0, 30),
      score: Math.max(1, Math.min(100, Math.floor(Number(it.score) || 60))) });
  }
  for (const k of PACK_EXT_LISTS) {
    out[k] = (Array.isArray(pack[k]) ? pack[k] : []).slice(0, 500)
      .map(e => String(e || '').toLowerCase()).filter(e => /^\.[a-z0-9]{1,12}$/.test(e));
  }
  const total = PACK_LISTS.reduce((s, k) => s + out[k].length, 0);
  if (!total) throw new Error('特征包里没有可用的特征条目');
  return { pack: out, dropped };
}

function mergePacks(base, extra) {
  const merged = { name: base.name, version: base.version, updated_at: base.updated_at, source: base.source };
  for (const k of PACK_LISTS) {
    const seen = new Set(); const list = [];
    for (const it of [...(base[k] || []), ...(extra && extra[k] || [])]) {
      const key = k === 'hash_blacklist' ? (it.sha256 || it.md5 || '') : (it.id || it.pattern || it.value || '');
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      list.push(it);
    }
    merged[k] = list;
  }
  for (const k of PACK_EXT_LISTS) merged[k] = [...new Set([...(base[k] || []), ...(extra && extra[k] || [])])];
  if (extra) {
    merged.version = base.version + '+' + (extra.version || 'imported');
    merged.updated_at = extra.updated_at || merged.updated_at;
    merged.source = base.source + '+' + (extra.source || 'imported');
    merged.imported = { name: extra.name, version: extra.version, updated_at: extra.updated_at, source: extra.source };
  }
  return merged;
}

let _packCache = null, _packCacheAt = 0;
function currentPack(force) {
  if (!force && _packCache && Date.now() - _packCacheAt < 30000) return _packCache;
  let imported = null;
  try { const raw = metaGet('imported_pack', ''); if (raw) imported = JSON.parse(raw); } catch {}
  _packCache = mergePacks(builtinPack(), imported);
  _packCacheAt = Date.now();
  return _packCache;
}
function packCounts(pack) {
  const c = {};
  for (const k of PACK_LISTS) c[k] = (pack[k] || []).length;
  c.total = PACK_LISTS.reduce((s, k) => s + c[k], 0);
  return c;
}
function signatureStatus() {
  const pack = currentPack();
  const cfg = updateConfig();
  return {
    version: pack.version,
    updated_at: pack.updated_at,
    source: pack.source,
    imported: pack.imported || null,
    counts: packCounts(pack),
    update_url: cfg.update_url,
    auto_update_enabled: cfg.auto_update_enabled,
    interval_hours: cfg.interval_hours,
    last_check_at: cfg.last_check_at,
    next_check_at: cfg.next_check_at,
    last_update_status: cfg.last_update_status,
    last_update_error: cfg.last_update_error,
  };
}
function updateConfig() {
  let saved = {};
  try { saved = JSON.parse(metaGet('update_config', '{}') || '{}'); } catch {}
  const interval = Math.max(1, Math.min(24 * 30, Math.floor(Number(saved.interval_hours) || 24)));
  const lastCheck = Number(saved.last_check_at) || 0;
  return {
    update_url: String(saved.update_url || '').slice(0, 500),
    auto_update_enabled: saved.auto_update_enabled ? 1 : 0,
    interval_hours: interval,
    last_check_at: lastCheck,
    next_check_at: saved.auto_update_enabled && lastCheck ? lastCheck + interval * 3600000 : 0,
    last_update_status: String(saved.last_update_status || ''),
    last_update_error: String(saved.last_update_error || '').slice(0, 300),
  };
}
function saveUpdateConfig(patch) {
  const cur = updateConfig();
  const next = { ...cur, ...patch };
  metaSet('update_config', JSON.stringify(next));
  return updateConfig();
}
/* 导入特征包（合并到内置库之上，存 meta，立即生效） */
function importPack(rawPack, actor) {
  const { pack, dropped } = sanitizePack(rawPack);
  if (!pack.version) pack.version = 'imp-' + new Date().toISOString().slice(0, 10).replace(/-/g, '');
  if (!pack.updated_at) pack.updated_at = new Date().toISOString();
  metaSet('imported_pack', JSON.stringify(pack));
  _packCache = null;
  const status = signatureStatus();
  audit(actor && actor.type, actor && actor.id, 'signatures_import', 'virus_signatures', status.version,
    { imported_version: pack.version, dropped, counts: status.counts }, actor && actor.ip);
  return { imported: { name: pack.name, version: pack.version, updated_at: pack.updated_at }, dropped, status };
}
/* 一键更新：真去更新源拉特征包；失败如实返回 updated:false + 原因，继续用本地库 */
async function updateFromUrl(url, actor) {
  const cfg = updateConfig();
  const target = String(url || cfg.update_url || '').trim();
  const checkedAt = Date.now();
  const fail = (reason) => {
    saveUpdateConfig({ last_check_at: checkedAt, last_update_status: 'failed', last_update_error: reason });
    audit(actor && actor.type, actor && actor.id, 'signatures_update_failed', 'virus_signatures', '', { url: target, reason }, actor && actor.ip);
    return { ok: false, updated: false, reason, using: 'local', status: signatureStatus() };
  };
  if (!target) return fail('未配置更新源 URL，请先在后台填写特征库更新地址');
  let u;
  try { u = new URL(target); } catch { return fail('更新源 URL 不合法'); }
  if (!['http:', 'https:'].includes(u.protocol)) return fail('更新源只支持 http/https');
  // (v1.15.1) SSRF 防护：解析全部地址，私网/回环/链路本地一律拒绝；重定向逐跳复检；流式限长
  const isPrivateIp = (ip) => {
    if (/^127\./.test(ip) || ip === '::1' || /^10\./.test(ip) || /^192\.168\./.test(ip)
      || /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || /^169\.254\./.test(ip) || /^0\./.test(ip)
      || /^f[cd]/i.test(ip) || /^fe80:/i.test(ip)) return true;
    return false;
  };
  const checkHost = async (host) => {
    const h = String(host || '').toLowerCase();
    if (!h || h === 'localhost' || h.endsWith('.local') || h === 'metadata.google.internal') return false;
    if (/^[0-9.]+$/.test(h) || h.includes(':')) return !isPrivateIp(h.replace(/^\[|\]$/g, ''));
    try {
      const addrs = await require('dns').promises.lookup(h, { all: true });
      return addrs.length > 0 && addrs.every(a => !isPrivateIp(a.address));
    } catch { return false; }
  };
  let resp, curUrl = target;
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const cu = new URL(curUrl);
      if (!['http:', 'https:'].includes(cu.protocol)) return fail('更新源只支持 http/https');
      if (!(await checkHost(cu.hostname))) return fail('更新源地址不被允许（内网/回环地址已拦截）');
      resp = await fetch(curUrl, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'XiaoChat-VirusScan/1.15' } });
      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const loc = resp.headers.get('location');
        if (!loc || hop === 3) return fail('更新源重定向异常');
        curUrl = new URL(loc, curUrl).href; continue;
      }
      break;
    }
  } catch (e) { return fail('连接更新源失败：' + (e && e.message || e)); }
  if (!resp.ok) return fail('更新源返回 HTTP ' + resp.status);
  let text;
  try {
    const chunks = []; let total = 0;
    for await (const ch of resp.body) {
      total += ch.length;
      if (total > 4 * 1024 * 1024) return fail('更新包过大（上限 4MB）');
      chunks.push(ch);
    }
    text = Buffer.concat(chunks).toString('utf8');
  } catch (e) { return fail('读取更新包失败：' + (e && e.message || e)); }
  let pack;
  try { pack = JSON.parse(text); } catch { return fail('更新源返回的不是合法 JSON 特征包'); }
  try {
    const r = importPack(pack, actor);
    saveUpdateConfig({ update_url: target, last_check_at: checkedAt, last_update_status: 'ok', last_update_error: '' });
    return { ok: true, updated: true, ...r, status: signatureStatus() };
  } catch (e) { return fail('更新包校验失败：' + e.message); }
}
/* 定时检查：配置开启且到点才真拉取；状态字段落 meta 供后台展示 */
let _timerStarted = false;
function startAutoUpdateTimer() {
  if (_timerStarted) return;
  _timerStarted = true;
  const tick = async () => {
    try {
      const cfg = updateConfig();
      if (!cfg.auto_update_enabled || !cfg.update_url) return;
      if (cfg.last_check_at && Date.now() - cfg.last_check_at < cfg.interval_hours * 3600000) return;
      await updateFromUrl(cfg.update_url, { type: 'system', id: 0 });
    } catch {}
  };
  setInterval(tick, 30 * 60000).unref();
  setTimeout(tick, 60000).unref();
}

/* ---------------- 魔数识别 ---------------- */
function detectKind(buf) {
  if (!buf || !buf.length) return { kind: 'empty', mime: 'application/octet-stream' };
  const hex = buf.subarray(0, 16).toString('hex');
  const ascii = (a, b) => buf.subarray(a, b).toString('latin1');
  if (hex.startsWith('ffd8ff')) return { kind: 'jpeg', mime: 'image/jpeg' };
  if (hex.startsWith('89504e47')) return { kind: 'png', mime: 'image/png' };
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return { kind: 'gif', mime: 'image/gif' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { kind: 'webp', mime: 'image/webp' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return { kind: 'wav', mime: 'audio/wav' };
  if (ascii(0, 2) === 'BM' && buf.length > 54) return { kind: 'bmp', mime: 'image/bmp' };
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (/M4A|M4B/.test(brand)) return { kind: 'm4a', mime: 'audio/mp4' };
    return { kind: 'mp4', mime: 'video/mp4' };
  }
  if (hex.startsWith('1a45dfa3')) return { kind: 'webm', mime: 'video/webm' };
  if (ascii(0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && (buf[1] & 0x06) !== 0)) return { kind: 'mp3', mime: 'audio/mpeg' };
  if (ascii(0, 4) === 'OggS') return { kind: 'ogg', mime: 'audio/ogg' };
  if (ascii(0, 4) === 'fLaC') return { kind: 'flac', mime: 'audio/flac' };
  if (ascii(0, 4) === '%PDF') return { kind: 'pdf', mime: 'application/pdf' };
  if (hex.startsWith('504b0304') || hex.startsWith('504b0506') || hex.startsWith('504b0708')) return { kind: 'zip', mime: 'application/zip' };
  if (hex.startsWith('526172211a07')) return { kind: 'rar', mime: 'application/vnd.rar' };
  if (hex.startsWith('377abcaf271c')) return { kind: '7z', mime: 'application/x-7z-compressed' };
  if (hex.startsWith('1f8b')) return { kind: 'gzip', mime: 'application/gzip' };
  if (hex.startsWith('d0cf11e0a1b11ae1')) return { kind: 'ole', mime: 'application/x-ole-storage' };
  if (ascii(0, 2) === 'MZ') {
    // PE 需再验 PE\0\0 签名（e_lfanew 在 0x3c），纯 MZ 文本不误判
    let pe = false;
    try {
      if (buf.length > 0x40) {
        const off = buf.readUInt32LE(0x3c);
        if (off > 0 && off + 4 <= buf.length && buf.subarray(off, off + 4).toString('latin1') === 'PE\0\0') pe = true;
      }
    } catch {}
    return { kind: pe ? 'pe' : 'mz', mime: 'application/x-msdownload' };
  }
  if (hex.startsWith('7f454c46')) return { kind: 'elf', mime: 'application/x-executable' };
  if (['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe'].some(h => hex.startsWith(h))) return { kind: 'macho', mime: 'application/x-mach-binary' };
  if (hex.startsWith('cafebabe')) return { kind: 'macho-fat', mime: 'application/x-mach-binary' };
  if (ascii(0, 4) === 'dex\n') return { kind: 'dex', mime: 'application/vnd.android.dex' };
  if (ascii(0, 2) === '#!') return { kind: 'shebang', mime: 'text/x-shellscript' };
  // 文本判定：前 4KB 无 NUL 且可打印占比高
  const sample = buf.subarray(0, Math.min(4096, buf.length));
  let printable = 0;
  for (const b of sample) { if (b === 0) { printable = -1; break; } if (b === 9 || b === 10 || b === 13 || b >= 32) printable++; }
  if (printable >= 0 && sample.length && printable / sample.length > 0.92) return { kind: 'text', mime: 'text/plain' };
  return { kind: 'binary', mime: 'application/octet-stream' };
}

const EXT_KIND = {
  '.jpg': ['jpeg'], '.jpeg': ['jpeg'], '.png': ['png'], '.gif': ['gif'], '.webp': ['webp'], '.bmp': ['bmp'],
  '.mp4': ['mp4'], '.mov': ['mp4'], '.webm': ['webm'], '.mkv': ['webm'],
  '.mp3': ['mp3'], '.wav': ['wav'], '.ogg': ['ogg'], '.flac': ['flac'], '.m4a': ['m4a', 'mp4'],
  '.pdf': ['pdf'],
  '.zip': ['zip'], '.docx': ['zip'], '.xlsx': ['zip'], '.pptx': ['zip'], '.epub': ['zip'],
  '.docm': ['zip'], '.xlsm': ['zip'], '.pptm': ['zip'], '.apk': ['zip'], '.jar': ['zip'],
  '.rar': ['rar'], '.7z': ['7z'], '.gz': ['gzip'], '.tgz': ['gzip'],
  '.doc': ['ole'], '.xls': ['ole'], '.ppt': ['ole'],
  '.exe': ['pe', 'mz'], '.dll': ['pe', 'mz'], '.scr': ['pe', 'mz'], '.com': ['pe', 'mz', 'binary'],
  '.elf': ['elf'], '.so': ['elf'], '.dex': ['dex'],
  '.txt': ['text'], '.md': ['text'], '.csv': ['text'], '.log': ['text'], '.json': ['text'],
};
const EXEC_KINDS = new Set(['pe', 'elf', 'macho', 'macho-fat', 'dex']);
const MEDIA_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.mp4', '.mov', '.webm', '.mkv', '.mp3', '.wav', '.ogg', '.flac', '.m4a']);

/* ZIP 中央目录/本地头条目名解析：只读条目名，不解压、不执行。
 * 扫描 PK\x01\x02（中央目录）与 PK\x03\x04（本地头）签名逐条解析，
 * 对截断/头尾拼接的大文件样本同样可用；条数封顶防 zip 炸弹式条目洪泛。 */
function zipEntryNames(buf, cap = 2000) {
  const names = [];
  if (!buf || buf.length < 30) return names;
  const seen = new Set();
  const push = (name) => {
    if (!name || name.length > 512 || seen.has(name)) return;
    seen.add(name); names.push(name);
  };
  for (let i = 0; i + 30 <= buf.length && names.length < cap; i++) {
    if (buf[i] !== 0x50 || buf[i + 1] !== 0x4b) continue;
    const sig = buf.readUInt16LE(i + 2);
    try {
      if (sig === 0x0201) { // 中央目录：文件名长@28，额外@30，注释@32，名@46
        const nameLen = buf.readUInt16LE(i + 28);
        if (nameLen > 0 && i + 46 + nameLen <= buf.length) {
          push(buf.subarray(i + 46, i + 46 + nameLen).toString('utf8'));
          i += 45 + nameLen;
        }
      } else if (sig === 0x0403) { // 本地头：文件名长@26，额外@28，名@30
        const nameLen = buf.readUInt16LE(i + 26);
        if (nameLen > 0 && i + 30 + nameLen <= buf.length) {
          push(buf.subarray(i + 30, i + 30 + nameLen).toString('utf8'));
          i += 29 + nameLen;
        }
      }
    } catch {}
  }
  return names;
}

function extOf(name) {
  const base = String(name || '').split(/[\\/]/).pop() || '';
  const m = /(\.[a-z0-9]{1,12})$/i.exec(base);
  return m ? m[1].toLowerCase() : '';
}
function sha256Buf(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

/* 核心扫描：buf + 文件名 → {verdict, score, hits[], sha256, mimeGuess, kind, size}
 * opts: {sha256 预计算哈希（大文件流式）, size 真实大小} */
function scanBuffer(buf, filename = '', opts = {}) {
  const pack = currentPack();
  const name = String(filename || '').split(/[\\/]/).pop() || '';
  const ext = extOf(name);
  const size = opts.size != null ? opts.size : buf.length;
  const sha256 = opts.sha256 || sha256Buf(buf);
  const md5 = opts.md5 || (buf.length <= FULL_READ_LIMIT && !opts.sha256 ? crypto.createHash('md5').update(buf).digest('hex') : '');
  const { kind, mime } = detectKind(buf);
  const hits = [];
  const add = (id, hitName, category, score, detail) => {
    if (hits.some(h => h.id === id)) return;
    hits.push({ id, name: hitName, category, score, detail: String(detail || '').slice(0, 200) });
  };

  /* 1) 哈希黑名单 */
  for (const h of pack.hash_blacklist) {
    if ((h.sha256 && h.sha256 === sha256) || (h.md5 && md5 && h.md5 === md5)) {
      add('hash-blacklist', h.name || '哈希黑名单命中', 'hash', 100, sha256.slice(0, 16) + '…');
      break;
    }
  }
  /* 2) 文件名：RTL 伪装字符 / 双扩展名 / 已知恶意名模式 */
  if (/[‪-‮⁦-⁩]/.test(name)) {
    add('filename-rtl-override', '文件名含方向控制字符伪装扩展名', 'filename', 85, name);
  }
  const parts = name.toLowerCase().split('.');
  const dangerous = new Set(pack.dangerous_extensions);
  const scriptExts = new Set(pack.script_extensions);
  const macroExts = new Set(pack.macro_extensions);
  const benign = new Set(pack.benign_extensions);
  if (parts.length >= 3) {
    const inner = '.' + parts[parts.length - 2];
    if (benign.has(inner) && (dangerous.has(ext) || scriptExts.has(ext))) {
      add('double-extension', '双扩展名伪装（' + inner + ext + '）', 'filename', 85, name);
    } else if ((dangerous.has(inner) || scriptExts.has(inner)) && benign.has(ext)) {
      add('double-extension-inner', '文件名内层藏危险扩展名（' + inner + ext + '）', 'filename', 65, name);
    }
  }
  for (const p of pack.filename_patterns) {
    try { if (new RegExp(p.pattern, 'i').test(name)) add(p.id, p.name, 'filename', p.score, name); } catch {}
  }
  /* 3) 危险/脚本/宏扩展名本身 */
  if (dangerous.has(ext) && !scriptExts.has(ext)) {
    add('dangerous-extension', '危险可执行扩展名 ' + ext, 'extension', ext === '.bin' ? 45 : 70, name);
  }
  if (scriptExts.has(ext)) {
    add('script-extension', '脚本文件扩展名 ' + ext, 'extension', 45, name);
  }
  if (macroExts.has(ext)) {
    add('macro-extension', '含宏的 Office 文档扩展名 ' + ext, 'macro', 55, name);
  }
  /* 4) 魔数：可执行识别 + 扩展名伪装 */
  const magicHit = (pack.magic_signatures || []).find(m => m.kind === kind || (kind === 'macho-fat' && m.kind === 'macho'));
  if (EXEC_KINDS.has(kind)) {
    const claimed = EXT_KIND[ext];
    const disguised = claimed && !claimed.includes(kind);
    add('exec-' + kind, (magicHit && magicHit.name) || ('可执行文件（' + kind + '）'), 'magic',
      disguised ? 95 : Math.max(70, (magicHit && magicHit.score) || 70),
      disguised ? ('扩展名 ' + (ext || '(无)') + ' 实为 ' + kind + ' 可执行文件') : kind);
  } else if (kind === 'mz') {
    add('exec-mz', 'MZ 可执行文件头（PE 签名不完整）', 'magic', MEDIA_EXTS.has(ext) ? 90 : 60, ext || '(无扩展名)');
  } else if (kind === 'shebang' && MEDIA_EXTS.has(ext)) {
    add('disguise-shebang', '扩展名 ' + ext + ' 实为脚本（shebang 头）', 'disguise', 90, name);
  }
  const claimedKinds = EXT_KIND[ext];
  if (claimedKinds && !claimedKinds.includes(kind) && kind !== 'empty') {
    if (kind === 'zip' && MEDIA_EXTS.has(ext)) {
      add('disguise-archive', '扩展名 ' + ext + ' 实为压缩包', 'disguise', 80, name);
    } else if (kind === 'text' && MEDIA_EXTS.has(ext)) {
      add('disguise-text', '扩展名 ' + ext + ' 实为文本/脚本内容', 'disguise', 55, name);
    } else if (!EXEC_KINDS.has(kind) && kind !== 'mz') {
      add('ext-magic-mismatch', '扩展名与文件头不符（' + ext + ' 实为 ' + kind + '）', 'disguise', 30, name);
    }
  }
  /* 5) 字符串特征 + 内容/脚本/宏特征（头 1MB + 尾 64KB） */
  const head = buf.subarray(0, Math.min(TEXT_SCAN_LIMIT, buf.length));
  const tail = buf.length > TEXT_SCAN_LIMIT + 65536 ? buf.subarray(buf.length - 65536) : Buffer.alloc(0);
  const text = Buffer.concat([head, tail]).toString('latin1');
  for (const s of pack.string_signatures) {
    if (text.includes(s.value)) add(s.id, s.name, 'string', s.score, s.value.slice(0, 60));
  }
  const isMedia = ['jpeg', 'png', 'gif', 'webp', 'bmp', 'mp4', 'webm', 'mp3', 'wav', 'ogg', 'flac', 'm4a'].includes(kind);
  for (const p of pack.content_patterns) {
    try {
      if (new RegExp(p.pattern, 'i').test(text)) {
        // 媒体文件里夹带脚本特征 = polyglot 伪装，分数不打折；纯文本脚本按特征分
        add(p.id, p.name, p.category || 'content', p.score, isMedia ? '媒体文件中夹带' : '');
      }
    } catch {}
  }
  /* 6) 压缩包条目名风险（zip/docx/apk/jar 同族；只读条目名） */
  let entries = [];
  if (kind === 'zip') {
    entries = zipEntryNames(buf);
    const hasDex = entries.some(e => /(^|\/)classes\d*\.dex$/i.test(e));
    const hasManifest = entries.some(e => /(^|\/)AndroidManifest\.xml$/i.test(e));
    if (hasDex && hasManifest) {
      if (ext === '.apk') add('apk-package', 'Android 安装包（APK，含 DEX 可执行代码）', 'executable', 40, entries.length + ' 个条目');
      else add('apk-disguised', '扩展名 ' + (ext || '(无)') + ' 实为 Android 安装包（APK）', 'disguise', 90, name);
    }
    if (entries.some(e => /(^|\/)META-INF\/MANIFEST\.MF$/i.test(e)) && entries.some(e => /\.class$/i.test(e)) && ext !== '.jar') {
      add('jar-disguised', '扩展名 ' + (ext || '(无)') + ' 实为 Java 可执行包（JAR）', 'disguise', 85, name);
    }
    for (const entry of entries) {
      const base = entry.split('/').pop();
      for (const p of pack.archive_risky_entry_patterns) {
        // APK 内的 classes.dex 是正常构成，已按 apk-package 计分，不重复叠加
        if (p.id === 'archive-entry-dex' && hasDex && hasManifest) continue;
        try { if (new RegExp(p.pattern, 'i').test(entry)) add(p.id, p.name, 'archive', p.score, base); } catch {}
      }
      if (hits.length > 40) break;
    }
    if (entries.length >= 2000) add('archive-entry-flood', '压缩包条目数量异常多', 'archive', 40, entries.length + '+');
  }
  /* 7) OLE 老式 Office 文档：宏常见载体，扩展名正常时仅提示级 */
  if (kind === 'ole' && ['.doc', '.xls', '.ppt'].includes(ext)) {
    add('ole-office', '老式 Office 文档（OLE 容器，可能含宏）', 'macro', 25, name);
  }

  const score = Math.min(100, hits.reduce((s, h) => s + h.score, 0));
  const verdict = score >= 70 ? 'malicious' : score >= 30 ? 'suspicious' : 'safe';
  return { verdict, score, hits, sha256, mimeGuess: mime, kind, size, ext, entries: entries.length };
}

/* 扫文件：≤8MB 全量读；大文件流式哈希（sha256+md5 一遍）+ 头尾样本
 * （魔数/特征/zip 条目名照常，特征窗口本就是头 1MB+尾 64KB）。 */
function scanFile(filePath, filename) {
  const st = fs.statSync(filePath);
  const name = filename || path.basename(filePath);
  if (st.size <= FULL_READ_LIMIT) {
    return scanBuffer(fs.readFileSync(filePath), name);
  }
  const hash = crypto.createHash('sha256');
  const md5 = crypto.createHash('md5');
  const fd = fs.openSync(filePath, 'r');
  try {
    const chunk = Buffer.alloc(1024 * 1024);
    let pos = 0;
    while (pos < st.size) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, pos);
      if (!n) break;
      hash.update(chunk.subarray(0, n));
      md5.update(chunk.subarray(0, n));
      pos += n;
    }
    const headLen = Math.min(2 * 1024 * 1024, st.size), tailLen = Math.min(512 * 1024, st.size);
    const head = Buffer.alloc(headLen);
    fs.readSync(fd, head, 0, headLen, 0);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, st.size - tailLen);
    return scanBuffer(Buffer.concat([head, tail]), name,
      { sha256: hash.digest('hex'), md5: md5.digest('hex'), size: st.size });
  } finally { fs.closeSync(fd); }
}
/* 异步版：流式读不冻结事件循环，上传异步队列/大文件重扫走此路 */
async function scanFileAsync(filePath, filename) {
  const st = await fs.promises.stat(filePath);
  const name = filename || path.basename(filePath);
  if (st.size <= FULL_READ_LIMIT) {
    return scanBuffer(await fs.promises.readFile(filePath), name);
  }
  const hash = crypto.createHash('sha256');
  const md5 = crypto.createHash('md5');
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
    md5.update(chunk);
  }
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const headLen = Math.min(2 * 1024 * 1024, st.size), tailLen = Math.min(512 * 1024, st.size);
    const head = Buffer.alloc(headLen);
    await fh.read(head, 0, headLen, 0);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, st.size - tailLen);
    return scanBuffer(Buffer.concat([head, tail]), name,
      { sha256: hash.digest('hex'), md5: md5.digest('hex'), size: st.size });
  } finally { await fh.close(); }
}

/* 仅凭文件名+哈希判定（用户提交文件清单时无内容可扫） */
function scanHashEntry(name, sha256, size) {
  const pack = currentPack();
  const hits = [];
  const ext = extOf(name);
  const hash = String(sha256 || '').toLowerCase();
  for (const h of pack.hash_blacklist) {
    if (h.sha256 && h.sha256 === hash) { hits.push({ id: 'hash-blacklist', name: h.name, category: 'hash', score: 100, detail: hash.slice(0, 16) + '…' }); break; }
  }
  const parts = String(name || '').toLowerCase().split('.');
  const dangerous = new Set(pack.dangerous_extensions);
  const benign = new Set(pack.benign_extensions);
  if (parts.length >= 3 && benign.has('.' + parts[parts.length - 2]) && dangerous.has(ext)) {
    hits.push({ id: 'double-extension', name: '双扩展名伪装', category: 'filename', score: 85, detail: name });
  }
  if (dangerous.has(ext)) hits.push({ id: 'dangerous-extension', name: '危险可执行扩展名 ' + ext, category: 'extension', score: 70, detail: name });
  for (const p of pack.filename_patterns) {
    try { if (new RegExp(p.pattern, 'i').test(String(name || ''))) hits.push({ id: p.id, name: p.name, category: 'filename', score: p.score, detail: name }); } catch {}
  }
  const score = Math.min(100, hits.reduce((s, h) => s + h.score, 0));
  return { name: String(name || ''), sha256: hash, size: Number(size) || 0,
    verdict: score >= 70 ? 'malicious' : score >= 30 ? 'suspicious' : 'safe', score, hits };
}

/* ---------------- 文件台账 / 隔离 / 处置 ---------------- */
function whitelist() {
  try { return new Set(JSON.parse(metaGet('whitelist_sha256', '[]') || '[]')); } catch { return new Set(); }
}
function whitelistAdd(sha) {
  if (!sha) return;
  const s = whitelist(); s.add(sha);
  metaSet('whitelist_sha256', JSON.stringify([...s].slice(-5000)));
}
function isWhitelisted(sha) { return !!sha && whitelist().has(sha); }

function rowOut(r) {
  if (!r) return null;
  let hits = [];
  try { hits = JSON.parse(r.hits || '[]'); } catch {}
  return {
    id: r.id, user_id: r.user_id, file_name: r.file_name,
    url: (r.status === 'active' || r.status === 'released') ? r.url : '',
    size: r.size, sha256: r.sha256, mime_guess: r.mime_guess,
    verdict: r.verdict, score: r.score, hits,
    status: r.status, source: r.source,
    stored_path: r.stored_path, original_path: r.original_path, quarantine_path: r.quarantine_path,
    handle_note: r.handle_note, handled_by: r.handled_by, handled_at: r.handled_at,
    created_at: r.created_at, updated_at: r.updated_at,
  };
}
function recordFile({ userId = 0, fileName = '', storedPath = '', url = '', size = 0, result = null, status = 'active', source = 'upload' }) {
  const now = Date.now();
  const info = db.prepare(`INSERT INTO virus_files
    (user_id, file_name, stored_path, original_path, url, size, sha256, mime_guess, verdict, score, hits, status, source, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    userId || 0, String(fileName).slice(0, 255), storedPath || '', storedPath || '', url || '',
    size || (result && result.size) || 0, (result && result.sha256) || '', (result && result.mimeGuess) || '',
    result ? result.verdict : 'pending', result ? result.score : 0,
    JSON.stringify(result ? result.hits : []), status, source, now, now);
  return Number(info.lastInsertRowid);
}
function updateFileResult(id, result, extra = {}) {
  const sets = ['verdict=?', 'score=?', 'hits=?', 'sha256=?', 'mime_guess=?', 'size=?', 'updated_at=?'];
  const vals = [result.verdict, result.score, JSON.stringify(result.hits), result.sha256, result.mimeGuess, result.size, Date.now()];
  for (const [col, v] of Object.entries(extra)) { sets.push(col + '=?'); vals.push(v); }
  vals.push(id);
  db.prepare('UPDATE virus_files SET ' + sets.join(', ') + ' WHERE id=?').run(...vals);
}
function getFile(id) { return db.prepare('SELECT * FROM virus_files WHERE id=?').get(Number(id)); }

/* 路径护栏：只允许处置 uploads/ 与 data/ 下的文件，绝不动源码 */
function isDisposablePath(p) {
  if (!p) return false;
  const full = path.resolve(p);
  return [UPLOAD_ROOT, DATA_DIR].some(d => full === d || full.startsWith(d + path.sep));
}
function moveFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try { fs.renameSync(src, dest); }
  catch { fs.copyFileSync(src, dest); fs.unlinkSync(src); }
}
/* 隔离：移入 data/quarantine/virus/（非 Web 目录），台账标 quarantined */
function quarantineRecord(row, actor, note) {
  if (!row || row.status === 'quarantined') return row;
  const src = row.stored_path;
  let dest = row.quarantine_path || '';
  if (src && fs.existsSync(src) && isDisposablePath(src)) {
    dest = path.join(QUARANTINE_DIR,
      (row.sha256 || 'unknown').slice(0, 16) + '-' + row.id + '-' + crypto.randomBytes(4).toString('hex') + '.bin');
    moveFile(src, dest);
  }
  db.prepare(`UPDATE virus_files SET status='quarantined', quarantine_path=?, stored_path=?,
    handled_by=?, handled_at=?, handle_note=?, updated_at=? WHERE id=?`)
    .run(dest, dest, (actor && actor.id) || 0, Date.now(), String(note || '命中恶意特征，已隔离').slice(0, 200), Date.now(), row.id);
  audit(actor && actor.type, actor && actor.id, 'file_quarantine', 'virus_file', row.id,
    { file_name: row.file_name, verdict: row.verdict, score: row.score, user_id: row.user_id }, actor && actor.ip);
  return getFile(row.id);
}
/* 放行：隔离文件移回原路径（原路径被占用则加后缀），哈希入白名单防全站查杀重复隔离 */
function releaseRecord(row, actor, note) {
  if (!row) return null;
  let restored = row.stored_path;
  const q = row.quarantine_path;
  if (row.status === 'quarantined' && q && fs.existsSync(q)) {
    let dest = row.original_path && isDisposablePath(row.original_path)
      ? row.original_path
      : path.join(UPLOAD_ROOT, 'file', 'released-' + row.id + '-' + path.basename(row.file_name || 'file'));
    if (fs.existsSync(dest)) dest = dest + '.released-' + Date.now();
    moveFile(q, dest);
    restored = dest;
  }
  whitelistAdd(row.sha256);
  const url = restored && restored.startsWith(UPLOAD_ROOT + path.sep)
    ? '/uploads/' + path.relative(UPLOAD_ROOT, restored).split(path.sep).join('/') : (row.url || '');
  db.prepare(`UPDATE virus_files SET status='released', stored_path=?, quarantine_path='', url=?,
    handled_by=?, handled_at=?, handle_note=?, updated_at=? WHERE id=?`)
    .run(restored || '', url, (actor && actor.id) || 0, Date.now(), String(note || '管理员放行').slice(0, 200), Date.now(), row.id);
  audit(actor && actor.type, actor && actor.id, 'file_release', 'virus_file', row.id,
    { file_name: row.file_name, user_id: row.user_id }, actor && actor.ip);
  return getFile(row.id);
}
/* 删除：删物理文件（活动/隔离副本）+ 台账标 deleted + 清上传配额台账 */
function deleteRecord(row, actor, note) {
  if (!row) return null;
  for (const p of [row.stored_path, row.quarantine_path]) {
    if (p && isDisposablePath(p)) { try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {} }
  }
  if (row.url) { try { db.prepare('DELETE FROM upload_ledger WHERE url=?').run(row.url); } catch {} }
  db.prepare(`UPDATE virus_files SET status='deleted', handled_by=?, handled_at=?, handle_note=?, updated_at=? WHERE id=?`)
    .run((actor && actor.id) || 0, Date.now(), String(note || '已删除').slice(0, 200), Date.now(), row.id);
  audit(actor && actor.type, actor && actor.id, 'file_delete', 'virus_file', row.id,
    { file_name: row.file_name, verdict: row.verdict, user_id: row.user_id }, actor && actor.ip);
  return getFile(row.id);
}

/* 重扫一条台账：文件在则真扫；恶意且未放行/未白名单 → 自动隔离 */
function rescanRecord(row, actor, { autoQuarantine = true } = {}) {
  if (!row) return null;
  const p = row.status === 'quarantined' ? (row.quarantine_path || row.stored_path) : row.stored_path;
  if (!p || !fs.existsSync(p)) {
    return { row, result: null, missing: true };
  }
  const result = scanFile(p, row.file_name || path.basename(p));
  updateFileResult(row.id, result);
  let fresh = getFile(row.id);
  if (autoQuarantine && result.verdict === 'malicious' && fresh.status !== 'quarantined'
      && fresh.status !== 'released' && !isWhitelisted(result.sha256)) {
    fresh = quarantineRecord(fresh, actor || { type: 'system', id: 0 }, '查杀命中恶意特征，自动隔离');
  }
  return { row: fresh, result, missing: false };
}

async function rescanRecordAsync(row, actor, { autoQuarantine = true } = {}) {
  if (!row) return null;
  const p = row.status === 'quarantined' ? (row.quarantine_path || row.stored_path) : row.stored_path;
  if (!p || !fs.existsSync(p)) return { row, result: null, missing: true };
  const result = await scanFileAsync(p, row.file_name || path.basename(p));
  updateFileResult(row.id, result);
  let fresh = getFile(row.id);
  if (autoQuarantine && result.verdict === 'malicious' && fresh.status !== 'quarantined'
      && fresh.status !== 'released' && !isWhitelisted(result.sha256)) {
    fresh = quarantineRecord(fresh, actor || { type: 'system', id: 0 }, '查杀命中恶意特征，自动隔离');
  }
  return { row: fresh, result, missing: false };
}
function recordScan(actor, scope, summary, detail, durationMs) {
  try {
    const info = db.prepare(`INSERT INTO virus_scans
      (actor_type, actor_id, scope, total, safe, suspicious, malicious, quarantined, duration_ms, signature_version, detail, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      (actor && actor.type) || 'system', (actor && actor.id) || 0, scope,
      summary.total || 0, summary.safe || 0, summary.suspicious || 0, summary.malicious || 0,
      summary.quarantined || 0, Math.floor(durationMs || 0), currentPack().version,
      JSON.stringify(detail || {}).slice(0, 2000), Date.now());
    return Number(info.lastInsertRowid);
  } catch { return 0; }
}

/* 存量上传对账：upload_ledger 里有、virus_files 里没有的补登记（待扫），
 * 这样功能上线前的老文件也能在「我的文件」里看到并查杀。 */
function reconcileLedger(userId) {
  try {
    const rows = userId
      ? db.prepare('SELECT * FROM upload_ledger WHERE user_id=? ORDER BY id DESC LIMIT 1000').all(userId)
      : db.prepare('SELECT * FROM upload_ledger ORDER BY id DESC LIMIT 5000').all();
    let added = 0;
    for (const r of rows) {
      if (!r.url || !r.url.startsWith('/uploads/')) continue;
      const full = path.join(ROOT, r.url);
      if (!isDisposablePath(full)) continue;
      const exists = db.prepare('SELECT id FROM virus_files WHERE url=? AND status!=?').get(r.url, 'deleted');
      if (exists) continue;
      recordFile({ userId: r.user_id, fileName: path.basename(r.url), storedPath: full, url: r.url,
        size: r.size || 0, status: 'active', source: 'ledger' });
      added++;
    }
    return added;
  } catch { return 0; }
}

/* ---------------- 上传接入 + 异步队列 ---------------- */
const _queue = [];
let _queueRunning = false;
function enqueueScan(job) {
  _queue.push(job);
  if (_queueRunning) return;
  _queueRunning = true;
  const step = async () => {
    const next = _queue.shift();
    if (!next) { _queueRunning = false; return; }
    try {
      const row = getFile(next.fileId);
      if (row && row.status === 'pending') {
        const out = await rescanRecordAsync({ ...row, status: 'active' }, { type: 'system', id: 0 });
        if (out && out.row && out.row.status !== 'quarantined') {
          db.prepare("UPDATE virus_files SET status='active', updated_at=? WHERE id=? AND status='pending'")
            .run(Date.now(), next.fileId);
        }
        if (out && out.result) {
          recordScan({ type: 'user', id: row.user_id }, 'upload_async',
            { total: 1, safe: out.result.verdict === 'safe' ? 1 : 0,
              suspicious: out.result.verdict === 'suspicious' ? 1 : 0,
              malicious: out.result.verdict === 'malicious' ? 1 : 0,
              quarantined: out.row && out.row.status === 'quarantined' ? 1 : 0 },
            { file_id: next.fileId, file_name: row.file_name }, 0);
        }
      }
    } catch (e) {
      try { audit('system', 0, 'async_scan_error', 'virus_file', next.fileId, { error: e.message }); } catch {}
    }
    setImmediate(step);
  };
  setImmediate(step);
}
function queueLength() { return _queue.length + (_queueRunning ? 1 : 0); }

/* 上传后扫描入口（upload.js 调用）：
 * ≤8MB 同步快扫，恶意 → 隔离不落 uploads 并返回 blocked；可疑 → 放行但登记；
 * >8MB 登记 pending 入异步队列回填，恶意回填时隔离。正常文件不误拦。 */
function scanUpload({ filePath, originalName, userId, url }) {
  const st = fs.statSync(filePath);
  if (st.size > SYNC_SCAN_LIMIT) {
    const fileId = recordFile({ userId, fileName: originalName, storedPath: filePath, url,
      size: st.size, status: 'pending', source: 'upload' });
    enqueueScan({ fileId });
    return { blocked: false, pending: true, verdict: 'pending', score: 0, hits: [], fileId };
  }
  const result = scanFile(filePath, originalName);
  const fileId = recordFile({ userId, fileName: originalName, storedPath: filePath, url,
    size: st.size, result, status: 'active', source: 'upload' });
  recordScan({ type: 'user', id: userId }, 'upload',
    { total: 1, safe: result.verdict === 'safe' ? 1 : 0,
      suspicious: result.verdict === 'suspicious' ? 1 : 0,
      malicious: result.verdict === 'malicious' ? 1 : 0, quarantined: 0 },
    { file_id: fileId, file_name: originalName }, 0);
  if (result.verdict === 'malicious' && !isWhitelisted(result.sha256)) {
    quarantineRecord(getFile(fileId), { type: 'system', id: 0 }, '上传查杀命中恶意特征，拦截隔离');
    return { blocked: true, pending: false, verdict: result.verdict, score: result.score, hits: result.hits, fileId, sha256: result.sha256 };
  }
  return { blocked: false, pending: false, verdict: result.verdict, score: result.score, hits: result.hits, fileId, sha256: result.sha256 };
}

/* ---------------- 全站查杀 ---------------- */
const SITE_DIRS = [
  { key: 'uploads', label: '用户上传 (uploads)', dir: UPLOAD_ROOT },
  { key: 'music', label: '音乐文件 (data/music)', dir: path.join(DATA_DIR, 'music') },
  { key: 'face-photos', label: '人脸原图 (data/face-photos)', dir: path.join(DATA_DIR, 'face-photos') },
  { key: 'face-photos-backup', label: '人脸备份 (data/face-photos-backup)', dir: path.join(DATA_DIR, 'face-photos-backup') },
];
function walkFiles(dir, cap, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (out.length >= cap) return out;
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) {
      if (p === QUARANTINE_DIR || e.name === 'quarantine') continue;
      walkFiles(p, cap, out);
    } else if (e.isFile()) {
      if (/\.(db|db-wal|db-shm)$/i.test(e.name)) continue;
      out.push(p);
    }
  }
  return out;
}
function ownerOfPath(p) {
  // uploads 台账反查；face-photos/<uid>/ 目录名即用户
  try {
    if (p.startsWith(UPLOAD_ROOT + path.sep)) {
      const url = '/uploads/' + path.relative(UPLOAD_ROOT, p).split(path.sep).join('/');
      const r = db.prepare('SELECT user_id FROM upload_ledger WHERE url=?').get(url);
      if (r) return { userId: r.user_id, url };
      return { userId: 0, url };
    }
    const m = /face-photos(?:-backup)?[\\/](\d+)[\\/]/.exec(p);
    if (m) return { userId: Number(m[1]), url: '' };
  } catch {}
  return { userId: 0, url: '' };
}
function siteScan(actor, { dirKeys, limit = 5000, quarantineMalicious = true } = {}) {
  const started = Date.now();
  reconcileLedger(0);
  const dirs = SITE_DIRS.filter(d => !dirKeys || !dirKeys.length || dirKeys.includes(d.key));
  const cap = Math.max(1, Math.min(20000, Math.floor(Number(limit) || 5000)));
  const summary = { total: 0, safe: 0, suspicious: 0, malicious: 0, quarantined: 0, errors: 0, dirs: [] };
  const risks = [];
  for (const d of dirs) {
    const exists = fs.existsSync(d.dir);
    const files = exists ? walkFiles(d.dir, cap - summary.total, []) : [];
    summary.dirs.push({ key: d.key, label: d.label, exists, files: files.length });
    for (const p of files) {
      summary.total++;
      try {
        const { userId, url } = ownerOfPath(p);
        let row = db.prepare("SELECT * FROM virus_files WHERE stored_path=? AND status NOT IN ('deleted','quarantined') ORDER BY id DESC LIMIT 1").get(p);
        if (!row) {
          const id = recordFile({ userId, fileName: path.basename(p), storedPath: p, url, source: 'site_scan' });
          row = getFile(id);
        } else if (userId && !row.user_id) {
          db.prepare('UPDATE virus_files SET user_id=? WHERE id=?').run(userId, row.id);
          row = getFile(row.id);
        }
        const out = rescanRecord(row, actor, { autoQuarantine: quarantineMalicious });
        if (!out || !out.result) { summary.errors++; continue; }
        summary[out.result.verdict]++;
        if (out.row.status === 'quarantined') summary.quarantined++;
        if (out.result.verdict !== 'safe' && risks.length < 200) risks.push(rowOut(out.row));
      } catch { summary.errors++; }
    }
    if (summary.total >= cap) break;
  }
  const duration = Date.now() - started;
  const scanId = recordScan(actor, 'site', summary, { dirs: summary.dirs.map(d => d.key), quarantine_malicious: !!quarantineMalicious }, duration);
  audit(actor && actor.type, actor && actor.id, 'site_scan', 'virus_scan', scanId,
    { total: summary.total, suspicious: summary.suspicious, malicious: summary.malicious, quarantined: summary.quarantined }, actor && actor.ip);
  return { scan_id: scanId, ...summary, duration_ms: duration, risks, signature: signatureStatus() };
}

function stats() {
  const byVerdict = {};
  for (const r of db.prepare("SELECT verdict, COUNT(*) c FROM virus_files WHERE status!='deleted' GROUP BY verdict").all()) byVerdict[r.verdict] = r.c;
  const byStatus = {};
  for (const r of db.prepare('SELECT status, COUNT(*) c FROM virus_files GROUP BY status').all()) byStatus[r.status] = r.c;
  const lastScan = db.prepare('SELECT * FROM virus_scans ORDER BY id DESC LIMIT 1').get() || null;
  const lastSite = db.prepare("SELECT * FROM virus_scans WHERE scope='site' ORDER BY id DESC LIMIT 1").get() || null;
  return {
    files_total: db.prepare("SELECT COUNT(*) c FROM virus_files WHERE status!='deleted'").get().c,
    by_verdict: byVerdict, by_status: byStatus,
    quarantined: byStatus.quarantined || 0,
    scans_total: db.prepare('SELECT COUNT(*) c FROM virus_scans').get().c,
    last_scan: lastScan, last_site_scan: lastSite,
    queue_length: queueLength(),
    quarantine_dir: 'data/quarantine/virus',
    site_dirs: SITE_DIRS.map(d => ({ key: d.key, label: d.label, exists: fs.existsSync(d.dir) })),
  };
}

/* ---------------- (v1.15.1) 自动查杀：每日定时全站 + 24 小时增量巡检 ----------------
 * 每日凌晨 2 点（Asia/Shanghai，后台可改时间/开关）全站查杀；
 * 增量巡检默认每 15 分钟扫 mtime 新于上次巡检的文件，恶意自动隔离；
 * 结果落 virus_scans（scope=auto_daily / patrol_incremental），发现风险写审计
 * 并记入系统异常中心供后台告警。上传实时扫描照常（scanUpload）。 */
function scanScheduleConfig() {
  let saved = {};
  try { saved = JSON.parse(metaGet('scan_schedule', '{}') || '{}'); } catch {}
  const time = /^\d{2}:\d{2}$/.test(String(saved.daily_time || '')) ? saved.daily_time : '02:00';
  return {
    daily_enabled: saved.daily_enabled === undefined ? 1 : (saved.daily_enabled ? 1 : 0),
    daily_time: time,
    timezone: 'Asia/Shanghai',
    patrol_enabled: saved.patrol_enabled === undefined ? 1 : (saved.patrol_enabled ? 1 : 0),
    patrol_interval_min: Math.max(5, Math.min(720, Math.floor(Number(saved.patrol_interval_min) || 15))),
    last_daily_at: Number(saved.last_daily_at) || 0,
    last_patrol_at: Number(saved.last_patrol_at) || 0,
    last_result: saved.last_result || null,
  };
}
function saveScanSchedule(patch) {
  const next = { ...scanScheduleConfig(), ...patch };
  metaSet('scan_schedule', JSON.stringify(next));
  return scanScheduleConfig();
}
/* Asia/Shanghai 墙钟 → 下一次 daily_time 的 epoch ms */
function nextDailyRunAt(cfg, fromMs) {
  const [hh, mm] = (cfg.daily_time || '02:00').split(':').map(Number);
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(fromMs || Date.now())).map(p => [p.type, p.value]));
  // 上海墙钟当前时刻换算为「伪 UTC」再算差值（上海无夏令时，偏移恒 +8）
  const wallNow = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  let wallTarget = Date.UTC(+parts.year, +parts.month - 1, +parts.day, hh, mm, 0);
  if (wallTarget <= wallNow) wallTarget += 86400000;
  return (fromMs || Date.now()) + (wallTarget - wallNow);
}
function alertIfRisk(scope, summary) {
  if (!summary || (!summary.malicious && !summary.suspicious)) return;
  audit('system', 0, 'auto_scan_risk_alert', 'virus_scan', '', { scope, ...summary });
  try {
    require('./exceptions').recordException('virus_auto_scan',
      new Error(`自动查杀发现风险文件：恶意 ${summary.malicious || 0} 个、可疑 ${summary.suspicious || 0} 个、已隔离 ${summary.quarantined || 0} 个（${scope}）`),
      'virus-' + scope);
  } catch {}
}
let _scanning = false;
function runDailyScan(actor) {
  if (_scanning) return { skipped: true, reason: '已有查杀在运行' };
  _scanning = true;
  try {
    const out = siteScan(actor || { type: 'system', id: 0 }, { limit: 20000, quarantineMalicious: true });
    // siteScan 记 scope=site；自动任务另记一条 auto_daily 便于后台区分
    recordScan(actor || { type: 'system', id: 0 }, 'auto_daily', out, { daily_time: scanScheduleConfig().daily_time }, out.duration_ms);
    saveScanSchedule({ last_daily_at: Date.now(),
      last_result: { scope: 'auto_daily', at: Date.now(), total: out.total, suspicious: out.suspicious, malicious: out.malicious, quarantined: out.quarantined } });
    alertIfRisk('auto_daily', out);
    return out;
  } finally { _scanning = false; }
}
/* 增量巡检：只扫上次巡检后新增/变更的文件（mtime），24 小时盯防新文件 */
function runPatrol(actor) {
  if (_scanning) return { skipped: true, reason: '已有查杀在运行' };
  _scanning = true;
  const started = Date.now();
  try {
    const cfg = scanScheduleConfig();
    const since = cfg.last_patrol_at || (started - cfg.patrol_interval_min * 60000);
    const summary = { total: 0, safe: 0, suspicious: 0, malicious: 0, quarantined: 0, errors: 0 };
    const risks = [];
    for (const d of SITE_DIRS) {
      if (!fs.existsSync(d.dir)) continue;
      for (const p of walkFiles(d.dir, 20000, [])) {
        let st; try { st = fs.statSync(p); } catch { continue; }
        if (st.mtimeMs < since) continue;
        summary.total++;
        try {
          const { userId, url } = ownerOfPath(p);
          let row = db.prepare("SELECT * FROM virus_files WHERE stored_path=? AND status NOT IN ('deleted','quarantined') ORDER BY id DESC LIMIT 1").get(p);
          if (!row) row = getFile(recordFile({ userId, fileName: path.basename(p), storedPath: p, url, source: 'patrol' }));
          const out = rescanRecord(row, actor || { type: 'system', id: 0 }, { autoQuarantine: true });
          if (!out || !out.result) { summary.errors++; continue; }
          summary[out.result.verdict]++;
          if (out.row.status === 'quarantined') summary.quarantined++;
          if (out.result.verdict !== 'safe' && risks.length < 100) risks.push(rowOut(out.row));
        } catch { summary.errors++; }
      }
    }
    const duration = Date.now() - started;
    const scanId = recordScan(actor || { type: 'system', id: 0 }, 'patrol_incremental', summary, { since }, duration);
    saveScanSchedule({ last_patrol_at: started,
      last_result: { scope: 'patrol_incremental', at: started, total: summary.total, suspicious: summary.suspicious, malicious: summary.malicious, quarantined: summary.quarantined } });
    alertIfRisk('patrol_incremental', summary);
    audit(actor && actor.type, actor && actor.id, 'patrol_scan', 'virus_scan', scanId, summary, actor && actor.ip);
    return { scan_id: scanId, ...summary, duration_ms: duration, risks, since };
  } finally { _scanning = false; }
}
function monitorStatus() {
  const cfg = scanScheduleConfig();
  const st = stats();
  const lastAuto = db.prepare("SELECT * FROM virus_scans WHERE scope IN ('auto_daily','patrol_incremental') ORDER BY id DESC LIMIT 1").get() || null;
  return {
    schedule: cfg,
    next_daily_at: cfg.daily_enabled ? nextDailyRunAt(cfg) : 0,
    next_patrol_at: cfg.patrol_enabled ? (cfg.last_patrol_at || Date.now()) + cfg.patrol_interval_min * 60000 : 0,
    signature: signatureStatus(),
    stats: st,
    last_auto_scan: lastAuto,
    risk_files: (st.by_verdict.suspicious || 0) + (st.by_verdict.malicious || 0),
    quarantined: st.quarantined,
    scanning: _scanning,
  };
}
let _scanTimerStarted = false;
function startAutoScanTimer() {
  if (_scanTimerStarted) return;
  _scanTimerStarted = true;
  const tick = () => {
    try {
      const cfg = scanScheduleConfig();
      const now = Date.now();
      if (cfg.daily_enabled) {
        // 到点判定：上次每日查杀早于「最近一个应跑时刻」且当前已过该时刻（容忍重启错过，补跑一次）
        const next = nextDailyRunAt(cfg, now);
        const dueAt = next - 86400000;
        if (now >= dueAt && cfg.last_daily_at < dueAt) { runDailyScan({ type: 'system', id: 0 }); return; }
      }
      if (cfg.patrol_enabled && now - (cfg.last_patrol_at || 0) >= cfg.patrol_interval_min * 60000) {
        runPatrol({ type: 'system', id: 0 });
      }
    } catch (e) { try { audit('system', 0, 'auto_scan_error', 'virus_scan', '', { error: e.message }); } catch {} }
  };
  setInterval(tick, 60000).unref();
  setTimeout(tick, 90000).unref(); // 启动 90 秒后首检（错过凌晨 2 点则补跑）
}

module.exports = {
  scanBuffer, scanFile, scanFileAsync, scanHashEntry, zipEntryNames, detectKind,
  currentPack, signatureStatus, updateConfig, saveUpdateConfig, importPack, updateFromUrl, startAutoUpdateTimer,
  recordFile, getFile, rowOut, rescanRecord, rescanRecordAsync, quarantineRecord, releaseRecord, deleteRecord,
  recordScan, reconcileLedger, scanUpload, enqueueScan, queueLength, siteScan, stats, audit,
  isWhitelisted, scanScheduleConfig, saveScanSchedule, nextDailyRunAt, runDailyScan, runPatrol, monitorStatus, startAutoScanTimer, QUARANTINE_DIR, UPLOAD_ROOT, DATA_DIR, SITE_DIRS, SYNC_SCAN_LIMIT,
};
