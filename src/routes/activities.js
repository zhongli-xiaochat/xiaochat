/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 灵动通知条接口（管理后台）：POST 创建 / PATCH 更新 / POST resolve 结束 / GET active 全量对齐 / GET stream SSE。
const express = require('express');
const db = require('../db');
const { adminAuth, requirePerm, verifyAdminToken, isOwner, hasPerm } = require('../middleware/admin-auth');
const act = require('../utils/activities');
const router = express.Router();

const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const TYPES = ['upload', 'lottery', 'batch', 'message', 'sync', 'report', 'backup', 'system'];

// 灵动通知条开关是全站站点设置：读可任意管理员，写须 system 权限（站长恒放行）
router.get('/settings', adminAuth, (req, res) => ok(res, { enabled: act.enabled() }));
router.post('/settings', adminAuth, requirePerm('system'), (req, res) => {
  act.setEnabled(!!(req.body && req.body.enabled));
  ok(res, { enabled: act.enabled() });
});

// 创建活动（归属 = 当前管理员；同人同 type 旧活动自动 canceled）
router.post('/', adminAuth, (req, res) => {
  const b = req.body || {};
  const type = TYPES.includes(b.type) ? b.type : 'batch';
  const a = act.create({
    id: typeof b.id === 'string' && b.id ? b.id.slice(0, 64) : undefined,
    user_id: req.admin.id,
    type,
    title: b.title || '', subtitle: b.subtitle || '',
    progress: b.progress !== undefined ? Number(b.progress) : -1,
    priority: b.priority !== undefined ? Number(b.priority) : 50,
    ttl_ms: b.ttl_ms !== undefined ? Number(b.ttl_ms) : 0,
    payload: (b.payload && typeof b.payload === 'object') ? b.payload : {},
  });
  ok(res, a);
});

// 更新进度/文案（只能动自己或全局的活动）
router.patch('/:id', adminAuth, (req, res) => {
  const cur = act.get(req.params.id);
  if (!cur) return res.status(404).json({ code: 404, msg: '活动不存在' });
  if (cur.user_id != null && cur.user_id !== req.admin.id) return res.status(403).json({ code: 403, msg: '不能修改他人的活动' });
  if (cur.user_id == null && !isOwner(req.admin) && !hasPerm(req.admin, 'system')) return res.status(403).json({ code: 403, msg: '全局活动仅站长或有系统权限的管理员可修改' });
  const a = act.update(req.params.id, req.body || {});
  if (!a) return res.status(409).json({ code: 409, msg: '活动已结束' });
  ok(res, a);
});

// 结束活动：success / error / cancel
router.post('/:id/resolve', adminAuth, (req, res) => {
  const cur = act.get(req.params.id);
  if (!cur) return res.status(404).json({ code: 404, msg: '活动不存在' });
  if (cur.user_id != null && cur.user_id !== req.admin.id) return res.status(403).json({ code: 403, msg: '不能结束他人的活动' });
  if (cur.user_id == null && !isOwner(req.admin) && !hasPerm(req.admin, 'system')) return res.status(403).json({ code: 403, msg: '全局活动仅站长或有系统权限的管理员可结束' });
  ok(res, act.resolve(req.params.id, (req.body && req.body.state) || 'success'));
});

// 刷新后全量对齐：当前未结束活动
router.get('/', adminAuth, (req, res) => {
  if ((req.query.state || 'active') !== 'active') return ok(res, act.listActive(req.admin.id));
  ok(res, act.listActive(req.admin.id));
});

/* (R1) SSE 一次性票据：EventSource 不能带 Authorization 头，旧版把 12h 管理员 JWT 拼进 URL（进日志/历史）。
   改为先用请求头鉴权换 60 秒单次 ticket，URL 里只出现 ticket。?t= JWT 兼容保留一个版本周期。 */
const streamTickets = new Map();
router.post('/stream-ticket', adminAuth, (req, res) => {
  const t = require('crypto').randomBytes(24).toString('base64url');
  streamTickets.set(t, { uid: req.admin.id, exp: Date.now() + 60000 });
  ok(res, { ticket: t, expiresIn: 60 });
});
setInterval(() => { const n = Date.now(); for (const [k, v] of streamTickets) if (v.exp < n) streamTickets.delete(k); }, 60000).unref();

// SSE 长连接（校验规则与 adminAuth 一致）
router.get('/stream', (req, res) => {
  let admin = null;
  const tk = String(req.query.ticket || '');
  if (tk && streamTickets.has(tk)) {
    const rec = streamTickets.get(tk); streamTickets.delete(tk);
    if (rec.exp >= Date.now()) {
      const user = db.prepare('SELECT * FROM users WHERE id=?').get(rec.uid);
      const { isAdminUser } = require('../middleware/admin-auth');
      if (user && isAdminUser(user) && user.status === 'active') admin = user;
    }
  }
  // 旧 ?t= 通道与 adminAuth 同口径：必须是 aud=xiaochat-admin 的后台令牌且 tv/状态有效，用户令牌不认
  if (!admin && req.query.t) {
    const v = verifyAdminToken(String(req.query.t));
    if (!v.error) admin = v.user;
  }
  if (!admin) return res.status(401).json({ code: 401, msg: '鉴权失败' });
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  if (res.socket) { try { res.socket.setNoDelay(true); res.socket.setTimeout(0); } catch {} }
  res.write(': connected\n\n');
  act.subscribe(admin.id, res);
  /* (37·J6) 心跳 20s 一次（< 常见反代 30–60s 空闲超时），注释行保活不触发客户端 onmessage */
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 20000);
  req.on('close', () => { clearInterval(ping); act.unsubscribe(admin.id, res); });
});

module.exports = router;
/* 源流有记：开源赠人，留名是礼，冒名是盗。 */
