/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (37·E) 后台一键整理 + 检查报告：
   - 一键检查：确定性代码逐项真查（过期验证码/人脸票据/扫码会话/分片残留/AI 复核积压/反馈工单/注销到期/孤儿文件/未配置项/PM2/DB 大小）。
   - 一键整理：只做安全可逆清理（过期令牌类 + 超 24h 分片残留 + 转码临时残留），逐项回实际清理数并写审计；
     绝不自动删 FAQ、绝不删用户数据、绝不动资金；需人工判断的积压只进报告并给跳转。
   - 报告存 ops_reports37，可回看最近一次；完成经后台灵动岛事件通知站长；已配置 AI 时附一段人话总结
     （模型输入仅为结构化检查结果，不含任何用户隐私数据）。 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const db = require('../db');
const core = require('../utils/ai-core');
const { adminAuth, requirePerm } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');

const router = express.Router();
// 一键检查/整理属系统运维（菜单「一键管理网站」同归 system）：零权限管理员不得触发清理
router.use(adminAuth, requirePerm('system'));
const now = () => Date.now();
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const ROOT = path.join(__dirname, '..', '..');
const UPLOADS = path.join(ROOT, 'uploads');
const CHUNKS = path.join(UPLOADS, 'chunks');

db.exec(`CREATE TABLE IF NOT EXISTS ops_reports37 (
  id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER DEFAULT 0, kind TEXT DEFAULT 'check',
  problems INTEGER DEFAULT 0, summary TEXT DEFAULT '', detail TEXT DEFAULT '', created_at INTEGER DEFAULT 0
);`);

const cnt = sql => { try { return db.prepare(sql).get().c; } catch { return 0; } };

function countOrphans() {
  // 与 admin.js /cleanup-orphans 完全相同的引用集口径，只计数不删除；chunks 分片目录单独成项，不计入孤儿
  const refs = new Set();
  const addRef = v => { if (v && typeof v === 'string' && v.includes('/uploads/')) refs.add(path.basename(v)); };
  try {
    db.prepare("SELECT content FROM messages WHERE type IN ('image','video','file')").all().forEach(r => addRef(r.content));
    db.prepare("SELECT content FROM messages_group WHERE type IN ('image','video','file')").all().forEach(r => addRef(r.content));
    db.prepare('SELECT images, videos FROM moments').all().forEach(r => { try { [...JSON.parse(r.images || '[]'), ...JSON.parse(r.videos || '[]')].forEach(addRef); } catch {} });
    db.prepare('SELECT url, thumbnail FROM photos').all().forEach(r => { addRef(r.url); addRef(r.thumbnail); });
    db.prepare('SELECT avatar, cover FROM users').all().forEach(r => { addRef(r.avatar); addRef(r.cover); });
    db.prepare('SELECT avatar FROM groups').all().forEach(r => addRef(r.avatar));
    db.prepare('SELECT url FROM vault_items').all().forEach(r => addRef(r.url));
  } catch {}
  let n = 0;
  const walk = dir => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (dir === UPLOADS && e.name === 'chunks') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (!refs.has(e.name)) n++;
    }
  };
  walk(UPLOADS);
  return n;
}

function staleChunks() {
  // 分片上传会话目录：meta.json 超过 24h 未完成 = 残留（与第 33 轮 24h 清理口径一致）
  const out = [];
  try {
    if (!fs.existsSync(CHUNKS)) return out;
    for (const name of fs.readdirSync(CHUNKS)) {
      const dir = path.join(CHUNKS, name);
      try {
        const st = fs.statSync(dir);
        if (!st.isDirectory()) continue;
        let created = st.mtimeMs;
        try { const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')); if (meta.created_at) created = meta.created_at; } catch {}
        if (now() - created > 24 * 3600000) out.push(dir);
      } catch {}
    }
  } catch {}
  return out;
}

function tmpResidue() {
  // 转码/处理临时残留：uploads 下 tmp 目录中的文件
  const dir = path.join(UPLOADS, 'tmp');
  try { return fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => fs.statSync(path.join(dir, f)).isFile()) : []; } catch { return []; }
}

function pm2Status(cb) {
  execFile('pm2', ['jlist'], { timeout: 4000 }, (err, stdout) => {
    if (err || !stdout) return cb({ known: false, apps: [], note: '无法查询 PM2（可能未通过 PM2 启动）' });
    try {
      const apps = JSON.parse(stdout).map(a => ({ name: a.name, status: a.pm2_env && a.pm2_env.status, restarts: a.pm2_env && a.pm2_env.restart_time }));
      cb({ known: true, apps });
    } catch { cb({ known: false, apps: [], note: 'PM2 输出解析失败' }); }
  });
}

function runChecks(done) {
  const t = now();
  const checks = [];
  const push = (key, label, count, action, tab) => checks.push({ key, label, count, problem: count > 0, actionable: !!action, tab: tab || null });
  push('expired_email_codes', '过期未用邮箱验证码', cnt(`SELECT COUNT(*) c FROM email_codes WHERE used=0 AND expires_at>0 AND expires_at<${t}`), 'tidy');
  push('expired_face_tokens', '过期人脸票据/挑战', cnt(`SELECT COUNT(*) c FROM face_tickets WHERE used=0 AND expires_at<${t}`) + cnt(`SELECT COUNT(*) c FROM face_challenges WHERE used=0 AND expires_at<${t}`), 'tidy');
  push('stale_scan_sessions', '过期扫码登录会话', cnt(`SELECT COUNT(*) c FROM scan_login_sessions WHERE status='pending' AND created_at<${t - 10 * 60000}`), 'tidy');
  push('stale_chunks', '分片上传残留（>24h）', staleChunks().length, 'tidy');
  push('tmp_residue', '转码临时残留文件', tmpResidue().length, 'tidy');
  push('ai_review_backlog', '待处理 AI 复核积压', cnt("SELECT COUNT(*) c FROM ai_reviews36 WHERE status IN ('queued','ai_done','rules_only')"), null, 'aimodel');
  push('feedback_open', '未处理反馈工单', cnt("SELECT COUNT(*) c FROM feedbacks WHERE status='submitted'"), null, 'feedbacks');
  push('delete_overdue', '注销冷静期到期未处理', cnt(`SELECT COUNT(*) c FROM users WHERE pending_delete_at>0 AND pending_delete_at<=${t} AND status='active'`), null, 'users');
  push('orphan_uploads', '孤儿上传文件（仅报告，清理走运维保障）', countOrphans(), null, 'system');
  const unconfigured = [];
  try { if (!require('../utils/mailer').configured()) unconfigured.push('SMTP 未配置（邮件走待发队列）'); } catch { unconfigured.push('SMTP 状态未知'); }
  if (!core.configured()) unconfigured.push('AI API Key 未配置');
  if (!process.env.AI_ENC_KEY) unconfigured.push('AI_ENC_KEY 未设置（由 JWT_SECRET 派生）');
  if (!process.env.FACE_ENC_KEY) unconfigured.push('FACE_ENC_KEY 未设置（由 JWT_SECRET 派生）');
  let dbSize = 0;
  try { dbSize = fs.statSync(path.join(ROOT, 'data', 'chat.db')).size; try { dbSize += fs.statSync(path.join(ROOT, 'data', 'chat.db-wal')).size; } catch {} } catch {}
  pm2Status(pm2 => {
    const problems = checks.filter(c => c.problem).length + (unconfigured.length ? 1 : 0);
    done({ checks, unconfigured, pm2, db_size: dbSize, problems, at: t });
  });
}

async function saveReport(adminId, kind, result) {
  let summary = '';
  if (core.configured()) {
    try {
      const slim = { checks: result.checks.map(c => ({ item: c.label, count: c.count })), unconfigured: result.unconfigured, db_size: result.db_size };
      const r = await core.callUpstream({ role: 'admin', messages: [
        { role: 'system', content: '你是网站运维助理。根据给定的结构化巡检结果写一段 2-3 句的人话总结：先说整体状况，再点名最需要处理的问题。不要编造数据里没有的内容。' },
        { role: 'user', content: '巡检结果 JSON：' + JSON.stringify(slim) },
      ] });
      summary = String(r.text || '').slice(0, 500);
    } catch {}
  }
  const info = db.prepare('INSERT INTO ops_reports37 (admin_id, kind, problems, summary, detail, created_at) VALUES (?,?,?,?,?,?)')
    .run(adminId, kind, result.problems, summary, JSON.stringify(result), now());
  return { id: Number(info.lastInsertRowid), summary, ai_summary: !!summary };
}

function notifyOwner(result) {
  try { require('../utils/activities').notifyGlobal({ type: 'ops37', title: `整理完成：发现 ${result.problems} 个问题`, subtitle: '后台整理报告已生成，点击查看', priority: 40, payload: { tab: 'aimodel' } }); } catch {}
}

router.post('/check', (req, res) => {
  runChecks(async result => {
    const rep = await saveReport(req.admin.id, 'check', result);
    writeLog(req.admin.id, 'ops37_check', 'system', 0, { problems: result.problems }, req.ip);
    notifyOwner(result);
    ok(res, { ...result, report_id: rep.id, ai_summary: rep.ai_summary, summary: rep.summary });
  });
});

router.post('/tidy', (req, res) => {
  const t = now();
  const cleaned = {};
  const del = (key, sql) => { try { cleaned[key] = db.prepare(sql).run().changes; } catch { cleaned[key] = 0; } };
  del('expired_email_codes', `DELETE FROM email_codes WHERE used=0 AND expires_at>0 AND expires_at<${t}`);
  try {
    const a = db.prepare(`DELETE FROM face_tickets WHERE used=0 AND expires_at<${t}`).run().changes;
    const b = db.prepare(`DELETE FROM face_challenges WHERE used=0 AND expires_at<${t}`).run().changes;
    cleaned.expired_face_tokens = a + b;
  } catch { cleaned.expired_face_tokens = 0; }
  del('stale_scan_sessions', `DELETE FROM scan_login_sessions WHERE status='pending' AND created_at<${t - 10 * 60000}`);
  let chunkN = 0;
  for (const dir of staleChunks()) { try { fs.rmSync(dir, { recursive: true, force: true }); chunkN++; } catch {} }
  cleaned.stale_chunks = chunkN;
  let tmpN = 0;
  for (const f of tmpResidue()) { try { fs.unlinkSync(path.join(UPLOADS, 'tmp', f)); tmpN++; } catch {} }
  cleaned.tmp_residue = tmpN;
  runChecks(async result => {
    result.cleaned = cleaned;
    const rep = await saveReport(req.admin.id, 'tidy', result);
    writeLog(req.admin.id, 'ops37_tidy', 'system', 0, cleaned, req.ip);
    notifyOwner(result);
    ok(res, { ...result, report_id: rep.id, ai_summary: rep.ai_summary, summary: rep.summary });
  });
});

router.get('/report/latest', (req, res) => {
  const r = db.prepare('SELECT * FROM ops_reports37 ORDER BY id DESC LIMIT 1').get();
  if (!r) return ok(res, { report: null });
  let detail = null; try { detail = JSON.parse(r.detail); } catch {}
  ok(res, { report: { id: r.id, kind: r.kind, problems: r.problems, summary: r.summary, created_at: r.created_at, detail } });
});

/* (38·C) 供 AI 管家「后台整理/体检」意图复用同一套确定性检查 */
router.runChecks37 = runChecks;
module.exports = router;
