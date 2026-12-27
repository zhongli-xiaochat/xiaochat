/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.16.5：①虚拟股票实时 tick REST 同步口 ②人脸算法优化独立授权（合规层）
// 人脸口径：(v1.23.2 站长要求) 脱敏统计授权默认开启、用户可随时关闭；只存脱敏去身份化统计
// （姿态/光线/质量桶/成败，不存原图、不存特征向量、不建跨用户人脸库、不拿甲识别乙）；
// 随时关闭、申请清除已提交样本；全程审计。既有四姿态原图后台查看为站长既有口径，不在此层改动。
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const live = require('../utils/stock-live');

db.exec(`
CREATE TABLE IF NOT EXISTS face_optin (
  user_id INTEGER PRIMARY KEY, opted INTEGER NOT NULL DEFAULT 0,
  consent_version TEXT DEFAULT '', consented_at INTEGER DEFAULT 0, withdrawn_at INTEGER DEFAULT 0,
  updated_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS face_optin_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  pose TEXT DEFAULT '', light_bucket TEXT DEFAULT '', quality_bucket TEXT DEFAULT '',
  success INTEGER DEFAULT 0, fail_reason TEXT DEFAULT '', created_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS face_optin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0, action TEXT DEFAULT '',
  detail TEXT DEFAULT '', ip TEXT DEFAULT '', created_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_face_optin_samples_user ON face_optin_samples(user_id);
`);
const CONSENT_VERSION = 'face-optin-v1';
const ok = (res, data) => res.json({ code: 0, ok: true, data });
const fail = (res, code, msg) => res.status(code).json({ code, msg });
function audit(uid, action, detail, ip) {
  try { db.prepare('INSERT INTO face_optin_audit(user_id,action,detail,ip,created_at) VALUES (?,?,?,?,?)').run(uid || 0, action, String(detail || '').slice(0, 300), String(ip || '').slice(0, 64), Date.now()); } catch {}
}
function stateOf(uid) {
  const r = db.prepare('SELECT * FROM face_optin WHERE user_id=?').get(uid);
  const samples = db.prepare('SELECT COUNT(*) c FROM face_optin_samples WHERE user_id=?').get(uid).c;
  return { opted: r ? !!r.opted : true, default_on: true, explicit: !!r, /* (v1.23.2) 算法优化授权默认开启可关闭：从未选择默认开，主动关闭后保持关 */ consent_version: r ? r.consent_version : '', consented_at: r ? r.consented_at : 0, withdrawn_at: r ? r.withdrawn_at : 0, samples, current_version: CONSENT_VERSION };
}

const userRouter = express.Router();
// 股票实时快照/状态比对（WS 断线或回前台时校准；日常靠 socket stock:tick 推送）
userRouter.get('/stock/live', auth, (req, res) => {
  const keys = String(req.query.keys || '').split(',').map(s => s.trim()).filter(k => live.byKey[k]).slice(0, 200);
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ seq: live.seq, at: Date.now(), tick_ms: live.TICK_MS, items: live.ticksFor(keys) }); /* fix1288 与前端 d.items 口径一致，不包 data */
});
userRouter.get('/v1165/face-optin', auth, (req, res) => ok(res, stateOf(req.userId)));
userRouter.post('/v1165/face-optin/consent', auth, (req, res) => {
  const b = req.body || {};
  if (b.agree !== true || b.checked !== true) return fail(res, 400, '须阅读用途说明并主动勾选同意后才能参与算法优化');
  const now = Date.now();
  db.prepare(`INSERT INTO face_optin(user_id,opted,consent_version,consented_at,withdrawn_at,updated_at) VALUES (?,?,?, ?,0,?)
    ON CONFLICT(user_id) DO UPDATE SET opted=1,consent_version=excluded.consent_version,consented_at=excluded.consented_at,withdrawn_at=0,updated_at=excluded.updated_at`)
    .run(req.userId, 1, CONSENT_VERSION, now, now);
  audit(req.userId, 'consent', CONSENT_VERSION, req.ip);
  ok(res, stateOf(req.userId));
});
userRouter.post('/v1165/face-optin/withdraw', auth, (req, res) => {
  const now = Date.now();
  db.prepare(`INSERT INTO face_optin(user_id,opted,withdrawn_at,updated_at) VALUES (?,0,?,?)
    ON CONFLICT(user_id) DO UPDATE SET opted=0,withdrawn_at=excluded.withdrawn_at,updated_at=excluded.updated_at`).run(req.userId, now, now);
  audit(req.userId, 'withdraw', '', req.ip);
  ok(res, stateOf(req.userId));
});
userRouter.post('/v1165/face-optin/clear', auth, (req, res) => {
  const n = db.prepare('DELETE FROM face_optin_samples WHERE user_id=?').run(req.userId).changes;
  audit(req.userId, 'clear_samples', 'deleted=' + n, req.ip);
  ok(res, { ...stateOf(req.userId), deleted: n });
});
// 脱敏样本上报：仅已授权用户；只接受桶化统计字段，任何原图/向量字段一律拒绝
userRouter.post('/v1165/face-optin/sample', auth, (req, res) => {
  const st = stateOf(req.userId);
  if (!st.opted) return fail(res, 403, '未授权参与算法优化，不采集样本');
  const b = req.body || {};
  if (b.image || b.photo || b.vector || b.embedding || b.template || b.descriptor) return fail(res, 400, '禁止上报人脸原图或特征向量，只接受脱敏统计');
  const pick = (v, list) => list.includes(v) ? v : 'unknown';
  const pose = pick(b.pose, ['front', 'up', 'left', 'right', 'verify']);
  const light = pick(b.light_bucket, ['dark', 'normal', 'bright', 'backlight']);
  const quality = pick(b.quality_bucket, ['low', 'mid', 'high']);
  const failReason = pick(b.fail_reason, ['', 'blur', 'pose', 'light', 'occlusion', 'mismatch', 'timeout']);
  db.prepare('INSERT INTO face_optin_samples(user_id,pose,light_bucket,quality_bucket,success,fail_reason,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(req.userId, pose, light, quality, b.success ? 1 : 0, b.success ? '' : failReason, Date.now());
  audit(req.userId, 'sample', pose + '/' + light + '/' + quality + '/' + (b.success ? 'ok' : failReason), req.ip);
  ok(res, stateOf(req.userId));
});

const adminRouter = express.Router();
adminRouter.use(adminAuth);
adminRouter.use((req, res, next) => {
  if (isOwner(req.admin) || hasPerm(req.admin, 'security')) return next();
  return res.status(403).json({ code: 403, msg: permDeniedMsg('security'), perm: 'security' });
});
adminRouter.get('/face-optin', (req, res) => {
  const participants = db.prepare('SELECT COUNT(*) c FROM face_optin WHERE opted=1').get().c;
  const withdrawn = db.prepare('SELECT COUNT(*) c FROM face_optin WHERE opted=0 AND withdrawn_at>0').get().c;
  const samples = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(success),0) okc FROM face_optin_samples').get();
  const byPose = db.prepare('SELECT pose, COUNT(*) c, COALESCE(SUM(success),0) okc FROM face_optin_samples GROUP BY pose').all();
  const clears = db.prepare("SELECT COUNT(*) c FROM face_optin_audit WHERE action='clear_samples'").get().c;
  const auditRows = db.prepare('SELECT id,user_id,action,detail,created_at FROM face_optin_audit ORDER BY id DESC LIMIT 100').all();
  ok(res, { participants, withdrawn, samples: samples.c, sample_ok: samples.okc, clears, by_pose: byPose, audit: auditRows, consent_version: CONSENT_VERSION,
    note: '只存脱敏统计（姿态/光线/质量桶/成败），无原图、无特征向量、无跨用户人脸库' });
});
module.exports = { userRouter, adminRouter, CONSENT_VERSION, stateOf };
