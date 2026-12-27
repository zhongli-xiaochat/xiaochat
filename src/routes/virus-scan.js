/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.15.0) 病毒查杀接口
 * 用户端（挂 /api，自带 auth）：
 *   GET  /api/virus/status                 特征库版本 + 我的文件统计
 *   POST /api/virus/scan                   查杀：{file_ids[]} 扫自己的文件记录 /
 *                                          {files:[{name,sha256,size}]} 提交清单哈希判定 /
 *                                          {name, content_base64} 提交内容即时判定（不落盘）/
 *                                          {} 扫我全部文件
 *   GET  /api/virus/my-files               我的文件列表（?verdict=&status=&page=&size=）
 *   POST /api/virus/my-files/:id/scan      重扫自己单个文件
 *   POST /api/virus/my-files/:id/delete    删除自己单个文件（他人文件 404，不泄露）
 * 后台（挂 /admin/api，自带 adminAuth，站长恒放行，其余须 security/system 权限）：
 *   GET  /admin/api/virus/status           概览：特征库/统计/队列/目录
 *   POST /admin/api/virus/site-scan        一键全站查杀 {dirs?, limit?, quarantine_malicious?}
 *   GET  /admin/api/virus/files            风险文件列表（?verdict=&status=&q=&page=&size=）
 *   POST /admin/api/virus/files/:id/quarantine | release | delete | scan   处置（写审计）
 *   GET  /admin/api/virus/scans            查杀记录 + 统计
 *   GET  /admin/api/virus/signatures       导出当前合并特征包 JSON
 *   POST /admin/api/virus/signatures/import  导入特征包合并 {pack} 或直接传包体
 *   POST /admin/api/virus/signatures/update  一键更新 {url?}（失败如实返回用本地库）
 *   GET/PUT /admin/api/virus/signatures/config  更新源/定时检查配置
 * 隔离区 data/quarantine/virus/ 不在 uploads 下，公网不可访问。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, isOwner, hasPerm, permDeniedMsg } = require('../middleware/admin-auth');
const engine = require('../utils/virus-engine');

engine.startAutoUpdateTimer();
engine.startAutoScanTimer(); // (v1.15.1) 每日凌晨2点全站查杀+增量巡检

const userRouter = express.Router();
const adminRouter = express.Router();
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const err = (res, status, msg, extra) => res.status(status).json({ code: status, msg, ...(extra || {}) });
const S = (v, n = 200) => String(v == null ? '' : v).trim().slice(0, n);
const I = (v, lo, hi, dflt) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
const ah = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => {
  if (!res.headersSent) err(res, e.status || 500, e.message || '服务器内部错误');
});
function pageOf(req) {
  const page = I(req.query.page, 1, 100000, 1);
  const size = I(req.query.size, 1, 200, 50);
  return { page, size, offset: (page - 1) * size };
}
const userActor = req => ({ type: 'user', id: req.userId, ip: req.ip });
const adminActor = req => ({ type: 'admin', id: req.admin.id, ip: req.ip });

/* ================= 用户端 ================= */
userRouter.get('/virus/status', auth, (req, res) => {
  engine.reconcileLedger(req.userId);
  const mine = {};
  for (const r of db.prepare("SELECT verdict, COUNT(*) c FROM virus_files WHERE user_id=? AND status!='deleted' GROUP BY verdict").all(req.userId)) mine[r.verdict] = r.c;
  const total = db.prepare("SELECT COUNT(*) c FROM virus_files WHERE user_id=? AND status!='deleted'").get(req.userId).c;
  const sig = engine.signatureStatus();
  ok(res, {
    engine: 'signature', // 特征引擎口径如实标注，不冒充 ClamAV
    signature_version: sig.version,
    signatures_updated_at: sig.updated_at,
    signatures_source: sig.source,
    signature_counts: sig.counts,
    my_files_total: total,
    my_by_verdict: mine,
    my_quarantined: db.prepare("SELECT COUNT(*) c FROM virus_files WHERE user_id=? AND status='quarantined'").get(req.userId).c,
  });
});

userRouter.get('/virus/my-files', auth, (req, res) => {
  engine.reconcileLedger(req.userId);
  const { page, size, offset } = pageOf(req);
  const where = ["user_id=?", "status!='deleted'"];
  const args = [req.userId];
  const verdict = S(req.query.verdict, 20);
  const status = S(req.query.status, 20);
  if (verdict === 'quarantined') { where.push("status='quarantined'"); }
  else if (['safe', 'suspicious', 'malicious', 'pending'].includes(verdict)) { where.push('verdict=?'); args.push(verdict); }
  if (['active', 'quarantined', 'released', 'pending'].includes(status)) { where.push('status=?'); args.push(status); }
  const w = 'WHERE ' + where.join(' AND ');
  const total = db.prepare('SELECT COUNT(*) c FROM virus_files ' + w).get(...args).c;
  const rows = db.prepare('SELECT * FROM virus_files ' + w + ' ORDER BY id DESC LIMIT ? OFFSET ?').all(...args, size, offset);
  ok(res, { list: rows.map(r => { const o = engine.rowOut(r); delete o.stored_path; delete o.original_path; delete o.quarantine_path; return o; }), total, page, size });
});

userRouter.post('/virus/scan', auth, ah(async (req, res) => {
  const b = req.body || {};
  const started = Date.now();
  engine.reconcileLedger(req.userId);

  /* 方式一：提交文件清单哈希（无内容，靠哈希黑名单+文件名判定） */
  if (Array.isArray(b.files) && b.files.length) {
    const list = b.files.slice(0, 500).map(f => engine.scanHashEntry(S(f && f.name, 255), S(f && f.sha256, 64), f && f.size));
    const summary = { total: list.length, safe: 0, suspicious: 0, malicious: 0, quarantined: 0 };
    list.forEach(r => summary[r.verdict]++);
    const scanId = engine.recordScan(userActor(req), 'hash_list', summary, {}, Date.now() - started);
    return ok(res, { scan_id: scanId, mode: 'hash_list', summary, list, signature_version: engine.signatureStatus().version });
  }

  /* 方式二：提交文件内容即时判定（base64，上限 2MB；不落盘，恶意只登记拦截记录） */
  if (typeof b.content_base64 === 'string' && b.content_base64) {
    if (b.content_base64.length > 3 * 1024 * 1024) return err(res, 400, '提交内容过大（上限 2MB），大文件请先上传再查杀');
    let buf;
    try { buf = Buffer.from(b.content_base64, 'base64'); } catch { return err(res, 400, 'content_base64 不合法'); }
    const name = S(b.name, 255) || 'unnamed';
    const result = engine.scanBuffer(buf, name);
    let fileId = 0;
    if (result.verdict === 'malicious') {
      fileId = engine.recordFile({ userId: req.userId, fileName: name, size: buf.length,
        result, status: 'quarantined', source: 'user_submit' });
      engine.audit('user', req.userId, 'submit_blocked', 'virus_file', fileId,
        { file_name: name, score: result.score }, req.ip);
    }
    const summary = { total: 1, safe: result.verdict === 'safe' ? 1 : 0,
      suspicious: result.verdict === 'suspicious' ? 1 : 0,
      malicious: result.verdict === 'malicious' ? 1 : 0, quarantined: fileId ? 1 : 0 };
    const scanId = engine.recordScan(userActor(req), 'user_submit', summary, { file_name: name }, Date.now() - started);
    return ok(res, { scan_id: scanId, mode: 'content', file_id: fileId || undefined,
      verdict: result.verdict, score: result.score, hits: result.hits,
      sha256: result.sha256, mime_guess: result.mimeGuess, summary });
  }

  /* 方式三：扫自己的文件记录（file_ids 指定，或全部） */
  let rows;
  if (Array.isArray(b.file_ids) && b.file_ids.length) {
    const ids = b.file_ids.slice(0, 500).map(x => Math.floor(Number(x))).filter(x => x > 0);
    if (!ids.length) return err(res, 400, 'file_ids 不合法');
    rows = db.prepare(`SELECT * FROM virus_files WHERE user_id=? AND status!='deleted' AND id IN (${ids.map(() => '?').join(',')})`)
      .all(req.userId, ...ids);
    if (rows.length !== ids.length) return err(res, 404, '部分文件不存在或不属于你');
  } else {
    rows = db.prepare("SELECT * FROM virus_files WHERE user_id=? AND status IN ('active','pending','released') ORDER BY id DESC LIMIT 1000")
      .all(req.userId);
  }
  const summary = { total: 0, safe: 0, suspicious: 0, malicious: 0, quarantined: 0, missing: 0 };
  const list = [];
  for (const row of rows) {
    const out = engine.rescanRecord(row, userActor(req));
    summary.total++;
    if (!out || !out.result) { summary.missing++; continue; }
    summary[out.result.verdict]++;
    if (out.row.status === 'quarantined') summary.quarantined++;
    const o = engine.rowOut(out.row);
    delete o.stored_path; delete o.original_path; delete o.quarantine_path;
    list.push(o);
  }
  const scanId = engine.recordScan(userActor(req), 'my_files', summary, {}, Date.now() - started);
  ok(res, { scan_id: scanId, mode: 'my_files', summary, list, signature_version: engine.signatureStatus().version });
}));

userRouter.post('/virus/my-files/:id/scan', auth, (req, res) => {
  const row = db.prepare("SELECT * FROM virus_files WHERE id=? AND user_id=? AND status!='deleted'")
    .get(Number(req.params.id), req.userId);
  if (!row) return err(res, 404, '文件不存在');
  const out = engine.rescanRecord(row, userActor(req));
  if (!out || !out.result) return err(res, 410, '文件已不在服务器上');
  const o = engine.rowOut(out.row);
  delete o.stored_path; delete o.original_path; delete o.quarantine_path;
  ok(res, { file: o, verdict: out.result.verdict, score: out.result.score, hits: out.result.hits });
});

userRouter.post('/virus/my-files/:id/delete', auth, (req, res) => {
  const row = db.prepare("SELECT * FROM virus_files WHERE id=? AND user_id=? AND status!='deleted'")
    .get(Number(req.params.id), req.userId);
  if (!row) return err(res, 404, '文件不存在');
  engine.deleteRecord(row, userActor(req), '用户删除自己的文件');
  ok(res, { deleted: true, id: row.id });
});

/* ================= 后台 ================= */
function adminGuard(req, res, next) {
  if (!req.admin) return err(res, 401, '未登录后台');
  if (isOwner(req.admin) || hasPerm(req.admin, 'security') || hasPerm(req.admin, 'system')) return next();
  return err(res, 403, permDeniedMsg('security'), { perm: 'security' });
}
adminRouter.use('/virus', adminAuth, adminGuard);

adminRouter.get('/virus/status', (req, res) => {
  ok(res, { engine: 'signature', signature: engine.signatureStatus(), stats: engine.stats() });
});

const siteScanHandler = ah(async (req, res) => {
  const b = req.body || {};
  const dirKeys = Array.isArray(b.dirs) ? b.dirs.map(x => S(x, 40)).filter(Boolean) : undefined;
  const out = engine.siteScan(adminActor(req), {
    dirKeys,
    limit: I(b.limit, 1, 20000, 5000),
    quarantineMalicious: b.quarantine_malicious === undefined ? true : !!b.quarantine_malicious,
  });
  ok(res, out);
});
adminRouter.post('/virus/site-scan', siteScanHandler);
adminRouter.post('/virus/scan-all', siteScanHandler); // (v1.15) 前端别名

adminRouter.get('/virus/stats', (req, res) => { // (v1.15) 前端别名：统计+最近查杀记录
  const list = db.prepare('SELECT * FROM virus_scans ORDER BY id DESC LIMIT 20').all()
    .map(r => { let detail = {}; try { detail = JSON.parse(r.detail || '{}'); } catch {} return { ...r, detail }; });
  ok(res, { stats: engine.stats(), records: list, signature: engine.signatureStatus() });
});

adminRouter.get('/virus/files', (req, res) => {
  const { page, size, offset } = pageOf(req);
  const where = ["status!='deleted'"];
  const args = [];
  const verdict = S(req.query.verdict, 20);
  const status = S(req.query.status, 20);
  const q = S(req.query.q, 80);
  if (verdict === 'quarantined') { where.push("status='quarantined'"); }
  else if (['safe', 'suspicious', 'malicious', 'pending'].includes(verdict)) { where.push('verdict=?'); args.push(verdict); }
  else if (req.query.all !== '1') where.push("verdict IN ('suspicious','malicious','pending')");
  if (['active', 'quarantined', 'released', 'pending'].includes(status)) { where.push('status=?'); args.push(status); }
  if (q) { where.push('(file_name LIKE ? OR sha256 LIKE ? OR stored_path LIKE ?)'); args.push('%' + q + '%', '%' + q + '%', '%' + q + '%'); }
  const w = 'WHERE ' + where.join(' AND ');
  const total = db.prepare('SELECT COUNT(*) c FROM virus_files ' + w).get(...args).c;
  const rows = db.prepare(`SELECT f.*, u.account, u.username FROM virus_files f
    LEFT JOIN users u ON u.id=f.user_id ${w.replace(/status/g, 'f.status').replace(/verdict/g, 'f.verdict').replace(/file_name/g, 'f.file_name').replace(/sha256/g, 'f.sha256').replace(/stored_path/g, 'f.stored_path')}
    ORDER BY f.id DESC LIMIT ? OFFSET ?`).all(...args, size, offset);
  ok(res, { list: rows.map(r => ({ ...engine.rowOut(r), account: r.account || '', username: r.username || '' })), total, page, size });
});

function adminFileAction(action) {
  return (req, res) => {
    const row = engine.getFile(Number(req.params.id));
    if (!row || row.status === 'deleted') return err(res, 404, '文件记录不存在');
    const actor = adminActor(req);
    const note = S((req.body || {}).note, 200);
    let out;
    if (action === 'quarantine') {
      if (row.status === 'quarantined') return err(res, 400, '该文件已在隔离区');
      out = engine.quarantineRecord(row, actor, note || '管理员手动隔离');
    } else if (action === 'release') {
      if (row.status !== 'quarantined') return err(res, 400, '该文件不在隔离区，无需放行');
      out = engine.releaseRecord(row, actor, note || '管理员放行');
    } else if (action === 'delete') {
      out = engine.deleteRecord(row, actor, note || '管理员删除风险文件');
    } else if (action === 'scan') {
      const r = engine.rescanRecord(row, actor);
      if (!r || !r.result) return err(res, 410, '文件已不在服务器上');
      return ok(res, { file: engine.rowOut(r.row), verdict: r.result.verdict, score: r.result.score, hits: r.result.hits });
    }
    ok(res, { file: engine.rowOut(out) });
  };
}
adminRouter.post('/virus/files/:id/quarantine', adminFileAction('quarantine'));
adminRouter.post('/virus/files/:id/release', adminFileAction('release'));
adminRouter.post('/virus/files/:id/delete', adminFileAction('delete'));
adminRouter.post('/virus/files/:id/scan', adminFileAction('scan'));
adminRouter.post('/virus/files/:id/dispose', (req, res) => { // (v1.15) 前端别名：{action}
  const a = S((req.body || {}).action, 20);
  if (!['quarantine', 'release', 'delete', 'scan'].includes(a)) return err(res, 400, '处置动作不合法');
  return adminFileAction(a)(req, res);
});

adminRouter.get('/virus/scans', (req, res) => {
  const { page, size, offset } = pageOf(req);
  const total = db.prepare('SELECT COUNT(*) c FROM virus_scans').get().c;
  const list = db.prepare('SELECT * FROM virus_scans ORDER BY id DESC LIMIT ? OFFSET ?').all(size, offset)
    .map(r => { let detail = {}; try { detail = JSON.parse(r.detail || '{}'); } catch {} return { ...r, detail }; });
  const agg = db.prepare(`SELECT COUNT(*) scans, COALESCE(SUM(total),0) files,
    COALESCE(SUM(suspicious),0) suspicious, COALESCE(SUM(malicious),0) malicious,
    COALESCE(SUM(quarantined),0) quarantined FROM virus_scans`).get();
  ok(res, { list, total, page, size, stats: agg, signature: engine.signatureStatus() });
});

adminRouter.get('/virus/signatures', (req, res) => {
  const pack = engine.currentPack();
  if (req.query.download === '1') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="virus-signatures-' + pack.version + '.json"');
    return res.send(JSON.stringify(pack, null, 2));
  }
  ok(res, { pack, status: engine.signatureStatus() });
});

adminRouter.post('/virus/signatures/import', ah(async (req, res) => {
  const b = req.body || {};
  const raw = b.pack && typeof b.pack === 'object' ? b.pack : b;
  try {
    const out = engine.importPack(raw, adminActor(req));
    ok(res, out);
  } catch (e) { err(res, 400, e.message); }
}));

adminRouter.post('/virus/signatures/update', ah(async (req, res) => {
  const out = await engine.updateFromUrl(S((req.body || {}).url, 500), adminActor(req));
  // 更新失败不是接口错误：如实返回 updated:false + 原因，前端据此提示继续用本地库
  ok(res, out);
}));

adminRouter.get('/virus/signatures/config', (req, res) => {
  ok(res, { config: engine.updateConfig(), status: engine.signatureStatus() });
});
adminRouter.put('/virus/signatures/config', (req, res) => {
  const b = req.body || {};
  const patch = {};
  if (b.update_url !== undefined) {
    const url = S(b.update_url, 500);
    if (url) {
      let u; try { u = new URL(url); } catch { return err(res, 400, '更新源 URL 不合法'); }
      if (!['http:', 'https:'].includes(u.protocol)) return err(res, 400, '更新源只支持 http/https');
    }
    patch.update_url = url;
  }
  if (b.auto_update_enabled !== undefined) patch.auto_update_enabled = b.auto_update_enabled ? 1 : 0;
  if (b.interval_hours !== undefined) patch.interval_hours = I(b.interval_hours, 1, 24 * 30, 24);
  const config = engine.saveUpdateConfig(patch);
  engine.audit('admin', req.admin.id, 'signatures_config', 'virus_signatures', '', patch, req.ip);
  ok(res, { config, status: engine.signatureStatus() });
});


/* (v1.15.1) 自动查杀监控面板 + 调度配置 + 立即执行 */
adminRouter.get('/virus/monitor', (req, res) => ok(res, engine.monitorStatus()));
adminRouter.get('/virus/schedule', (req, res) => ok(res, {
  schedule: engine.scanScheduleConfig(),
  next_daily_at: engine.scanScheduleConfig().daily_enabled ? engine.nextDailyRunAt(engine.scanScheduleConfig()) : 0,
}));
adminRouter.put('/virus/schedule', (req, res) => {
  const b = req.body || {}; const patch = {};
  if (b.daily_enabled !== undefined) patch.daily_enabled = b.daily_enabled ? 1 : 0;
  if (b.patrol_enabled !== undefined) patch.patrol_enabled = b.patrol_enabled ? 1 : 0;
  if (b.daily_time !== undefined) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.daily_time))) return err(res, 400, '每日查杀时间格式应为 HH:MM');
    patch.daily_time = String(b.daily_time);
  }
  if (b.patrol_interval_min !== undefined) patch.patrol_interval_min = I(b.patrol_interval_min, 5, 720, 15);
  const schedule = engine.saveScanSchedule(patch);
  engine.audit('admin', req.admin.id, 'scan_schedule_config', 'virus_scan', '', patch, req.ip);
  ok(res, { schedule, next_daily_at: schedule.daily_enabled ? engine.nextDailyRunAt(schedule) : 0 });
});
adminRouter.post('/virus/run-daily', ah(async (req, res) => ok(res, engine.runDailyScan(adminActor(req)))));
adminRouter.post('/virus/run-patrol', ah(async (req, res) => ok(res, engine.runPatrol(adminActor(req)))));

module.exports = { userRouter, adminRouter };
