/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (28) 后台API（挂 /admin/api/face）
* 权限：站长（owner）全权；普通管理员需 security 权限且只读（大盘/日志/事件查看）；
* 改全局参数、协助清模板、一键全关 —— owner 专属 + 管理员登录密码二次确认 + 写审计（admin_logs 哈希链 + face_operation_log）。
* 红线：本模块任何接口都不返回、也不接受导出人脸特征——用户列表只给开关状态；模板内容只在 face.js 内部流转。 */
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { adminAuth, hasPerm, isOwner, permDeniedMsg} = require('../middleware/admin-auth');
const { writeLog} = require('../utils/admin-log');
const face = require('./face');
const faceClient = require('../utils/face-client');

const router = express.Router();
router.use(adminAuth);
router.use((req, res, next) => {
if (isOwner(req.admin)) return next();
if (hasPerm(req.admin, 'security')) {
if (req.method === 'GET') return next();
return res.status(403).json({ code: 403, msg: '普通管理员仅可查看人脸日志与状态，修改需站长'});
}
return res.status(403).json({ code: 403, msg: permDeniedMsg('security'), perm: 'security'});
});
function ownerOnly(req, res) {
if (!isOwner(req.admin)) { res.status(403).json({ code: 403, msg: '权限不足：本操作仅超级站长可做，请找站长处理。'}); return false;}
return true;
}
async function confirmAdminPw(req, res) {
const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.admin.id);
const ok = u && await require('../utils/crypto1279').verifyPassword(String((req.body || {}).admin_password || ''), u.password_hash);
if (!ok) { res.status(400).json({ code: 'BAD_PW', msg: '管理员密码确认失败'}); return false;}
return true;
}
const ok = (res, data) => res.json({ code: 0, ok: true, data});
const ah17 = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(e => { try { require('../utils/exceptions').recordException('http_500', e, req.method + ' ' + req.path); } catch {} if (!res.headersSent) res.status(500).json({ code: 500, msg: '服务器内部错误：' + (e && e.message || e) }); });

/* 页面1：总控大盘 */
router.get('/dashboard', ah17(async (req, res) => {
const h = await faceClient.health(true);
const settings = {};
for (const k of Object.keys(face.FACE_DEFAULTS)) settings[k] = face.fset(k);
const tplCount = db.prepare("SELECT COUNT(*) c FROM user_face_template WHERE template_enc<>''").get().c;
const today = new Date(); today.setHours(0, 0, 0, 0);
const logsToday = db.prepare('SELECT COUNT(*) c FROM face_operation_log WHERE created_at>=?').get(today.getTime()).c;
const failsToday = db.prepare("SELECT COUNT(*) c FROM face_operation_log WHERE created_at>=? AND result<>'ok' AND result<>'login_ok' AND result<>'code_sent'").get(today.getTime()).c;
ok(res, {
svc: { available: h.available, inflight: h.inflight, max_conc: h.max_conc, error: h.error || '', mode: '同机隔离进程（非独立物理服务器）'},
enc_key_source: face.encKeySource(), // 'env' 正常；'derived' 时面板告警：建议单独配置 FACE_ENC_KEY
/* (29) 模板存储状态自检：特征模板存服务端数据库加密字段；四姿态原图（同意后）存隔离目录+备份，photo_stored 按 face_photos 实查 */
storage: {
location: '服务端数据库 user_face_template.template_enc（云端）',
cipher: 'AES-256-GCM',
template_version: 'v1',
templates: tplCount,
photo_stored: (() => { try { return db.prepare('SELECT COUNT(*) c FROM face_photos WHERE stored=1').get().c > 0; } catch { return false; } })(), // (v1.15) 真实口径：四姿态原图确有落盘，旧版写死 false 误导站长
photo_count: (() => { try { return db.prepare('SELECT COUNT(*) c FROM face_photos WHERE stored=1').get().c; } catch { return 0; } })(),
enc_key_source: face.encKeySource(),
key_status: face.encKeySource() === 'env' ? 'ok' : 'derived_warn',
},
settings, stats: { templates: tplCount, logs_today: logsToday, fails_today: failsToday},
});
}));

/* 参数配置 / 一键全关（owner + 密码二次确认 + 审计） */
const EDITABLE = ['face_master_on', 'face_login_on', 'face_recover_on', 'face_pay_on', 'face_guard_on', 'face_stock_on', 'face_trade_on', 'face_game_on', 'face_admin_on', 'face_fraud_on', 'face_threshold', 'face_vote_ratio', 'face_strong_threshold', 'face_recover_threshold', 'face_liveness_level', 'face_retry_max', 'face_lock_minutes', 'face_small_amt_cents', 'face_stock_lev'];
router.post('/settings', ah17(async (req, res) => {
if (!ownerOnly(req, res)) return;
if (!(await confirmAdminPw(req, res))) return;
const body = (req.body || {}).settings || {};
const changed = {};
for (const k of EDITABLE) {
if (body[k] === undefined) continue;
let v = String(body[k]);
if (k === 'face_threshold' || k === 'face_recover_threshold' || k === 'face_strong_threshold') { const n = Number(v); if (!Number.isFinite(n) || n < 0.3 || n > 1.0) return res.status(400).json({ msg: k + ' 需在 0.3–1.0 之间'}); v = String(n);}
if (k === 'face_vote_ratio') { const n = Number(v); if (!Number.isFinite(n) || n < 0.1 || n > 1) return res.status(400).json({ msg: 'face_vote_ratio 需在 0.1–1 之间'}); v = String(n);}
if (k === 'face_liveness_level' && !['loose', 'standard', 'strict'].includes(v)) return res.status(400).json({ msg: '活体等级不合法'});
if (k === 'face_retry_max') { const n = Math.floor(Number(v)); if (!(n >= 1 && n <= 500)) return res.status(400).json({ msg: '人脸连续失败封禁次数 1–500（默认 50）'}); v = String(n);}
if (k === 'face_lock_minutes') { const n = Math.floor(Number(v)); if (!(n >= 1 && n <= 1440)) return res.status(400).json({ msg: '人脸封禁时长 1–1440 分钟（默认 1）'}); v = String(n);}
if (k === 'face_small_amt_cents' || k === 'face_stock_lev') { const n = Math.floor(Number(v)); if (!(n >= 0)) return res.status(400).json({ msg: k + ' 不合法'}); v = String(n);}
face.setSetting(k, v); changed[k] = v;
}
if (!Object.keys(changed).length) return res.status(400).json({ msg: '没有可保存的参数'});
writeLog(req.admin.id, 'face28_settings', 'face', 0, changed, req.ip);
face.audit(req.admin.id, 'admin_settings', 'ok', req);
ok(res, { changed});
}));
router.post('/kill-all', ah17(async (req, res) => {
if (!ownerOnly(req, res)) return;
if (!(await confirmAdminPw(req, res))) return;
face.setSetting('face_master_on', '0');
writeLog(req.admin.id, 'face28_kill_all', 'face', 0, {}, req.ip);
face.audit(req.admin.id, 'admin_kill_all', 'ok', req);
ok(res, { face_master_on: '0'});
}));

/* 页面2：风控事件（失败/活体拦截/冻结类） */
router.get('/events', (req, res) => {
const page = Math.max(1, Number(req.query.page) || 1), size = 20;
const rows = db.prepare(`SELECT l.*, u.account, u.username FROM face_operation_log l LEFT JOIN users u ON u.id=l.user_id
WHERE l.result LIKE 'fail:%' OR l.result='liveness_block' OR l.op_type IN ('fraud_lock','stock_guard','admin_settings','admin_kill_all')
ORDER BY l.id DESC LIMIT? OFFSET?`).all(size, (page - 1) * size);
const total = db.prepare(`SELECT COUNT(*) c FROM face_operation_log WHERE result LIKE 'fail:%' OR result='liveness_block' OR op_type IN ('fraud_lock','stock_guard')`).get().c;
ok(res, { list: rows, total, page, size});
});
/* 对风险账号一键关闭全部人脸能力（删模板 + 关旧开关） */
router.post('/users/:id/disable-face', (req, res) => {
if (!ownerOnly(req, res)) return;
const uid = Number(req.params.id);
db.prepare('DELETE FROM user_face_template WHERE user_id=?').run(uid);
db.prepare('INSERT INTO face_pay_settings(user_id, enabled, updated_at) VALUES (?,0,?) ON CONFLICT(user_id) DO UPDATE SET enabled=0, updated_at=excluded.updated_at').run(uid, Date.now());
writeLog(req.admin.id, 'face28_disable_user', 'user', uid, {}, req.ip);
face.audit(req.admin.id, 'admin_disable_user', 'ok', req);
ok(res, { uid});
});

/* 页面3：审计日志（筛选/导出，不可删——本模块不提供任何删除日志的接口） */
router.get('/logs', (req, res) => {
const page = Math.max(1, Number(req.query.page) || 1), size = 20;
const where = [], vals = [];
if (req.query.op_type) { where.push('l.op_type=?'); vals.push(String(req.query.op_type));}
if (req.query.result) { where.push('l.result=?'); vals.push(String(req.query.result));}
if (req.query.uid) { where.push('l.user_id=?'); vals.push(Number(req.query.uid));}
const w = where.length? 'WHERE ' + where.join(' AND '): '';
const total = db.prepare('SELECT COUNT(*) c FROM face_operation_log l ' + w).get(...vals).c;
const rows = db.prepare(`SELECT l.*, u.account, u.username FROM face_operation_log l LEFT JOIN users u ON u.id=l.user_id ${w} ORDER BY l.id DESC LIMIT? OFFSET?`).all(...vals, size, (page - 1) * size);
ok(res, { list: rows, total, page, size});
});
router.get('/logs/export.csv', (req, res) => {
const rows = db.prepare('SELECT l.*, u.account FROM face_operation_log l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 20000').all();
const cell = v => '"' + String(v?? '').replace(/"/g, '""') + '"';
const csv = '﻿' + 'id,用户ID,账号,操作,结果,IP,设备,时间\n' + rows.map(r => [r.id, r.user_id, cell(r.account || ''), cell(r.op_type), cell(r.result), cell(r.ip), cell(r.user_agent), new Date(r.created_at).toLocaleString('zh-CN')].join(',')).join('\n');
writeLog(req.admin.id, 'face28_logs_export', 'face', 0, { rows: rows.length}, req.ip);
res.setHeader('Content-Type', 'text/csv; charset=utf-8');
res.setHeader('Content-Disposition', 'attachment; filename="face-logs.csv"');
res.send(csv);
});

/* 页面4：用户人脸管理（只看开关状态；协助清模板需 owner + 密码确认 + 审计；无任何查看/导出特征的入口） */
router.get('/users', (req, res) => {
const kw = String(req.query.q || '').trim();
const rows = db.prepare(`SELECT t.user_id, t.enable_login, t.enable_pay, t.enable_guard, t.created_at, t.updated_at, t.quality, t.frame_count, t.template_v,
u.account, u.username, u.status FROM user_face_template t JOIN users u ON u.id=t.user_id
${kw? 'WHERE u.account LIKE? OR u.username LIKE?': ''} ORDER BY t.updated_at DESC LIMIT 100`)
.all(...(kw? ['%' + kw + '%', '%' + kw + '%']: []));
ok(res, { list: rows});
});
router.post('/users/:id/clear-template', ah17(async (req, res) => {
if (!ownerOnly(req, res)) return;
if (!(await confirmAdminPw(req, res))) return;
const uid = Number(req.params.id);
db.prepare('DELETE FROM user_face_template WHERE user_id=?').run(uid);
db.prepare('INSERT INTO face_pay_settings(user_id, enabled, updated_at) VALUES (?,0,?) ON CONFLICT(user_id) DO UPDATE SET enabled=0, updated_at=excluded.updated_at').run(uid, Date.now());
db.prepare('UPDATE users SET face_unlock_required=0, face_unlock_frozen_until=0 WHERE id=?').run(uid);
writeLog(req.admin.id, 'face28_clear_template', 'user', uid, {}, req.ip);
face.audit(req.admin.id, 'admin_clear_template', 'ok', req);
ok(res, { uid});
}));

module.exports = router;
