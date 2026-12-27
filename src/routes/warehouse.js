/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.14.2) 中奖仓库 + 兑换码接口
 * 用户：GET /api/warehouse/list；POST /api/warehouse/:id/claim（领取到账）
 *       POST /api/warehouse/:id/use（生成个人兑换码）；POST /api/warehouse/redeem（输码核销）
 * 后台：/admin/api/redeem-codes CRUD + 批量生成 + 核销记录（Web 后台与管理 APK 共用） */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const pw = require('../utils/prize-warehouse');

const userRouter = express.Router();
const adminRouter = express.Router();
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const err = (res, status, msg, extra) => res.status(status).json({ code: status, msg, ...(extra || {}) });
const S = (v, n = 200) => String(v == null ? '' : v).trim().slice(0, n);
const I = (v, lo, hi, dflt) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };

function withTxn(fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

/* ---------- 用户端 ---------- */
userRouter.get('/warehouse/list', auth, (req, res) => {
  pw.refreshExpired(req.userId);
  const status = S(req.query.status, 20);
  const rows = status
    ? db.prepare('SELECT * FROM prize_warehouse WHERE user_id=? AND status=? ORDER BY id DESC LIMIT 200').all(req.userId, status)
    : db.prepare('SELECT * FROM prize_warehouse WHERE user_id=? ORDER BY id DESC LIMIT 200').all(req.userId);
  const counts = {};
  for (const r of db.prepare('SELECT status, COUNT(*) c FROM prize_warehouse WHERE user_id=? GROUP BY status').all(req.userId)) counts[r.status] = r.c;
  ok(res, { list: rows.map(pw.itemOut), counts });
});

/* 领取：未领取 -> 发放奖励 -> 已领取（条件更新防并发重复领） */
userRouter.post('/warehouse/:id/claim', auth, (req, res) => {
  try {
    const out = withTxn(() => {
      pw.refreshExpired(req.userId);
      const item = db.prepare('SELECT * FROM prize_warehouse WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId);
      if (!item) { const e = new Error('奖品不存在'); e.status = 404; throw e; }
      if (item.status === 'expired') { const e = new Error('该奖品已过期'); e.status = 400; throw e; }
      if (item.status !== 'unclaimed') { const e = new Error('该奖品已' + (item.status === 'used' ? '使用' : '领取') + '，不能重复领取'); e.status = 400; throw e; }
      /* 双领互斥：已生成兑换码的奖品直接领取时，同一事务内停用该兑换码，
         杜绝「先生成码 -> 领取到账 -> 再输码核销」的双份发放。 */
      if (item.redeem_code_id) {
        const c = db.prepare('SELECT * FROM redeem_codes WHERE id=?').get(item.redeem_code_id);
        if (c && c.used_count > 0) { const e = new Error('该奖品已通过兑换码使用，不能再领取'); e.status = 400; throw e; }
        if (c) db.prepare('UPDATE redeem_codes SET enabled=0 WHERE id=?').run(c.id);
      }
      const upd = db.prepare("UPDATE prize_warehouse SET status='claimed', claimed_at=? WHERE id=? AND status='unclaimed'")
        .run(Date.now(), item.id);
      if (!upd.changes) { const e = new Error('该奖品已被领取'); e.status = 409; throw e; }
      const grant = pw.grantReward(req.userId, item.reward_type, item.amount, item.label);
      pw.audit('user', req.userId, 'warehouse_claim', 0, item.id, { label: item.label, type: item.reward_type, amount: item.amount }, req.ip);
      const row = db.prepare('SELECT * FROM prize_warehouse WHERE id=?').get(item.id);
      return { item: pw.itemOut(row), grant };
    });
    ok(res, out);
  } catch (e) { err(res, e.status || 500, e.message); }
});

/* 立即使用：生成（或复用）个人兑换码，核销时才发放；已生成未核销可重复查看同一码 */
userRouter.post('/warehouse/:id/use', auth, (req, res) => {
  try {
    const out = withTxn(() => {
      pw.refreshExpired(req.userId);
      const item = db.prepare('SELECT * FROM prize_warehouse WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId);
      if (!item) { const e = new Error('奖品不存在'); e.status = 404; throw e; }
      if (item.status === 'expired') { const e = new Error('该奖品已过期'); e.status = 400; throw e; }
      if (item.status === 'claimed') { const e = new Error('该奖品已领取到账，无需再用兑换码'); e.status = 400; throw e; }
      if (item.status === 'used') { const e = new Error('该奖品已使用'); e.status = 400; throw e; }
      if (item.status !== 'unclaimed') { const e = new Error('该奖品状态不允许生成兑换码'); e.status = 400; throw e; }
      if (item.redeem_code_id) {
        const c = db.prepare('SELECT * FROM redeem_codes WHERE id=?').get(item.redeem_code_id);
        if (c && c.enabled && c.used_count < c.total_limit) return { code: c.code, item: pw.itemOut(item), reused: true };
      }
      const created = pw.createCode({ label: item.label, reward_type: item.reward_type, amount: item.amount,
        total_limit: 1, per_user_limit: 1, expires_at: item.expires_at || 0,
        source: 'warehouse', warehouse_id: item.id, owner_user_id: req.userId, created_by: req.userId });
      db.prepare('UPDATE prize_warehouse SET redeem_code_id=? WHERE id=?').run(created.id, item.id);
      pw.audit('user', req.userId, 'warehouse_use_code', created.id, item.id, { label: item.label }, req.ip);
      return { code: created.code, item: pw.itemOut(db.prepare('SELECT * FROM prize_warehouse WHERE id=?').get(item.id)) };
    });
    ok(res, out);
  } catch (e) { err(res, e.status || 500, e.message); }
});

/* 输码核销：防伪造/过期/停用/超限/重复，条件扣减 used_count */
const redeemHits = new Map();
userRouter.post('/warehouse/redeem', auth, (req, res) => {
  const gate = require('./fix1278').redeemGate(req); // v1.23.47 连错5次强制滑块
  if (gate) return res.status(429).json(gate);
  const code = S((req.body || {}).code, 40).toUpperCase().replace(/\s+/g, '');
  if (!code) return err(res, 400, '请输入兑换码');
  const now = Date.now();
  const hits = (redeemHits.get(req.userId) || []).filter(t => now - t < 60000);
  if (hits.length >= 10) return err(res, 400, '兑换尝试太频繁，请 1 分钟后再试');
  hits.push(now); redeemHits.set(req.userId, hits);
  try {
    const out = withTxn(() => {
      const c = db.prepare('SELECT * FROM redeem_codes WHERE code=?').get(code);
      if (!c) { pw.audit('user', req.userId, 'redeem_invalid', 0, 0, { code }, req.ip); const e = new Error('兑换码无效，请检查后重试'); e.status = 400; throw e; }
      if (!c.enabled) { const e = new Error('该兑换码已被停用'); e.status = 400; throw e; }
      if (c.expires_at && c.expires_at < now) { const e = new Error('该兑换码已过期'); e.status = 400; throw e; }
      if (c.owner_user_id && c.owner_user_id !== req.userId) { const e = new Error('该兑换码不属于你的账号'); e.status = 403; throw e; }
      const mine = db.prepare('SELECT COUNT(*) c FROM redeem_records WHERE code_id=? AND user_id=?').get(c.id, req.userId).c;
      if (mine >= c.per_user_limit) { const e = new Error('你已兑换过该兑换码，不能重复核销'); e.status = 400; throw e; }
      const upd = db.prepare('UPDATE redeem_codes SET used_count=used_count+1 WHERE id=? AND enabled=1 AND used_count<total_limit').run(c.id);
      if (!upd.changes) { const e = new Error('该兑换码已被兑换完'); e.status = 400; throw e; }
      /* 双领互斥（核销侧）：仓库奖品必须原子认领 unclaimed->used 成功才发放；
         已领取到账/已使用/不属于本人的奖品一律拒绝，整笔事务回滚（含 used_count）。 */
      let item = null;
      if (c.warehouse_id) {
        const claim = db.prepare("UPDATE prize_warehouse SET status='used', used_at=? WHERE id=? AND user_id=? AND status='unclaimed'")
          .run(now, c.warehouse_id, req.userId);
        if (!claim.changes) { const e = new Error('该奖品已领取或已使用，不能再用兑换码重复核销'); e.status = 400; throw e; }
        const row = db.prepare('SELECT * FROM prize_warehouse WHERE id=?').get(c.warehouse_id);
        if (row) item = pw.itemOut(row);
      }
      const grant = pw.grantReward(req.userId, c.reward_type, c.amount, c.label);
      db.prepare('INSERT INTO redeem_records(code_id, user_id, reward_type, amount, created_at) VALUES (?,?,?,?,?)')
        .run(c.id, req.userId, c.reward_type, c.amount, now);
      pw.audit('user', req.userId, 'redeem_ok', c.id, c.warehouse_id, { label: c.label, type: c.reward_type, amount: c.amount }, req.ip);
      return { label: c.label, reward_type: c.reward_type, amount: c.amount, grant, item };
    });
    require('./fix1278').redeemNote(req, true);
    ok(res, out);
  } catch (e) { if ((e.status || 500) < 500) require('./fix1278').redeemNote(req, false); err(res, e.status || 500, e.message); }
});

/* ---------- 后台 ---------- */
function adminGuard(write) {
  return (req, res, next) => {
    if (!req.admin) return err(res, 401, '未登录后台');
    if (isOwner(req.admin)) return next();
    if (write) { if (hasPerm(req.admin, 'wallet')) return next(); return err(res, 403, permDeniedMsg('wallet')); }
    if (hasPerm(req.admin, 'wallet')) return next();
    return err(res, 403, permDeniedMsg('content'));
  };
}
adminRouter.use(['/redeem-codes', '/redeem-records'], adminAuth);
adminRouter.get('/redeem-codes', adminGuard(false), (req, res) => {
  const q = S(req.query.q, 60);
  const page = I(req.query.page, 1, 100000, 1), size = I(req.query.size, 1, 100, 20);
  const qEsc = q.replace(/[\\%_]/g, ch => '\\' + ch);
  const where = q ? "WHERE code LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\'" : '';
  const args = q ? ['%' + qEsc + '%', '%' + qEsc + '%'] : [];
  const total = db.prepare('SELECT COUNT(*) c FROM redeem_codes ' + where).get(...args).c;
  const list = db.prepare('SELECT * FROM redeem_codes ' + where + ' ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(...args, size, (page - 1) * size);
  const stats = {
    total: db.prepare('SELECT COUNT(*) c FROM redeem_codes').get().c,
    used: db.prepare('SELECT COALESCE(SUM(used_count),0) s FROM redeem_codes').get().s,
    records: db.prepare('SELECT COUNT(*) c FROM redeem_records').get().c,
    warehouse_unclaimed: db.prepare("SELECT COUNT(*) c FROM prize_warehouse WHERE status='unclaimed'").get().c,
  };
  ok(res, { list: list.map(c => ({ ...c, code: isOwner(req.admin) ? c.code : String(c.code || '').slice(0, 4) + '****' })), total, page, size, stats }); // 明文码仅站长可见
});
function sanitizeCodeBody(b) {
  const type = pw.REWARD_TYPES.includes(b.reward_type) ? b.reward_type : null;
  if (!type) return null;
  return { label: S(b.label, 80), reward_type: type, amount: I(b.amount, 0, 100000000, 0),
    total_limit: I(b.total_limit, 1, 100000, 1), per_user_limit: I(b.per_user_limit, 1, 1000, 1),
    enabled: b.enabled === undefined ? 1 : (b.enabled ? 1 : 0),
    expires_at: I(b.expires_at, 0, 9999999999999, 0) };
}
adminRouter.post('/redeem-codes', adminGuard(true), (req, res) => {
  const b = req.body || {};
  const clean = sanitizeCodeBody(b);
  if (!clean) return err(res, 400, '奖励类型不合法（' + pw.REWARD_TYPES.join('/') + '）');
  const count = I(b.count, 1, 500, 1);
  const custom = S(b.code, 40).toUpperCase();
  if (custom && count > 1) return err(res, 400, '指定兑换码只能生成 1 个');
  try {
    const created = withTxn(() => {
      const out = [];
      for (let i = 0; i < count; i++) out.push(pw.createCode({ ...clean, code: custom || undefined, source: 'admin', created_by: req.admin.id }));
      return out;
    });
    pw.audit('admin', req.admin.id, 'redeem_code_create', created[0].id, 0, { count, ...clean }, req.ip);
    ok(res, { created, count });
  } catch (e) { err(res, 400, /UNIQUE/.test(e.message) ? '兑换码已存在，换一个' : e.message); }
});
adminRouter.put('/redeem-codes/:id', adminGuard(true), (req, res) => {
  const c = db.prepare('SELECT * FROM redeem_codes WHERE id=?').get(Number(req.params.id));
  if (!c) return err(res, 404, '兑换码不存在');
  const b = req.body || {};
  const next = {
    label: b.label === undefined ? c.label : S(b.label, 80),
    total_limit: b.total_limit === undefined ? c.total_limit : I(b.total_limit, 1, 100000, c.total_limit),
    per_user_limit: b.per_user_limit === undefined ? c.per_user_limit : I(b.per_user_limit, 1, 1000, c.per_user_limit),
    enabled: b.enabled === undefined ? c.enabled : (b.enabled ? 1 : 0),
    expires_at: b.expires_at === undefined ? c.expires_at : I(b.expires_at, 0, 9999999999999, c.expires_at),
  };
  db.prepare('UPDATE redeem_codes SET label=?, total_limit=?, per_user_limit=?, enabled=?, expires_at=? WHERE id=?')
    .run(next.label, next.total_limit, next.per_user_limit, next.enabled, next.expires_at, c.id);
  pw.audit('admin', req.admin.id, 'redeem_code_update', c.id, 0, next, req.ip);
  ok(res, db.prepare('SELECT * FROM redeem_codes WHERE id=?').get(c.id));
});
adminRouter.delete('/redeem-codes/:id', adminGuard(true), (req, res) => {
  const c = db.prepare('SELECT * FROM redeem_codes WHERE id=?').get(Number(req.params.id));
  if (!c) return err(res, 404, '兑换码不存在');
  db.prepare('DELETE FROM redeem_codes WHERE id=?').run(c.id);
  pw.audit('admin', req.admin.id, 'redeem_code_delete', c.id, 0, { code: c.code }, req.ip);
  ok(res, { deleted: true });
});
adminRouter.get('/redeem-codes/:id/records', adminGuard(false), (req, res) => {
  const list = db.prepare(`SELECT r.*, u.account, u.username FROM redeem_records r
    LEFT JOIN users u ON u.id=r.user_id WHERE r.code_id=? ORDER BY r.id DESC LIMIT 100`).all(Number(req.params.id));
  ok(res, { list });
});
adminRouter.get('/redeem-records', adminGuard(false), (req, res) => {
  const list = db.prepare(`SELECT r.*, c.code, c.label, u.account, u.username FROM redeem_records r
    LEFT JOIN redeem_codes c ON c.id=r.code_id LEFT JOIN users u ON u.id=r.user_id
    ORDER BY r.id DESC LIMIT 100`).all();
  ok(res, { list });
});

module.exports = { userRouter, adminRouter };
