/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.2 后台站长消息中心：用户申请/权限/意见/bug 实时推送、红点、列表处理。
   数据复用 feedbacks 工单表（category 区分），不建第二套；SSE 实时推后台，处理留状态。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, verifyAdminToken, isOwner, hasPerm } = require('../middleware/admin-auth');
for (const [col, def] of [['category', "TEXT DEFAULT 'opinion'"], ['title', "TEXT DEFAULT ''"], ['reply', "TEXT DEFAULT ''"], ['replied_at', 'INTEGER DEFAULT 0'], ['read_at', 'INTEGER DEFAULT 0']]) {
  try { db.exec(`ALTER TABLE feedbacks ADD COLUMN ${col} ${def}`); } catch {}
}
const CATS = { apply: '用户申请', permission: '权限申请', opinion: '意见反馈', bug: 'Bug 上报', support: '客服工单' };
const clients = new Set();
function pushEvent(data) {
  const line = 'data: ' + JSON.stringify(data) + '\n\n';
  for (const res of clients) { try { res.write(line); } catch { clients.delete(res); } }
}
function unreadCount() {
  try { return db.prepare("SELECT COUNT(*) c FROM feedbacks WHERE status IN ('submitted','open') AND COALESCE(read_at,0)=0").get().c; } catch { return 0; }
}
const userRouter = express.Router();
userRouter.post('/owner-inbox/submit', auth, (req, res) => {
  const b = req.body || {};
  const category = CATS[b.category] ? b.category : 'opinion';
  const title = String(b.title || CATS[category]).slice(0, 80);
  const content = String(b.content || '').trim().slice(0, 2000);
  if (!content) return res.status(400).json({ msg: '内容不能为空' });
  const info = db.prepare("INSERT INTO feedbacks(user_id,content,status,category,title,created_at) VALUES (?,?, 'submitted',?,?,?)")
    .run(req.userId, content, category, title, Date.now());
  const id = Number(info.lastInsertRowid);
  try {
    const u = db.prepare('SELECT username,account FROM users WHERE id=?').get(req.userId) || {};
    require('../utils/activities').notifyGlobal({ type: 'message', title: '站长消息中心 · ' + CATS[category], subtitle: `${u.username || u.account || req.userId}：${title}`, priority: 40, payload: { tab: 'ownerInbox' } });
  } catch {}
  pushEvent({ type: 'new', id, category, title, unread: unreadCount(), at: Date.now() });
  res.json({ ok: true, id });
});
userRouter.get('/owner-inbox/mine', auth, (req, res) => {
  res.json({ items: db.prepare('SELECT id,category,title,content,status,reply,created_at,replied_at FROM feedbacks WHERE user_id=? ORDER BY id DESC LIMIT 50').all(req.userId) });
});

const adminRouter = express.Router();
adminRouter.get('/stream', (req, res) => {
  const v = verifyAdminToken(String(req.query.token || ''));
  if (v.error || !v.user) return res.status(401).json({ msg: v.error || '未登录' });
  if (!isOwner(v.user) && !hasPerm(v.user, 'content')) return res.status(403).json({ msg: '权限不足' });
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.write('data: ' + JSON.stringify({ type: 'hello', unread: unreadCount() }) + '\n\n');
  clients.add(res);
  const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch {} }, 25000);
  req.on('close', () => { clearInterval(hb); clients.delete(res); });
});
adminRouter.use(adminAuth);
adminRouter.get('/state', (req, res) => {
  const cat = CATS[req.query.category] ? req.query.category : '';
  const rows = db.prepare(`SELECT f.*,u.username,u.account FROM feedbacks f LEFT JOIN users u ON u.id=f.user_id
    ${cat ? 'WHERE f.category=?' : ''} ORDER BY (f.status IN ('submitted','open')) DESC, f.id DESC LIMIT 200`).all(...(cat ? [cat] : []));
  const byCat = {};
  for (const k of Object.keys(CATS)) byCat[k] = db.prepare("SELECT COUNT(*) c FROM feedbacks WHERE category=? AND status IN ('submitted','open')").get(k).c;
  res.json({ code: 0, data: { items: rows, unread: unreadCount(), by_category: byCat, categories: CATS } });
});
adminRouter.post('/:id/handle', (req, res) => {
  const f = db.prepare('SELECT * FROM feedbacks WHERE id=?').get(+req.params.id);
  if (!f) return res.status(404).json({ code: 404, msg: '消息不存在' });
  const b = req.body || {};
  if (b.action === 'read') db.prepare('UPDATE feedbacks SET read_at=? WHERE id=?').run(Date.now(), f.id);
  else if (b.action === 'resolve') db.prepare("UPDATE feedbacks SET status='resolved',read_at=? WHERE id=?").run(Date.now(), f.id);
  else if (b.action === 'reply') {
    const reply = String(b.reply || '').trim().slice(0, 2000);
    if (!reply) return res.status(400).json({ code: 400, msg: '回复不能为空' });
    db.prepare("UPDATE feedbacks SET reply=?,replied_at=?,status='replied',read_at=? WHERE id=?").run(reply, Date.now(), Date.now(), f.id);
    try { db.prepare('INSERT INTO feedback_replies(feedback_id,author,user_id,content,created_at) VALUES (?,\'official\',?,?,?)').run(f.id, req.admin.id, reply, Date.now()) /* fix1298 列名对齐features3建表 */; } catch {}
  } else return res.status(400).json({ code: 400, msg: 'action 只能 read/resolve/reply' });
  pushEvent({ type: 'handled', id: f.id, unread: unreadCount(), at: Date.now() });
  res.json({ code: 0, data: { ok: true, unread: unreadCount() } });
});
module.exports = { userRouter, adminRouter, unreadCount };
