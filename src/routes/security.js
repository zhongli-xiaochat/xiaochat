/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (23) 模块12：安全管家（用户端）+ 安全管控中心（后台）
// 差距审计结论与补齐都在这里/ filescan.js / upload.js 钩子里，报告里逐条对应。
// 所有策略开关必须对应真实校验点：
//   upload_scan  → src/routes/upload.js 落盘后特征扫描（关=跳过扫描）
//   ip_blacklist → 本文件 ipGuard 中间件（server.js 挂在 /api 前，命中黑名单 IP 直接 403）
//   hash_blacklist → filescan 的 hash 型自定义特征（关=扫描时跳过 hash 类）
//   alert_on_hit → 命中隔离时是否写 sec_alerts 告警（关=只隔离不告警）
const express = require('express');
const multer = require('multer');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, hasPerm } = require('../middleware/admin-auth');
const scan = require('../utils/filescan');

db.exec(`CREATE TABLE IF NOT EXISTS sec_ip_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ip TEXT, kind TEXT DEFAULT 'black', note TEXT DEFAULT '', created_by INTEGER DEFAULT 0, created_at INTEGER DEFAULT 0
)`);
/* v1.23.50 全站测评：自动拉黑改临时封禁，expires_at=0 为站长手动永久封禁 */
try { db.exec('ALTER TABLE sec_ip_rules ADD COLUMN expires_at INTEGER DEFAULT 0'); } catch {}

/* ---------- IP 黑名单中间件（真实生效于全部 /api 请求） ---------- */
/* 5.0.182 风控分级（报告整改）：临时封禁不再 403 一刀切。
   资金接口→428 要求本人验证（支付密码 proof/人脸，服务端验 op_proofs 不信客户端自称）；
   其余→429+Retry-After 明确恢复秒数；站长手动永久封禁→429+申诉入口（不假装会自动恢复）。
   验证/自助解冻/刷新登录本身放行，防「要验证却进不了验证页」的死循环与连坐扩散。 */
const RISK_MONEY_RE = /^\/(wallet|vpay|deposit|loan|tax|pay|qrcode\/pay|f14\/wallet|f22\/security)\b/;
/* 验证码/解锁白名单（防死锁，报告整改）：本层挂 /api，req.path 已剥 /api 前缀。
   只放行验证码取图/校验本身与邮件解锁，不放行登录/支付：
   滑块 /captcha/slide/new|verify、图形 /sec24/captcha(+/verify)、
   数学 /f22/security/captcha(+/verify|/required)、邮箱人机 /auth/email/human-*、
   邮件解锁 /auth/email-unlock/*（接口由另一子任务实现，此处只预留豁免）。 */
const RISK_EXEMPT_RE = /^\/(captcha(\/|$)|sec24\/captcha(\/|$)|f22\/security\/captcha(\/|$)|auth\/email\/human-[a-z-]+|auth\/email-unlock(\/|$)|f22\/security\/verify-paypass\b|face\/transfer-proof\b|sec1248\/wallet\/self-unfreeze\b|auth\/refresh\b)/;
function ipGuard(req, res, next) {
  try {
    if (RISK_EXEMPT_RE.test(req.path || '')) return next();
    if (scan.policy('ip_blacklist', '1') !== '1') return next();
    const row = db.prepare("SELECT id, expires_at FROM sec_ip_rules WHERE kind='black' AND ip=? AND (expires_at IS NULL OR expires_at=0 OR expires_at>?)").get(req.ip, Date.now());
    if (!row) return next();
    const now = Date.now();
    const temporary = row.expires_at && row.expires_at > now;
    /* retry_after=真实剩余秒（按 expires_at 算）：封禁不因重试延长，故只会递减不会变大 */
    const retryAfter = temporary ? Math.max(1, Math.ceil((row.expires_at - now) / 1000)) : 3600;
    const isMoney = RISK_MONEY_RE.test(req.path || '');
    if (temporary && isMoney) {
      // 已通过支付密码二次验证（proof 服务端落库、5 分钟有效）→ 本人操作放行
      const proof = String(req.headers['x-op-proof'] || '');
      const uid = req.jwtPayload && req.jwtPayload.uid;
      if (proof && uid) {
        const okProof = db.prepare('SELECT id FROM op_proofs WHERE user_id=? AND token=? AND used=0 AND expires_at>?').get(uid, proof, now);
        if (okProof) return next();
      }
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(428).json({ code: 428, need_verify: true, retry_after: retryAfter,
        msg: '为了你的资金安全，请先验证支付密码或人脸后再操作（约 ' + Math.ceil(retryAfter / 60) + ' 分钟后自动恢复）',
        verify_path: '/api/f22/security/verify-paypass', face_path: '/api/face/transfer-proof',
        unlock_url: '/api/sec1248/wallet/self-unfreeze' });
    }
    res.setHeader('Retry-After', String(retryAfter));
    return res.status(429).json({ code: 429, retry_after: retryAfter,
      msg: temporary
        ? '当前网络访问过于频繁，已临时限制，约 ' + retryAfter + ' 秒后自动恢复，请勿反复点击'
        : '当前网络已被安全策略限制，如为误伤请联系站长申诉解封',
      unlock_url: '/api/sec1248/wallet/self-unfreeze' });
  } catch {}
  next();
}

/* ---------- 用户端 ---------- */
const userRouter = express.Router();
userRouter.use(auth);

userRouter.get('/status', (req, res) => {
  scan.clamAvailable(hasClam => {
    const ver = scan.signatureVersion();
    const myQ = db.prepare('SELECT COUNT(*) c FROM sec_quarantine WHERE user_id=?').get(req.userId).c;
    res.json({
      engine: hasClam ? 'clamav+features' : 'features',
      engine_label: hasClam ? 'ClamAV + 特征引擎' : '特征引擎（本站未安装 ClamAV，未启用）',
      signatures: ver,
      upload_scan_on: scan.policy('upload_scan', '1') === '1',
      my_quarantined: myQ,
    });
  });
});

// 手动扫描自己的一个文件（内存扫描，不落盘不留存）
const memUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
userRouter.post('/scan', memUpload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ msg: '没有收到文件' });
  const r = scan.scanBuffer(req.file.buffer, req.file.originalname);
  res.json({ safe: !r.hit, hit: r.hit, sha256: r.sha256, size: req.file.size });
});

userRouter.get('/my-logs', (req, res) => {
  const q = db.prepare('SELECT id, file_name, hit, status, created_at FROM sec_quarantine WHERE user_id=? ORDER BY id DESC LIMIT 30').all(req.userId);
  let events = [];
  try { events = db.prepare('SELECT type, detail, created_at FROM security_events WHERE user_id=? ORDER BY id DESC LIMIT 30').all(req.userId); } catch {}
  res.json({ quarantine: q, events });
});

// AI 安全助手（规则知识库版：关键词匹配预置问答，明确标注为规则助手，不冒充大模型）
const KB = [
  { k: ['盗号', '被盗', '异地登录'], a: '发现异地登录时：先到「安全中心」看登录设备，一键踢下线陌生设备，再修改登录密码与支付密码。开启登录保护后新设备登录会更严格。' },
  { k: ['支付密码', '密码忘了', '改密码'], a: '支付密码在钱包「支付设置」里修改，需要先验证登录密码；连续输错 5 次会锁定 30 分钟，这是防暴力破解的保护。' },
  { k: ['病毒', '木马', '文件安全'], a: '上传文件会经过文件头校验和恶意特征扫描，命中特征的文件会被隔离。你也可以在安全管家页手动扫描自己的文件。' },
  { k: ['诈骗', '钓鱼', '链接'], a: '不要点陌生人发来的外链，不要在任何页面输入你的支付密码给「客服」。站内任何管理员都不会向你索要密码。' },
  { k: ['刷脸', '人脸', '扫脸'], a: '扫脸登录/支付是站内便捷核验：日常扫脸核验图像只在服务器内存中短暂处理、不保存；只有你主动使用「四姿态录入」并明确同意时，正面/抬头/左转/右转四张照片才会保存在服务器隔离目录及备份目录（高权限管理员可查看/下载/删除且记录审计，站长可关闭保存原图），你可随时在「人脸设置」删除照片、备份与特征。关掉开关即可停用扫脸，账号密码登录不受影响。' },
  { k: ['封号', '冻结', '风控'], a: '频繁输错密码、异常行为会累积风险分，达到阈值会冻结钱包支出。正常使用风险分会每日衰减；误伤请通过反馈中心申诉。' },
  { k: ['隔离', '文件被拦'], a: '文件被隔离通常是命中了恶意特征（如可执行文件头、WebShell 代码模式）。如果确属误报，联系管理员在安全管控中心核查放行（放行必须留理由）。' },
];
userRouter.post('/assistant', (req, res) => {
  const q = String(req.body.q || '');
  const hit = KB.find(x => x.k.some(k => q.includes(k)));
  res.json({
    answer: hit ? hit.a : '我是安全规则助手（关键词问答，不是大模型）。你可以问我：异地登录怎么办、支付密码、文件被隔离、刷脸支付安全、诈骗链接识别、账号冻结等问题。',
    rule_based: true,
  });
});

/* ---------- 后台：安全管控中心 ---------- */
const adminRouter = express.Router();
adminRouter.use(adminAuth);
adminRouter.use((req, res, next) => {
  if (!hasPerm(req.admin, 'security')) return res.status(403).json({ code: 403, msg: require('../middleware/admin-auth').permDeniedMsg('security'), perm: 'security' });
  next();
});

adminRouter.get('/dashboard', (req, res) => {
  scan.clamAvailable(hasClam => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    res.json({
      engine: hasClam ? 'clamav+features' : 'features',
      engine_label: hasClam ? 'ClamAV + 特征引擎' : '特征引擎（服务器未安装 ClamAV）',
      signatures: scan.signatureVersion(),
      quarantined_total: db.prepare("SELECT COUNT(*) c FROM sec_quarantine WHERE status='quarantined'").get().c,
      alerts_open: db.prepare('SELECT COUNT(*) c FROM sec_alerts WHERE handled=0').get().c,
      alerts_today: db.prepare('SELECT COUNT(*) c FROM sec_alerts WHERE created_at>=?').get(today.getTime()).c,
      policies: {
        upload_scan: scan.policy('upload_scan', '1') === '1',
        ip_blacklist: scan.policy('ip_blacklist', '1') === '1',
        hash_blacklist: scan.policy('hash_blacklist', '1') === '1',
        alert_on_hit: scan.policy('alert_on_hit', '1') === '1',
      },
    });
  });
});

adminRouter.get('/signatures', (req, res) => {
  res.json(db.prepare('SELECT * FROM sec_signatures ORDER BY builtin DESC, id DESC').all());
});
adminRouter.post('/signatures', (req, res) => {
  const { name, kind, value, note } = req.body || {};
  if (!name || !['magic', 'pattern', 'hash'].includes(kind) || !value) return res.status(400).json({ msg: '参数不完整' });
  if (kind === 'pattern') { try { new RegExp(value); } catch { return res.status(400).json({ msg: '正则表达式不合法' }); } }
  if (kind === 'hash' && !/^[a-f0-9]{64}$/i.test(value)) return res.status(400).json({ msg: 'hash 必须是 64 位 sha256' });
  const info = db.prepare('INSERT INTO sec_signatures(name, kind, value, note, builtin, created_by, created_at) VALUES (?,?,?,?,0,?,?)')
    .run(String(name).slice(0, 60), kind, String(value).slice(0, 500), String(note || '').slice(0, 200), req.admin.id, Date.now());
  scan.audit(req.admin.id, 'sig_add', `${name} (${kind})`);
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
adminRouter.delete('/signatures/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM sec_signatures WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ msg: '特征不存在' });
  if (row.builtin) return res.status(400).json({ msg: '内置特征不可删除' });
  db.prepare('DELETE FROM sec_signatures WHERE id=?').run(row.id);
  scan.audit(req.admin.id, 'sig_delete', row.name);
  res.json({ ok: true });
});

adminRouter.get('/quarantine', (req, res) => {
  res.json(db.prepare(`SELECT q.*, u.username FROM sec_quarantine q LEFT JOIN users u ON u.id=q.user_id ORDER BY q.id DESC LIMIT 100`).all());
});
adminRouter.post('/quarantine/:id/release', (req, res) => {
  const row = db.prepare('SELECT * FROM sec_quarantine WHERE id=?').get(req.params.id);
  if (!row || row.status !== 'quarantined') return res.status(400).json({ msg: '记录不存在或已处理' });
  const reason = String((req.body || {}).reason || '').trim();
  if (!reason) return res.status(400).json({ msg: '放行必须填写理由（会留审计）' });
  // 放行=把文件恢复到 uploads/file 下并登记台账（恢复可用）；原文件已隔离存储
  const fs = require('fs'), path = require('path');
  try {
    const dest = path.join(__dirname, '../../uploads/file');
    fs.mkdirSync(dest, { recursive: true });
    let base = path.basename(row.file_name || 'file').replace(/[^\w.\-]/g, '_');
    if (/\.(html?|svg|xml|js|mjs|php|jsp|asp|aspx|exe|dll|sh|bat|cmd|apk)$/i.test(base)) base += '.bin'; // 危险扩展名不得原样回 uploads 形成同源 XSS/可执行
    const name = Date.now() + '-released-' + base;
    fs.copyFileSync(row.stored_path, path.join(dest, name));
    db.prepare("INSERT INTO upload_ledger(user_id, url, size, created_at) VALUES (?,?,?,?)")
      .run(row.user_id, '/uploads/file/' + name, fs.statSync(path.join(dest, name)).size, Date.now());
    db.prepare("UPDATE sec_quarantine SET status='released', release_reason=?, handled_by=?, handled_at=? WHERE id=?")
      .run(reason, req.admin.id, Date.now(), row.id);
    scan.audit(req.admin.id, 'quarantine_release', `#${row.id} ${row.file_name}：${reason}`);
    res.json({ ok: true, url: '/uploads/file/' + name });
  } catch (e) { res.status(500).json({ msg: '放行失败：' + e.message }); }
});
adminRouter.post('/quarantine/:id/delete', (req, res) => {
  const row = db.prepare('SELECT * FROM sec_quarantine WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ msg: '记录不存在' });
  const fs = require('fs');
  try { if (row.stored_path && fs.existsSync(row.stored_path)) { /* 同哈希可能多记录共用一份文件：仅当无其他 quarantined 记录引用时删实体 */ const refs = db.prepare("SELECT COUNT(*) c FROM sec_quarantine WHERE stored_path=? AND status='quarantined' AND id!=?").get(row.stored_path, row.id).c; if (!refs) fs.unlinkSync(row.stored_path); } } catch {}
  db.prepare("UPDATE sec_quarantine SET status='deleted', handled_by=?, handled_at=? WHERE id=?").run(req.admin.id, Date.now(), row.id);
  scan.audit(req.admin.id, 'quarantine_delete', `#${row.id} ${row.file_name}`);
  res.json({ ok: true });
});

adminRouter.get('/policies', (req, res) => {
  res.json({
    upload_scan: scan.policy('upload_scan', '1') === '1',
    ip_blacklist: scan.policy('ip_blacklist', '1') === '1',
    hash_blacklist: scan.policy('hash_blacklist', '1') === '1',
    alert_on_hit: scan.policy('alert_on_hit', '1') === '1',
  });
});
adminRouter.post('/policies', (req, res) => {
  const b = req.body || {};
  ['upload_scan', 'ip_blacklist', 'hash_blacklist', 'alert_on_hit'].forEach(k => {
    if (typeof b[k] === 'boolean') { scan.setPolicy(k, b[k] ? '1' : '0'); scan.audit(req.admin.id, 'policy', `${k}=${b[k]}`); }
  });
  res.json({ ok: true });
});

adminRouter.get('/ip-rules', (req, res) => res.json(db.prepare('SELECT * FROM sec_ip_rules ORDER BY id DESC LIMIT 200').all()));
adminRouter.post('/ip-rules', (req, res) => {
  const ip = String((req.body || {}).ip || '').trim();
  const kind = (req.body || {}).kind === 'white' ? 'white' : 'black';
  if (!/^[\d.:a-fA-F*]+$/.test(ip) || ip.length > 45) return res.status(400).json({ msg: 'IP 格式不对' });
  const info = db.prepare('INSERT INTO sec_ip_rules(ip, kind, note, created_by, created_at) VALUES (?,?,?,?,?)')
    .run(ip, kind, String((req.body || {}).note || '').slice(0, 100), req.admin.id, Date.now());
  scan.audit(req.admin.id, 'ip_rule_add', `${kind} ${ip}`);
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
adminRouter.delete('/ip-rules/:id', (req, res) => {
  db.prepare('DELETE FROM sec_ip_rules WHERE id=?').run(req.params.id);
  scan.audit(req.admin.id, 'ip_rule_delete', '#' + req.params.id);
  res.json({ ok: true });
});

adminRouter.get('/alerts', (req, res) => res.json(db.prepare('SELECT * FROM sec_alerts ORDER BY id DESC LIMIT 100').all()));
adminRouter.post('/alerts/:id/handle', (req, res) => {
  db.prepare('UPDATE sec_alerts SET handled=1 WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// 审计日志：只查/导出，没有删除接口（红线）
adminRouter.get('/audit', (req, res) => res.json(db.prepare('SELECT * FROM sec_audit ORDER BY id DESC LIMIT 200').all()));
adminRouter.get('/audit/export', (req, res) => {
  const rows = db.prepare('SELECT * FROM sec_audit ORDER BY id DESC LIMIT 5000').all();
  const csv = 'id,admin_id,action,detail,created_at\n' + rows.map(r => [r.id, r.admin_id, JSON.stringify(r.action), JSON.stringify(r.detail), new Date(r.created_at).toISOString()].join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="sec-audit.csv"');
  res.send(csv);
});

module.exports = { userRouter, adminRouter, ipGuard };
