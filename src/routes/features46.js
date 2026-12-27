/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (23) 模块9/11：SVIP 云端同步 + 扫脸支付（站内便捷核验演示）
// 云同步口径：聊天记录本就以服务端为唯一真值；本模块给 SVIP 提供同步状态可见 + 一键恢复
// （清本地缓存口径由前端执行，历史从云端全量重拉）+ 恢复时间留痕。
// 扫脸口径：(23)-(26) 为本机模板口径；(28) 起升级为服务端人脸平台——特征提取/活体/比对在
// 同机独立进程 face-svc 内完成，模板 AES-256-GCM 加密存服务端（见 routes/face.js）；
// 本模块只保留「开通标记 + 一次性核验凭证（op_proofs, scope='facepay'，5 分钟用后即焚）」，
// 且 authorize 自 (28) 起必须持服务端核验 ticket 才发证，不再采信前端结果。
// 扣款仍走既有钱包链路与服务端校验；扫脸只是替代 PIN 输入的核验方式，不是持牌机构人脸支付。
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { vipLevel } = require('../utils/vip');

const router = express.Router();
router.use(auth);

db.exec(`CREATE TABLE IF NOT EXISTS face_pay_settings (
  user_id INTEGER PRIMARY KEY, enabled INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS cloud_sync_state (
  user_id INTEGER PRIMARY KEY, last_restore_at INTEGER DEFAULT 0
)`);

function faceEnabled(uid) {
  const r = db.prepare('SELECT enabled FROM face_pay_settings WHERE user_id=?').get(uid);
  return !!(r && r.enabled);
}
// 扫脸核验凭证消费：payment 接口可用它替代支付密码（proof 为 48 位 hex，只认 scope='facepay'）
function consumeFaceProof(uid, token) {
  if (!token || !/^[a-f0-9]{48}$/.test(String(token))) return false;
  const row = db.prepare("SELECT * FROM op_proofs WHERE user_id=? AND token=? AND scope='facepay' AND used=0 AND expires_at>?")
    .get(uid, String(token), Date.now());
  if (!row) return false;
  db.prepare('UPDATE op_proofs SET used=1 WHERE id=?').run(row.id);
  return true;
}
// 支付密码或扫脸凭证二选一校验（各支付接口统一口径）
function pwOrFace(uid, payPassword) {
  const p = String(payPassword || '');
  if (/^[a-f0-9]{48}$/.test(p)) {
    return consumeFaceProof(uid, p) ? { ok: true, via: 'face' } : { ok: false, code: 'PAY_PASSWORD_WRONG', msg: '扫脸核验已失效，请重新扫脸或改用密码' };
  }
  return require('./wallet').checkPayPw(uid, p);
}

/* ---------- SVIP 云端同步 ---------- */
router.get('/cloud/status', (req, res) => {
  const svip = vipLevel(req.userId) >= 2;
  const mine = db.prepare('SELECT COUNT(*) c FROM messages WHERE from_id=? OR to_id=?').get(req.userId, req.userId).c;
  const grp = db.prepare('SELECT COUNT(*) c FROM messages_group WHERE from_id=?').get(req.userId).c;
  const convs = db.prepare('SELECT COUNT(*) c FROM (SELECT DISTINCT CASE WHEN from_id=? THEN to_id ELSE from_id END AS peer FROM messages WHERE from_id=? OR to_id=?)').get(req.userId, req.userId, req.userId).c;
  const st = db.prepare('SELECT last_restore_at FROM cloud_sync_state WHERE user_id=?').get(req.userId);
  res.json({ svip, messages: mine + grp, conversations: convs, last_restore_at: st ? st.last_restore_at : 0, server_time: Date.now() });
});

router.post('/cloud/restore', (req, res) => {
  if (vipLevel(req.userId) < 2) return res.status(403).json({ msg: '云端同步为 SVIP 专属功能', code: 'NEED_SVIP' });
  const now = Date.now();
  db.prepare('INSERT INTO cloud_sync_state(user_id, last_restore_at) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET last_restore_at=excluded.last_restore_at')
    .run(req.userId, now);
  const mine = db.prepare('SELECT COUNT(*) c FROM messages WHERE from_id=? OR to_id=?').get(req.userId, req.userId).c;
  res.json({ ok: true, restored_at: now, messages: mine, note: '云端即唯一真值：前端将清本地缓存并按会话全量重拉历史' });
});

/* ---------- 扫脸支付（站内便捷核验演示） ---------- */
router.get('/facepay/status', (req, res) => {
  res.json({ enabled: faceEnabled(req.userId) });
});

router.post('/facepay/enable', (req, res) => {
  // 开通必须先验支付密码（与全站敏感操作同一口径）
  const { checkPayPw } = require('./wallet');
  const w = db.prepare('SELECT pay_password FROM wallets WHERE user_id=?').get(req.userId);
  if (!w || !w.pay_password) return res.status(400).json({ msg: '请先设置支付密码，再开通扫脸支付' });
  const r = checkPayPw(req.userId, String(req.body.payPassword || ''));
  if (!r.ok) return res.status(400).json({ msg: r.msg, code: 'PAY_PW' });
  db.prepare('INSERT INTO face_pay_settings(user_id, enabled, updated_at) VALUES (?,1,?) ON CONFLICT(user_id) DO UPDATE SET enabled=1, updated_at=excluded.updated_at')
    .run(req.userId, Date.now());
  res.json({ ok: true, enabled: true });
});

router.post('/facepay/disable', (req, res) => {
  db.prepare('INSERT INTO face_pay_settings(user_id, enabled, updated_at) VALUES (?,0,?) ON CONFLICT(user_id) DO UPDATE SET enabled=0, updated_at=excluded.updated_at')
    .run(req.userId, Date.now());
  try { db.prepare('UPDATE user_face_template SET enable_pay=0 WHERE user_id=?').run(req.userId); } catch {}
  res.json({ ok: true, enabled: false });
});

// (28) 口径升级：authorize 不再凭前端一句话发凭证——必须先经服务端人脸平台核验
// （POST /api/face/verify purpose=pay，特征提取/活体/比对全在 face-svc 内完成）拿到一次性 ticket，
// 再来换 op_proofs proof。前端显示的任何「比对成功」都不作数，杜绝前端伪造结果发证。
router.post('/facepay/authorize', (req, res) => {
  if (!faceEnabled(req.userId)) return res.status(403).json({ msg: '扫脸支付未开通或已关闭' });
  const face = require('./face');
  if (!face.consumeTicket(String(req.body.face_ticket || ''), req.userId, 'pay')) {
    return res.status(400).json({ code: 'FACE_TICKET_REQUIRED', msg: '缺少服务端人脸核验凭证，请重新扫脸' });
  }
  /* (30) 口径（站长改定，覆盖 (29) 分档）：双重验证关闭——刷脸核验通过即直付，不再按金额分档。
   * 带 amount_cents（已知金额）→ 一律 mode='direct'（核验通过即凭 proof 直付，不加确认点击、不要求 PIN）；
   * 不带金额（旧调用方）→ mode='confirm'（(28) 口径：核验通过 + 订单确认后凭 proof 扣款）。
   * face_small_amt_cents 配置键保留在库中仅作历史兼容，不再参与判定，后台也不再提供其编辑项。
   * 无论哪种 mode，proof 都是一次性、5 分钟过期，扣款仍走既有订单幂等链路，防重放不变。 */
  let mode = 'confirm', amt = null;
  if (req.body.amount_cents !== undefined && req.body.amount_cents !== null) {
    amt = Math.floor(Number(req.body.amount_cents));
    if (!Number.isFinite(amt) || amt < 0) return res.status(400).json({ msg: '金额不正确' });
    mode = 'direct';
  }
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare("INSERT INTO op_proofs(user_id, token, scope, expires_at, used, created_at) VALUES (?,?, 'facepay', ?, 0, ?)")
    .run(req.userId, token, Date.now() + 5 * 60000, Date.now());
  face.audit(req.userId, 'pay_authorize', 'ok', req);
  res.json({ ok: true, proof: token, expires_in: 300, mode, amount_cents: amt });
});

module.exports = router;
module.exports.consumeFaceProof = consumeFaceProof;
module.exports.pwOrFace = pwOrFace;
