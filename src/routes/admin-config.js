/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R6) 配置中心接口：版本列表 / 通用设置写入（带版本）/ 回滚。权限：siteset（站点设置）。
   敏感键（TOTP 密钥等）禁止走通用写入，防止绕过专用流程。 */
const express = require('express');
const { adminAuth, hasPerm, permDeniedMsg } = require('../middleware/admin-auth');
const cfg = require('../utils/config');
const router = express.Router();

const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
function guard(req, res, next) {
  adminAuth(req, res, () => {
    if (!hasPerm(req.admin, 'siteset')) return res.status(403).json({ code: 403, msg: permDeniedMsg('siteset'), perm: 'siteset' });
    next();
  });
}
router.use(guard);

const BLOCKED_KEYS = /^(admin_totp|sec_|.*secret.*|.*password.*)$/i;
/* v1.18.9 审计修复：通用写入改白名单（此前 siteset 可任意写 site_settings 越权改
   IP白名单/贷款/彩票等）。仅运营者信息与支付分档（支付键另需 wallet 权限）。 */
const ALLOWED_KEYS = new Set(['operator_name','operator_contact','operator_icp','operator_note',
  'pay_no_pw_max_cents','pay_face_threshold_cents','wallet_large_verify_cents','custom_id_cooldown_days']);
const PAY_KEYS = new Set(['pay_no_pw_max_cents','pay_face_threshold_cents','wallet_large_verify_cents','custom_id_cooldown_days']);
const { isOwner } = require('../middleware/admin-auth');

router.get('/versions', (req, res) => {
  const key = String(req.query.key || '');
  const rows = cfg.listVersions(key || null, Math.min(200, Number(req.query.limit) || 50));
  // 非站长只看白名单键版本，敏感值脱敏
  ok(res, rows.filter(r => isOwner(req.admin) || ALLOWED_KEYS.has(r.key))
    .map(r => BLOCKED_KEYS.test(r.key) ? { ...r, old_value: '***', new_value: '***' } : r));
});
router.post('/set', (req, res) => {
  const key = String((req.body || {}).key || '').trim();
  const value = (req.body || {}).value;
  if (!key || value === undefined) return res.status(400).json({ code: 400, msg: 'key/value 必填' });
  if (BLOCKED_KEYS.test(key) || (!ALLOWED_KEYS.has(key) && !isOwner(req.admin)))
    return res.status(403).json({ code: 403, msg: '该配置项不在通用写入白名单，请走专用管理入口' });
  if (PAY_KEYS.has(key) && !isOwner(req.admin) && !hasPerm(req.admin, 'wallet'))
    return res.status(403).json({ code: 403, msg: '支付分档配置需钱包权限' });
  // 支付分档键走通用写入也必须过同一校验，防误填天文数字变全站免密/门槛失效
  // （专用入口 POST /admin/api/pay-auth-settings 另查免密<人脸门槛的跨键关系）
  const PAY_KEY_RANGES = { pay_no_pw_max_cents: [0, 1000000], pay_face_threshold_cents: [100, 100000000], wallet_large_verify_cents: [100, 100000000] };
  if (PAY_KEY_RANGES[key]) {
    const [lo, hi] = PAY_KEY_RANGES[key];
    const n = Number(value);
    if (!Number.isInteger(n) || n < lo || n > hi) return res.status(400).json({ code: 400, msg: key + ' 必须是 ' + lo + '–' + hi + ' 的整数（分）' });
  }
  const vid = cfg.setSetting(key, String(value), req.admin.id, (req.body || {}).note || 'config-center');
  ok(res, { version_id: vid, key, value: String(value) });
});
router.post('/rollback', (req, res) => {
  const id = Number((req.body || {}).versionId);
  if (!id) return res.status(400).json({ code: 400, msg: 'versionId 必填' });
  const db2 = require('../db');
  const vrow = db2.prepare('SELECT key FROM config_versions WHERE id=?').get(id);
  if (!vrow) return res.status(404).json({ code: 404, msg: '版本不存在' });
  if (BLOCKED_KEYS.test(vrow.key) || (!ALLOWED_KEYS.has(vrow.key) && !isOwner(req.admin)))
    return res.status(403).json({ code: 403, msg: '该配置项禁止通用回滚，请走专用入口' });
  const r = cfg.rollback(id, req.admin.id);
  if (r.error) return res.status(404).json({ code: 404, msg: r.error });
  ok(res, r);
});

module.exports = router;
