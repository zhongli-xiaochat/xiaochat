/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (24) 安全专项工具层：越权检测 / XSS 内容筛查+隔离 / 蠕虫行为风控 / 人机验证 / 分级限流 / 过载降级
// 设计口径：所有开关存 site_settings（sec24_ 前缀），每个开关都对应真实校验点，关掉即真实停用对应规则；
// 告警统一写 sec_alerts（(23) 表），type 区分：idor / xss_reflected / xss_stored / csrf / worm /
// ddos / scan / leak / qr_risk / selfcheck / email。审计走 filescan.audit（sec_audit，不可删）。
const crypto = require('crypto');
const db = require('../db');
const scan = require('./filescan');

/* ---------------- 通用设置 ---------------- */
const settings = require('./site-settings'); // (性能优化5) 热路径开关走 5s TTL 缓存，set 写失效零滞后
function get(key, dflt) {
  try {
    const v = settings.get('sec24_' + key);
    return v === null ? dflt : v;
  } catch { return dflt; }
}
function set(key, val) {
  settings.set('sec24_' + key, String(val));
}
function on(key, dflt = '1') { return get(key, dflt) === '1'; }
function num(key, dflt) { const v = parseInt(get(key, ''), 10); return Number.isFinite(v) && v > 0 ? v : dflt; }

function alert(type, detail, { userId = 0, ip = '' } = {}) {
  try {
    /* v1.23.22 告警去重：同类同详情10分钟内合并一条并累计次数，真高危不被噪音埋掉 */
    const d = String(detail || '').slice(0, 500), now = Date.now();
    try { db.exec('ALTER TABLE sec_alerts ADD COLUMN hit_count INTEGER DEFAULT 1'); } catch {}
    try { db.exec('ALTER TABLE sec_alerts ADD COLUMN last_at INTEGER DEFAULT 0'); } catch {}
    const hit = db.prepare('SELECT id FROM sec_alerts WHERE type=? AND detail=? AND created_at>? ORDER BY id DESC LIMIT 1')
      .get(type, d, now - 86400000 /* v1.23.41 告警24小时去重合并防3367积压 */);
    if (hit) {
      db.prepare('UPDATE sec_alerts SET hit_count=COALESCE(hit_count,1)+1, last_at=? WHERE id=?').run(now, hit.id);
      return;
    }
    db.prepare('INSERT INTO sec_alerts(type, detail, user_id, ip, created_at, hit_count, last_at) VALUES (?,?,?,?,?,1,?)')
      .run(type, d, userId || 0, String(ip || '').slice(0, 64), now, now);
  } catch {}
}

/* ---------------- 模块1：越权（IDOR）尝试检测 ----------------
   思路：资源接口在「查无此资源 / 非归属拒绝」时调 noteDenied() 记一次；
   同一账号或 IP 在窗口内累计多次 → 判定枚举探测：告警 + 临时限流标记（idorGuard 拦截后续资源请求）。
   阈值后台可配：idor_window_sec(默认300) / idor_max_denied(默认12) / idor_block_sec(默认600)。 */
db.exec(`CREATE TABLE IF NOT EXISTS sec_idor_hits (
  id INTEGER PRIMARY KEY AUTOINCREMENT, who TEXT, uid INTEGER DEFAULT 0, ip TEXT DEFAULT '',
  endpoint TEXT DEFAULT '', resource TEXT DEFAULT '', created_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS sec_idor_blocks (
  who TEXT PRIMARY KEY, until INTEGER DEFAULT 0, reason TEXT DEFAULT ''
)`);
function noteDenied(req, endpoint, resourceId) {
  if (!on('idor_detect')) return;
  try {
    const uid = req.userId || (req.admin && req.admin.id) || 0;
    const ip = req.ip || '';
    const who = uid ? 'u' + uid : 'ip' + ip;
    db.prepare('INSERT INTO sec_idor_hits(who, uid, ip, endpoint, resource, created_at) VALUES (?,?,?,?,?,?)')
      .run(who, uid, ip, String(endpoint || '').slice(0, 120), String(resourceId || '').slice(0, 80), Date.now());
    const win = num('idor_window_sec', 300) * 1000;
    const cnt = db.prepare('SELECT COUNT(*) c FROM sec_idor_hits WHERE who=? AND created_at>?').get(who, Date.now() - win).c;
    const max = num('idor_max_denied', 12);
    if (cnt >= max) {
      const blockSec = num('idor_block_sec', 600);
      db.prepare('INSERT INTO sec_idor_blocks(who, until, reason) VALUES (?,?,?) ON CONFLICT(who) DO UPDATE SET until=excluded.until, reason=excluded.reason')
        .run(who, Date.now() + blockSec * 1000, `窗口内 ${cnt} 次越权/枚举被拒`);
      alert('idor', `越权探测：${who} 在 ${Math.round(win / 1000)}s 内 ${cnt} 次访问无权/不存在资源（最近 ${endpoint} #${resourceId}），已临时限制 ${blockSec}s`, { userId: uid, ip });
      db.prepare('DELETE FROM sec_idor_hits WHERE who=?').run(who);
    }
  } catch {}
}
function idorBlocked(req) {
  if (!on('idor_detect')) return false;
  try {
    const uid = req.userId || 0;
    const who = uid ? 'u' + uid : 'ip' + (req.ip || '');
    const r = db.prepare('SELECT until FROM sec_idor_blocks WHERE who=?').get(who);
    return !!(r && r.until > Date.now());
  } catch { return false; }
}
// 统一越权拒绝响应：固定文案，不泄露资源是否存在
function denyResource(req, res, endpoint, resourceId) {
  noteDenied(req, endpoint, resourceId);
  return res.status(403).json({ msg: '无权访问该资源' });
}

/* ---------------- 模块2：XSS 内容筛查 + 存储隔离 ----------------
   纯文本内容一律在渲染层转义（前端 esc）；本筛查是入库前的纵深防线：
   命中脚本特征 → 内容不落业务表，改存 sec_content_blocks（隔离区），接口返回统一提示。
   特征来源：内置模式 + 管理员自定义（sec_signatures 中 note 以 'xss:' 开头的 pattern 类）。 */
db.exec(`CREATE TABLE IF NOT EXISTS sec_content_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0, scene TEXT DEFAULT '',
  content TEXT DEFAULT '', hit TEXT DEFAULT '', status TEXT DEFAULT 'blocked',
  release_reason TEXT DEFAULT '', created_at INTEGER DEFAULT 0, handled_by INTEGER DEFAULT 0, handled_at INTEGER DEFAULT 0
)`);
const XSS_BUILTINS = [
  { name: 'script 标签', re: /<\s*\/?\s*script\b/i },
  { name: '危险标签 iframe/object/svg/math 等', re: /<\s*\/?\s*(iframe|object|embed|form|base|meta|link|style|svg|math|frame|frameset|applet|noscript|template|title|textarea|isindex|keygen|body|html|head|img|video|audio|source|track|input|button|details|marquee|a)\b/i },
  { name: '事件属性 onerror/onload 等', re: /(?:^|[\s\"'/])on\w+\s*=/i },
  { name: 'javascript: 伪协议', re: /javascript\s*:/i },
  { name: 'data:text/html 伪协议', re: /data\s*:\s*(text\/html|image\/svg\+xml)/i },
  { name: 'vbscript: 伪协议', re: /vbscript\s*:/i },
  { name: 'srcdoc/formaction 注入属性', re: /\b(srcdoc|formaction|xlink:href)\s*=/i },
  { name: 'expression() 注入', re: /expression\s*\(/i },
  { name: 'document.cookie/写入', re: /document\s*\.\s*(cookie|write|location)/i },
];
function xssPatterns() {
  const out = XSS_BUILTINS.slice();
  try {
    const rows = db.prepare("SELECT name, value FROM sec_signatures WHERE kind='pattern' AND note LIKE 'xss:%'").all();
    rows.forEach(r => { try { out.push({ name: '自定义：' + r.name, re: new RegExp(r.value, 'i') }); } catch {} });
  } catch {}
  return out;
}
/* 筛查归一化副本（不改原文）：NFKC 把全角＜ｓｃｒｉｐｔ＞折回半角、数字/命名实体
   解码堵 &#106;avascript: 与 &lt;script&gt; 类变形，零宽/双向控制符先剥掉。 */
function xssNormalize(s) {
  let t = String(s == null ? '' : s).normalize('NFKC')
    .replace(/[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g, '');
  for (let i = 0; i < 2; i++) {
    t = t.replace(/&#x([0-9a-fA-F]+);?/g, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return _; } })
      .replace(/&#(\d+);?/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch { return _; } })
      .replace(/&(lt|gt|quot|apos|amp|colon|tab|newline);/gi, (_, n) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', colon: ':', tab: '\t', newline: '\n' }[n.toLowerCase()]));
  }
  return t;
}
// 返回命中的特征名，未命中返回 null。只查文本类内容。
// opts.force：公开留言面（圣诞树/跨年墙，含游客）恒筛，不受后台 xss_screen 开关影响。
function screenXss(text, opts) {
  if (!(opts && opts.force) && !on('xss_screen')) return null;
  const raw = String(text == null ? '' : text);
  if (!raw) return null;
  const s = xssNormalize(raw);
  for (const p of xssPatterns()) { if (p.re.test(s)) return p.name; }
  // 伪协议中间塞空白/控制符（java\tscript:）在去空白副本上只查协议类，防误伤正常句子
  const compact = s.replace(/[\s\u0000-\u001f\u007f]+/g, '');
  if (/javascript:/i.test(compact)) return 'javascript: 伪协议';
  if (/vbscript:/i.test(compact)) return 'vbscript: 伪协议';
  if (/data:(text\/html|image\/svg\+xml)/i.test(compact)) return 'data:text/html 伪协议';
  return null;
}
/* 公开文本字段统一校验（消息口径推广到圣诞树留言/跨年墙等）：
   非字符串拒绝、超长明确拒绝（不静默截断，报上限与实际字数）、危险标签恒拒；
   正常祝福与 emoji 原样保留（按码点计数，emoji 不按 UTF-16 双算；仅剥 C0/DEL 控制符并 trim）。
   返回 { ok:true, value } 或 { ok:false, status, code, msg }。 */
function validatePublicText(raw, { max = 200, label = '内容', scene = 'public_text', req = null } = {}) {
  if (raw === undefined || raw === null) return { ok: true, value: '' };
  if (typeof raw !== 'string') return { ok: false, status: 400, code: 'TEXT_BAD_TYPE', msg: label + '格式不对，请填写文字' };
  const value = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  const len = [...value].length;
  if (len > max) return { ok: false, status: 400, code: 'TEXT_TOO_LONG', msg: `${label}太长了，最多 ${max} 字（你写了 ${len} 字），请删减后再发` };
  const hit = screenXss(raw, { force: true });
  if (hit) {
    if (req) { try { handleXssHit(req, scene, raw, hit); } catch {} }
    return { ok: false, status: 400, code: 'XSS_BLOCKED', msg: '内容包含危险代码，无法发布' };
  }
  return { ok: true, value };
}
// 命中处置：按策略 xss_action = alert（仅告警放行）/ block（拦截）/ block_mute（拦截+限言）
function handleXssHit(req, scene, content, hitName) {
  const action = get('xss_action', 'block');
  try {
    db.prepare('INSERT INTO sec_content_blocks(user_id, scene, content, hit, created_at) VALUES (?,?,?,?,?)')
      .run(req.userId || 0, scene, String(content || '').slice(0, 2000), hitName, Date.now());
  } catch {}
  alert('xss_stored', `存储型脚本拦截[${scene}] 命中「${hitName}」，内容已隔离`, { userId: req.userId || 0, ip: req.ip || '' });
  if (action === 'block_mute') muteUser(req.userId, num('xss_mute_min', 10), '发布恶意脚本内容');
  return action;
}
function muteUser(uid, minutes, reason) {
  if (!uid) return;
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS sec_mutes (user_id INTEGER PRIMARY KEY, until INTEGER DEFAULT 0, reason TEXT DEFAULT '')`);
    db.prepare('INSERT INTO sec_mutes(user_id, until, reason) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET until=excluded.until, reason=excluded.reason')
      .run(uid, Date.now() + minutes * 60000, String(reason || '').slice(0, 100));
  } catch {}
}
function isMuted(uid) {
  try {
    const r = db.prepare('SELECT until FROM sec_mutes WHERE user_id=?').get(uid);
    return !!(r && r.until > Date.now());
  } catch { return false; }
}
// URL 安全校验：拦伪协议；返回净化后的链接或 null
function safeUrl(u) {
  const s = String(u || '').trim();
  if (!s) return null;
  if (/^(javascript|data|vbscript)\s*:/i.test(s)) return null;
  if (/^https?:\/\//i.test(s) || s.startsWith('/')) return s;
  return null;
}

/* ---------------- 模块2：蠕虫行为风控 ----------------
   三条真实规则，挂在 socket 发消息 / 好友申请链路上：
   - msg_rate：窗口内消息条数上限（默认 60s/40 条）
   - msg_dup：相同内容重复发送上限（默认 60s/6 次同内容）
   - friend_rate：好友申请上限（默认 60s/10 次）
   超限处置 worm_action：limit（仅限流）/ mute（限流+临时禁言，默认） */
const _win = new Map(); // key -> [ts]
const _dup = new Map(); // key -> {hash, count, first}
function _pushWin(key, winMs) {
  const now = Date.now();
  const arr = (_win.get(key) || []).filter(t => now - t < winMs);
  arr.push(now); _win.set(key, arr);
  return arr.length;
}
function wormCheckMessage(uid, content) {
  if (!on('worm_detect')) return { ok: true };
  if (isMuted(uid)) return { ok: false, msg: '你已被临时限制发言，请稍后再试' };
  const winMs = num('worm_window_sec', 60) * 1000;
  const n = _pushWin('msg:' + uid, winMs);
  if (n > num('worm_msg_max', 40)) {
    alert('worm', `疑似蠕虫/群发：用户 ${uid} ${Math.round(winMs / 1000)}s 内发送 ${n} 条消息`, { userId: uid });
    if (get('worm_action', 'mute') === 'mute') muteUser(uid, num('worm_mute_min', 5), '短时间大量发送消息');
    return { ok: false, msg: '发送太频繁，请稍等一下再发（不是违规，账号正常）', code: 'RATE_LIMITED' };
  }
  const h = crypto.createHash('md5').update(String(content || '')).digest('hex');
  const key = 'dup:' + uid;
  const now = Date.now();
  let d = _dup.get(key);
  if (!d || d.hash !== h || now - d.first > winMs) d = { hash: h, count: 0, first: now };
  d.count++; _dup.set(key, d);
  if (d.count > num('worm_dup_max', 6)) {
    alert('worm', `疑似蠕虫复制传播：用户 ${uid} 重复发送相同内容 ${d.count} 次`, { userId: uid });
    if (get('worm_action', 'mute') === 'mute') muteUser(uid, num('worm_mute_min', 5), '重复发送相同内容');
    return { ok: false, msg: '相同内容发得太频繁，请稍等一下再发（不是违规，账号正常）', code: 'RATE_LIMITED' };
  }
  return { ok: true };
}
function wormCheckFriend(uid) {
  if (!on('worm_detect')) return { ok: true };
  const winMs = num('worm_window_sec', 60) * 1000;
  const n = _pushWin('fr:' + uid, winMs);
  if (n > num('worm_friend_max', 10)) {
    alert('worm', `疑似蠕虫扩散：用户 ${uid} ${Math.round(winMs / 1000)}s 内发出 ${n} 次好友申请`, { userId: uid });
    return { ok: false, msg: '好友申请过于频繁，请稍后再试' };
  }
  return { ok: true };
}

/* ---------------- 模块3：人机验证（站内轻量图形验证码） ----------------
   IP 触发高频限流后置 captcha_required 标记；敏感 POST 需带 x-captcha-proof（一次性，10 分钟）。
   验证码为服务端生成的 SVG（数字+字母），答案只存哈希，5 分钟过期、单次使用。 */
db.exec(`CREATE TABLE IF NOT EXISTS sec_captchas (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code_hash TEXT, ip TEXT DEFAULT '', created_at INTEGER DEFAULT 0, expires_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS sec_captcha_flags (
  ip TEXT PRIMARY KEY, until INTEGER DEFAULT 0, proof TEXT DEFAULT '', proof_until INTEGER DEFAULT 0
)`);
/* 封禁不延长（报告整改）：已有未过期标记时原样保留 until 与 proof，
   重试/重复命中绝不刷新滑动计时；仅无标记或已过期时才新设。
   返回 { until, retry_after, extended } 供调用方展示真实剩余秒，旧调用忽略返回值兼容。 */
function flagCaptcha(ip, minutes = 15) {
  try {
    const now = Date.now();
    const cur = db.prepare('SELECT until, proof, proof_until FROM sec_captcha_flags WHERE ip=?').get(ip);
    if (cur && cur.until > now) {
      return { until: cur.until, retry_after: Math.max(1, Math.ceil((cur.until - now) / 1000)), extended: false };
    }
    const until = now + minutes * 60000;
    // 新设标记时若 proof 仍在放行期内则保留，避免刚通过验证又被打回死循环；过期 proof 才清
    const keepProof = cur && cur.proof && cur.proof_until > now;
    db.prepare('INSERT INTO sec_captcha_flags(ip, until, proof, proof_until) VALUES (?,?,?,?) ON CONFLICT(ip) DO UPDATE SET until=excluded.until, proof=excluded.proof, proof_until=excluded.proof_until')
      .run(ip, until, keepProof ? cur.proof : '', keepProof ? cur.proof_until : 0);
    return { until, retry_after: Math.max(1, Math.ceil((until - now) / 1000)), extended: true };
  } catch { return null; }
}
function captchaRequired(ip) {
  if (!on('captcha_on')) return false;
  try {
    const r = db.prepare('SELECT * FROM sec_captcha_flags WHERE ip=?').get(ip);
    if (!r || r.until <= Date.now()) return false;
    if (r.proof && r.proof_until > Date.now()) return false; // 已验证放行期内
    return true;
  } catch { return false; }
}
function captchaPassed(ip) {
  // 该 IP 是否处于「验证码已通过」的放行窗口内（verifyCaptcha 写入 proof_until）
  try {
    const r = db.prepare('SELECT * FROM sec_captcha_flags WHERE ip=?').get(ip);
    return !!(r && r.proof_until > Date.now());
  } catch { return false; }
}
function captchaProofValid(ip, proof) {
  try {
    const r = db.prepare('SELECT * FROM sec_captcha_flags WHERE ip=?').get(ip);
    return !!(r && r.proof && proof && r.proof === proof && r.proof_until > Date.now());
  } catch { return false; }
}
function makeCaptcha(ip) {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  const hash = crypto.createHash('sha256').update(code.toLowerCase()).digest('hex');
  const now = Date.now();
  const info = db.prepare('INSERT INTO sec_captchas(code_hash, ip, created_at, expires_at) VALUES (?,?,?,?)')
    .run(hash, ip || '', now, now + 5 * 60000);
  // 像素点阵渲染（5x7），SVG 内无明文字符，脚本不能直接解析答案
  const FONT = {A:'01110 10001 10001 11111 10001 10001 10001',B:'11110 10001 10001 11110 10001 10001 11110',C:'01110 10001 10000 10000 10000 10001 01110',D:'11100 10010 10001 10001 10001 10010 11100',E:'11111 10000 10000 11110 10000 10000 11111',F:'11111 10000 10000 11110 10000 10000 10000',G:'01110 10001 10000 10111 10001 10001 01111',H:'10001 10001 10001 11111 10001 10001 10001',J:'00111 00010 00010 00010 00010 10010 01100',K:'10001 10010 10100 11000 10100 10010 10001',M:'10001 11011 10101 10101 10001 10001 10001',N:'10001 11001 10101 10011 10001 10001 10001',P:'11110 10001 10001 11110 10000 10000 10000',Q:'01110 10001 10001 10001 10101 10010 01101',R:'11110 10001 10001 11110 10100 10010 10001',S:'01111 10000 10000 01110 00001 00001 11110',T:'11111 00100 00100 00100 00100 00100 00100',U:'10001 10001 10001 10001 10001 10001 01110',V:'10001 10001 10001 10001 10001 01010 00100',W:'10001 10001 10001 10101 10101 10101 01010',X:'10001 01010 00100 00100 00100 01010 10001',Y:'10001 01010 00100 00100 00100 00100 00100',Z:'11111 00001 00010 00100 01000 10000 11111','2':'01110 10001 00001 00110 01000 10000 11111','3':'11111 00010 00100 00010 00001 10001 01110','4':'00010 00110 01010 10010 11111 00010 00010','5':'11111 10000 11110 00001 00001 10001 01110','6':'00110 01000 10000 11110 10001 10001 01110','7':'11111 00001 00010 00100 01000 01000 01000','8':'01110 10001 10001 01110 10001 10001 01110','9':'01110 10001 10001 01111 00001 00010 01100'};
  let texts = '';
  for (let i = 0; i < 4; i++) {
    const rows = (FONT[code[i]] || FONT.A).split(' ');
    const ox = 12 + i * 27, oy = 8 + Math.floor(Math.random() * 5);
    const fill = `hsl(${200 + Math.floor(Math.random() * 40)},60%,${30 + Math.floor(Math.random() * 16)}%)`;
    rows.forEach((row, ry) => { [...row].forEach((bit, rx) => { if (bit === '1') texts += `<rect x="${ox + rx * 4}" y="${oy + ry * 4}" width="3.6" height="3.6" rx="0.8" fill="${fill}"/>`; }); });
  }
  let lines = '';
  for (let i = 0; i < 3; i++) lines += `<line x1="${Math.random() * 120}" y1="${Math.random() * 44}" x2="${Math.random() * 120}" y2="${Math.random() * 44}" stroke="rgba(0,113,227,.25)" stroke-width="1"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="44" viewBox="0 0 120 44"><rect width="120" height="44" rx="8" fill="#eef3fa"/>${lines}${texts}</svg>`;
  return { id: Number(info.lastInsertRowid), svg };
}
function verifyCaptcha(id, answer, ip) {
  const row = db.prepare('SELECT * FROM sec_captchas WHERE id=?').get(Number(id) || 0);
  if (!row || row.expires_at <= Date.now()) return { ok: false, msg: '验证码已过期，请刷新' };
  if (row.ip && ip && row.ip !== ip) return { ok: false, msg: '验证码与当前网络不匹配，请刷新' };
  db.prepare('DELETE FROM sec_captchas WHERE id=?').run(row.id); // 单次使用，无论对错
  const hash = crypto.createHash('sha256').update(String(answer || '').trim().toLowerCase()).digest('hex');
  if (hash !== row.code_hash) return { ok: false, msg: '验证码不正确' };
  const proof = crypto.randomBytes(18).toString('hex');
  db.prepare('INSERT INTO sec_captcha_flags(ip, until, proof, proof_until) VALUES (?,?,?,?) ON CONFLICT(ip) DO UPDATE SET proof=excluded.proof, proof_until=excluded.proof_until')
    .run(ip, 0, proof, Date.now() + 10 * 60000);
  return { ok: true, proof };
}

/* ---------------- 模块3：过载降级 ----------------
   以 1 分钟 loadavg / CPU 核数 与可用内存比判定；后台可配阈值与总开关。
   降级项（sec24_degrade_items，逗号分隔）：moments / wall / stats —— 命中时对应接口 503 友好提示。 */
const os = require('os');
function loadRatio() {
  try {
    const cores = Math.max(1, os.cpus().length);
    return os.loadavg()[0] / cores;
  } catch { return 0; }
}
function memRatio() {
  try { return 1 - os.freemem() / os.totalmem(); } catch { return 0; }
}
function degradedItems() {
  if (!on('degrade_on', '0')) return [];
  const cpuT = num('degrade_cpu_pct', 85) / 100;
  const memT = num('degrade_mem_pct', 88) / 100;
  if (loadRatio() < cpuT && memRatio() < memT) return [];
  return String(get('degrade_items', 'moments,wall')).split(',').map(s => s.trim()).filter(Boolean);
}

/* ---------------- 模块4：敏感路径/后缀拦截 + 扫描行为识别 ---------------- */
const SENSITIVE_SUFFIX = ['.sql', '.env', '.bak', '.git', '.log', '.tar', '.key', '.conf', '.ini', '.swp', '.dump', '.db', '.sqlite', '.pem', '.zip.bak'];
const SCAN_UA = [/dirsearch/i, /gobuster/i, /ffuf/i, /nikto/i, /nmap/i, /sqlmap/i, /masscan/i, /zgrab/i, /python-requests/i, /go-http-client/i, /curl\//i, /wget\//i];
const _nfWin = new Map(); // ip -> [ts]
function isScannerUa(ua) { return SCAN_UA.some(re => re.test(String(ua || ''))); }
function noteNotFound(ip) {
  const winMs = num('scan_window_sec', 60) * 1000;
  const now = Date.now();
  const arr = (_nfWin.get(ip) || []).filter(t => now - t < winMs);
  arr.push(now); _nfWin.set(ip, arr);
  return arr.length;
}
function sensitivePathHit(p) {
  const lower = String(p || '').toLowerCase();
  /* v1.23.22 合法备份下载放行：后台鉴权+站长门在路由层校验，WAF 不再误杀自家 .db 下载 */
  if (/^\/admin\/api\/backups\/[^/]+\/download$/.test(lower)) return null;
  if (/^\/admin\/api\/backups\/chat-[\d-]+\.db$/.test(lower)) return null; // fix238 备份删除（DELETE /backups/:name，路由层 adminAuth+ownerOnly）同下载豁免，防 .db 后缀误杀
  if (/^\/admin\/api\/ops\/backups\/download$/.test(lower)) return null;
  // 路径穿越：../ 及编码变形（%2e%2e、..%2f、%252e 双重编码）
  let decoded = lower;
  try { decoded = decodeURIComponent(decodeURIComponent(lower)); } catch { try { decoded = decodeURIComponent(lower); } catch {} }
  if (decoded.includes('../') || decoded.includes('..\\') || decoded.includes('..%')) return 'path_traversal';
  const suffixes = String(get('leak_suffixes', SENSITIVE_SUFFIX.join(','))).split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (suffixes.some(s => lower.endsWith(s) || lower.includes(s + '/'))) return 'sensitive_file';
  const paths = String(get('leak_paths', '/.git,/backup,/backups,/config.php,/wp-config.php,/.svn,/server-status,/phpinfo.php,/actuator')).split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (paths.some(s => lower === s || lower.startsWith(s + '/') || lower.startsWith(s + '?'))) return 'sensitive_path';
  return null;
}


/* v1.23.20 注册日阈值：单IP每天前10个免验证、第11个起强制图形验证码；
   单设备指纹每天前3个免验证、第4个起强制。按自然日重置（day键），
   慢速批量注册同样触发；IP池轮换靠设备指纹计数兜底。后台可配
   reg_captcha_ip_daily_max / reg_captcha_dev_daily_max。 */
db.exec(`CREATE TABLE IF NOT EXISTS reg_daily_counts (
  day TEXT, k TEXT, cnt INTEGER DEFAULT 0, PRIMARY KEY(day,k))`);
function regDayKey(ts) { const d = new Date(ts || Date.now()); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); }
function regKeys(req) {
  const keys = [{ k: 'ip:' + (req.ip || ''), max: num('reg_captcha_ip_daily_max', 10), scope: 'ip' }];
  const fp = String((req.body && (req.body.device_fp || req.body.deviceId || req.body.device_id || req.body.fingerprint)) || req.headers['x-device-id'] || '').trim();
  if (fp) keys.push({ k: 'dev:' + crypto.createHash('sha256').update(fp).digest('hex').slice(0, 32), max: num('reg_captcha_dev_daily_max', 3), scope: 'device' });
  return keys;
}
function regIpWhitelisted(req) {
  try {
    const raw = String(get('reg_captcha_ip_whitelist', '') || settings.get('reg_captcha_ip_whitelist') || '');
    const list = raw.split(/[,，\s]+/).map(x => x.trim()).filter(Boolean);
    return list.includes(String(req.ip || '')) || list.includes(String((req.headers && req.headers['x-forwarded-for'] || '').split(',')[0].trim()));
  } catch { return false; }
}
function regCaptchaState(req) {
  if (regIpWhitelisted(req)) return { required: false, whitelisted: true, day: regDayKey() };
  const day = regDayKey();
  for (const it of regKeys(req)) {
    const r = db.prepare('SELECT cnt FROM reg_daily_counts WHERE day=? AND k=?').get(day, it.k);
    if ((r ? r.cnt : 0) >= it.max) return { required: true, scope: it.scope, day, count: r ? r.cnt : 0, max: it.max };
  }
  return { required: false, day };
}
function regCountBump(req) {
  const day = regDayKey();
  for (const it of regKeys(req))
    db.prepare('INSERT INTO reg_daily_counts(day,k,cnt) VALUES (?,?,1) ON CONFLICT(day,k) DO UPDATE SET cnt=cnt+1').run(day, it.k);
  try { db.prepare('DELETE FROM reg_daily_counts WHERE day < ?').run(regDayKey(Date.now() - 7*86400000)); } catch {}
}
function consumeCaptchaProof(ip) {
  try { db.prepare('UPDATE sec_captcha_flags SET proof_until=0 WHERE ip=?').run(ip); } catch {}
}

/* ---------------- 统一对外 ---------------- */
module.exports = {
  get, set, on, num, alert,
  noteDenied, idorBlocked, denyResource,
  screenXss, handleXssHit, validatePublicText, isMuted, muteUser, safeUrl, xssPatterns,
  wormCheckMessage, wormCheckFriend,
  flagCaptcha, captchaRequired, captchaPassed, captchaProofValid, makeCaptcha, verifyCaptcha,
  regCaptchaState, regCountBump, regIpWhitelisted, regDayKey, consumeCaptchaProof,
  loadRatio, memRatio, degradedItems,
  sensitivePathHit, isScannerUa, noteNotFound,
  audit: scan.audit,
};
