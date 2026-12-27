/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (38·W) 匿名提问（对标 QQ 匿名提问，与匿名聊天无关）：
 * - asker_id 只存服务端供风控追溯；任何用户侧响应/卡片/动态都不含 asker 身份字段；
 * - 提问卡与回复卡经专用系统账号「匿名提问」投递到私聊，发送者身份结构性不可见；
 * - 公开回答生成特殊动态（moments.anon_q_id/anon_q_text 标记），问题只以文本行出现；
 * - 风控：敏感词（复用 ai-core checkInput 的 ai_blacklist）、拉黑双向拦截、
 *   限流 3 条/分钟 + 30 条/天（按 asker 计，超限给明确文案）；
 * - 管理员追溯走 adminAuth + 审计日志，不在用户侧暴露。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');

const router = express.Router();
router.use(auth);

db.exec(`CREATE TABLE IF NOT EXISTS anon_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, asker_id INTEGER NOT NULL, target_id INTEGER NOT NULL,
  content TEXT DEFAULT '', allow_public INTEGER DEFAULT 1, status TEXT DEFAULT 'pending',
  answer_text TEXT DEFAULT '', answer_public INTEGER DEFAULT 0, moment_id INTEGER DEFAULT 0,
  created_at INTEGER DEFAULT 0, answered_at INTEGER DEFAULT 0
)`);
try { db.exec('ALTER TABLE users ADD COLUMN anon_qa_allowed INTEGER DEFAULT 1'); } catch {}
try { db.exec('ALTER TABLE moments ADD COLUMN anon_q_id INTEGER DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE moments ADD COLUMN anon_q_text TEXT DEFAULT \'\''); } catch {}

/* 专用系统投递账号：status='system' 不能登录（登录流只放行 active），密码为随机哈希占位 */
function sysUser() {
  let u = db.prepare("SELECT id FROM users WHERE account='__anon_qa__'").get();
  if (u) return u.id;
  const crypto = require('crypto');
  const bcrypt = require('bcryptjs');
  const info = db.prepare("INSERT INTO users (account, password_hash, username, status, created_at) VALUES ('__anon_qa__', ?, '匿名提问', 'system', ?)")
    .run(bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10), Date.now());
  return Number(info.lastInsertRowid);
}
function deliverCard(toUid, type, extra, content) {
  const sid = sysUser();
  const info = db.prepare('INSERT INTO messages (from_id, to_id, type, content, extra, created_at) VALUES (?,?,?,?,?,?)')
    .run(sid, toUid, type, content || '', JSON.stringify(extra || {}), Date.now());
  const msgId = Number(info.lastInsertRowid);
  try {
    const io = require('../utils/io').getIo();
    if (io) io.to('room:user:' + toUid).emit('message:new', { id: msgId, from_id: sid, to_id: toUid, type, content: content || '', extra: extra || {}, created_at: Date.now(), peer_id: sid });
  } catch {}
  return msgId;
}
function cardMsgOf(qid, toUid) {
  return db.prepare("SELECT id, extra FROM messages WHERE to_id=? AND type IN ('anon_qa','anon_qa_answer') AND json_extract(extra, '$.question_id')=? ORDER BY id DESC LIMIT 1").get(toUid, qid);
}
function setCardStatus(qid, toUid, status) {
  const m = cardMsgOf(qid, toUid);
  if (!m) return;
  let ex = {}; try { ex = JSON.parse(m.extra || '{}'); } catch {}
  ex.status = status;
  db.prepare('UPDATE messages SET extra=? WHERE id=?').run(JSON.stringify(ex), m.id);
}
function isBlockedBetween(a, b) {
  return !!db.prepare('SELECT id FROM blocked WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)').get(a, b, b, a);
}
/* 用户侧视图：白名单字段，结构性不含 asker */
function pubView(q, viewerId) {
  return {
    id: q.id, content: q.content, allow_public: !!q.allow_public, status: q.status,
    answer_text: q.answer_text || '', answer_public: !!q.answer_public, moment_id: q.moment_id || 0,
    is_mine_target: q.target_id === viewerId, is_mine_ask: q.asker_id === viewerId,
    target_id: q.target_id, created_at: q.created_at, answered_at: q.answered_at || 0,
  };
}

/* ---------------- 发起 ---------------- */
router.post('/ask', (req, res) => {
  const targetId = Number(req.body.target_id) || 0;
  const content = String(req.body.content || '').trim().slice(0, 120);
  const allowPublic = req.body.allow_public === false ? 0 : 1;
  if (!targetId || targetId === req.userId) return res.status(400).json({ msg: '不能向自己提问' });
  if (!content) return res.status(400).json({ msg: '请输入问题内容' });
  const t = db.prepare('SELECT id, anon_qa_allowed FROM users WHERE id=?').get(targetId);
  if (!t) return res.status(404).json({ msg: '用户不存在' });
  if (t.anon_qa_allowed === 0) return res.status(403).json({ code: 'ANON_OFF', msg: '对方已关闭匿名提问' });
  if (isBlockedBetween(req.userId, targetId)) return res.status(403).json({ msg: '无法向对方发送匿名提问' });
  const core = require('../utils/ai-core');
  const chk = core.checkInput(content);
  if (chk.blocked) return res.status(400).json({ code: 'SENSITIVE', msg: '该内容无法发送' });
  const now = Date.now();
  const cMin = db.prepare('SELECT COUNT(*) c FROM anon_questions WHERE asker_id=? AND created_at>?').get(req.userId, now - 60000).c;
  if (cMin >= 3) return res.status(429).json({ code: 'RATE', msg: '发送太快，请稍后再试' });
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const cDay = db.prepare('SELECT COUNT(*) c FROM anon_questions WHERE asker_id=? AND created_at>=?').get(req.userId, dayStart.getTime()).c;
  if (cDay >= 30) return res.status(429).json({ code: 'RATE', msg: '今天的匿名提问已达上限（30 条），明天再来' });
  const info = db.prepare('INSERT INTO anon_questions (asker_id, target_id, content, allow_public, status, created_at) VALUES (?,?,?,?,\'pending\',?)')
    .run(req.userId, targetId, content, allowPublic, now);
  const qid = Number(info.lastInsertRowid);
  deliverCard(targetId, 'anon_qa', { question_id: qid, status: 'pending', allow_public: !!allowPublic }, content);
  res.json({ ok: true, id: qid });
});

/* ---------------- 接收列表 / 我发出的 ---------------- */
router.get('/received', (req, res) => {
  const rows = db.prepare("SELECT * FROM anon_questions WHERE target_id=? AND status<>'deleted' ORDER BY (status='pending') DESC, id DESC LIMIT 100").all(req.userId);
  res.json({ items: rows.map(q => pubView(q, req.userId)) });
});
router.get('/sent', (req, res) => {
  const rows = db.prepare("SELECT * FROM anon_questions WHERE asker_id=? AND status<>'deleted' ORDER BY id DESC LIMIT 100").all(req.userId);
  res.json({ items: rows.map(q => pubView(q, req.userId)) });
});
router.get('/unread', (req, res) => {
  const c = db.prepare("SELECT COUNT(*) c FROM anon_questions WHERE target_id=? AND status='pending'").get(req.userId).c;
  res.json({ pending: c });
});

/* ---------------- 回答 / 忽略 / 删除 ---------------- */
router.post('/:id/answer', (req, res) => {
  const q = db.prepare('SELECT * FROM anon_questions WHERE id=?').get(Number(req.params.id));
  if (!q || q.target_id !== req.userId) return res.status(404).json({ msg: '提问不存在' });
  if (q.status === 'deleted') return res.status(400).json({ msg: '这条提问已删除' });
  const answer = String(req.body.answer_text || '').trim().slice(0, 1000);
  if (!answer) return res.status(400).json({ msg: '请输入回答内容' });
  const core = require('../utils/ai-core');
  if (core.checkInput(answer).blocked) return res.status(400).json({ code: 'SENSITIVE', msg: '该内容无法发送' });
  const wantPublic = !!req.body.public;
  if (wantPublic && !q.allow_public) return res.status(400).json({ code: 'PUBLIC_NOT_ALLOWED', msg: '提问者未允许公开展示这条回答' });
  let momentId = 0;
  if (wantPublic) {
    const info = db.prepare(`INSERT INTO moments (user_id, content, title, tags, images, videos, visibility, anonymous, created_at, anon_q_id, anon_q_text)
      VALUES (?,?, '', '[]', '[]', '[]', 'public', 0, ?, ?, ?)`)
      .run(req.userId, answer, Date.now(), q.id, q.content);
    momentId = Number(info.lastInsertRowid);
  } else {
    deliverCard(q.asker_id, 'anon_qa_answer', { question_id: q.id, status: 'answered', question: q.content }, answer);
  }
  db.prepare("UPDATE anon_questions SET status='answered', answer_text=?, answer_public=?, moment_id=?, answered_at=? WHERE id=?")
    .run(answer, wantPublic ? 1 : 0, momentId, Date.now(), q.id);
  setCardStatus(q.id, q.target_id, 'answered');
  if (wantPublic) {
    // 公开回答通知提问者（Push/灵动岛走 activities；被忽略永不通知是另一条路径）
    try { require('../utils/activities').create({ user_id: q.asker_id, type: 'anon_qa_public', title: '你的匿名提问被公开回答了', subtitle: q.content.slice(0, 40), priority: 20, payload: { moment_id: momentId } }); } catch {}
  }
  res.json({ ok: true, moment_id: momentId, public: wantPublic });
});
router.post('/:id/ignore', (req, res) => {
  const q = db.prepare('SELECT * FROM anon_questions WHERE id=?').get(Number(req.params.id));
  if (!q || q.target_id !== req.userId) return res.status(404).json({ msg: '提问不存在' });
  db.prepare("UPDATE anon_questions SET status='ignored' WHERE id=? AND status='pending'").run(q.id);
  setCardStatus(q.id, q.target_id, 'ignored'); // 卡片在聊天里收起；不通知提问者（规格 W4/W6）
  res.json({ ok: true });
});
router.delete('/:id', (req, res) => {
  const q = db.prepare('SELECT * FROM anon_questions WHERE id=?').get(Number(req.params.id));
  if (!q || (q.target_id !== req.userId && q.asker_id !== req.userId)) return res.status(404).json({ msg: '提问不存在' });
  db.prepare("UPDATE anon_questions SET status='deleted' WHERE id=?").run(q.id);
  res.json({ ok: true });
});

/* ---------------- 开关（与设置页同源） ---------------- */
router.get('/settings', (req, res) => {
  const u = db.prepare('SELECT anon_qa_allowed FROM users WHERE id=?').get(req.userId);
  res.json({ allowed: !u || u.anon_qa_allowed !== 0 });
});
router.post('/settings', (req, res) => {
  db.prepare('UPDATE users SET anon_qa_allowed=? WHERE id=?').run(req.body.allowed ? 1 : 0, req.userId);
  res.json({ ok: true, allowed: !!req.body.allowed });
});

/* ---------------- 管理员追溯（风控侧，写审计；用户侧永不暴露） ---------------- */
router.get('/admin/trace/:id', require('../middleware/admin-auth').adminAuth, require('../middleware/admin-auth').requirePerm('security'), (req, res) => {
  const q = db.prepare('SELECT * FROM anon_questions WHERE id=?').get(Number(req.params.id));
  if (!q) return res.status(404).json({ msg: '提问不存在' });
  try { db.prepare('INSERT INTO face_operation_log(user_id, op_type, result, ip, user_agent, created_at) VALUES (?,?,?,?,?,?)')
    .run(req.admin ? req.admin.id : 0, 'anon_qa_trace', 'qid:' + q.id, req.ip || '', '', Date.now()); } catch {}
  res.json({ code: 0, msg: '操作成功', data: { id: q.id, asker_id: q.asker_id, target_id: q.target_id, status: q.status, created_at: q.created_at } });
});

module.exports = router;
