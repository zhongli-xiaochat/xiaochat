/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R5) 班级系统：班级群（绑定普通群做聊天）+ 班级公告（已读回执统计）+ 作业（布置/提交/批改）。
   权限口径：建班人=老师（teacher），邀请码加入=学生（student）；公告/作业的写操作仅老师，
   读操作仅班级成员；作业提交仅学生本人可见自己的，老师可见全班。全部走 auth。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);

const now = () => Date.now();
/* (R9) 班级课程表：一周 7 天 × 每天最多 12 节；单元格 = 科目 + 备注。整表由老师整存整取。 */
db.exec(`CREATE TABLE IF NOT EXISTS class_schedules (
  class_id INTEGER, weekday INTEGER, period INTEGER, subject TEXT DEFAULT '', note TEXT DEFAULT '',
  updated_by INTEGER, updated_at INTEGER, PRIMARY KEY (class_id, weekday, period)
)`);
const memberOf = (cid, uid) => db.prepare('SELECT * FROM class_members WHERE class_id=? AND user_id=?').get(cid, uid);
const isTeacher = (cid, uid) => { const m = memberOf(cid, uid); return m && m.role === 'teacher'; };

function classView(c, uid) {
  const cnt = db.prepare('SELECT COUNT(*) c FROM class_members WHERE class_id=?').get(c.id).c;
  const unreadAnn = db.prepare(`SELECT COUNT(*) c FROM class_announcements a WHERE a.class_id=? AND NOT EXISTS(SELECT 1 FROM class_announcement_reads r WHERE r.announcement_id=a.id AND r.user_id=?)`).get(c.id, uid).c;
  const pendingHw = db.prepare(`SELECT COUNT(*) c FROM homeworks h WHERE h.class_id=? AND NOT EXISTS(SELECT 1 FROM homework_submissions s WHERE s.homework_id=h.id AND s.student_id=?)`).get(c.id, uid).c;
  return { ...c, member_count: cnt, unread_announcements: unreadAnn, pending_homeworks: pendingHw, my_role: (memberOf(c.id, uid) || {}).role || '' };
}

/* 建班：同时建一个同名群（老师为群主），班级聊天直接复用群聊体系 */
router.post('/', (req, res) => {
  const name = String((req.body || {}).name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ msg: '班级名必填' });
  const grade = String((req.body || {}).grade || '').slice(0, 20);
  const subject = String((req.body || {}).subject || '').slice(0, 20);
  const code = 'XC' + crypto.randomBytes(4).toString('hex').toUpperCase();
  db.exec('BEGIN IMMEDIATE');
  try {
    const g = db.prepare('INSERT INTO groups (name, owner_id, avatar, announcement, join_mode, created_at) VALUES (?,?,NULL,?,?,?)')
      .run(name, req.userId, '班级群 · ' + (subject || ''), 'approve', now());
    const gid = Number(g.lastInsertRowid);
    db.prepare('INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?,?,?,?)').run(gid, req.userId, 'owner', now());
    const c = db.prepare('INSERT INTO classes (name, grade, subject, teacher_id, group_id, invite_code, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(name, grade, subject, req.userId, gid, code, now());
    const cid = Number(c.lastInsertRowid);
    db.prepare('INSERT INTO class_members (class_id, user_id, role, joined_at) VALUES (?,?,?,?)').run(cid, req.userId, 'teacher', now());
    db.exec('COMMIT');
    res.json({ ok: true, class: classView(db.prepare('SELECT * FROM classes WHERE id=?').get(cid), req.userId) });
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return res.status(500).json({ msg: '建班失败' }); }
});

/* 用邀请码入班（自动同步进班级群） */
router.post('/join', (req, res) => {
  const code = String((req.body || {}).invite_code || '').trim().toUpperCase();
  const c = db.prepare('SELECT * FROM classes WHERE invite_code=?').get(code);
  if (!c) return res.status(404).json({ msg: '邀请码无效' });
  if (memberOf(c.id, req.userId)) return res.status(400).json({ msg: '你已经在班里了' });
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('INSERT INTO class_members (class_id, user_id, role, joined_at) VALUES (?,?,?,?)').run(c.id, req.userId, 'student', now());
    if (c.group_id) db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id, role, joined_at) VALUES (?,?,?,?)').run(c.group_id, req.userId, 'member', now());
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return res.status(500).json({ msg: '入班失败' }); }
  res.json({ ok: true, class: classView(c, req.userId) });
});

router.get('/mine', (req, res) => {
  const rows = db.prepare(`SELECT c.* FROM classes c JOIN class_members m ON m.class_id=c.id WHERE m.user_id=? ORDER BY c.id DESC`).all(req.userId);
  res.json(rows.map(c => classView(c, req.userId)));
});

router.get('/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM classes WHERE id=?').get(req.params.id);
  if (!c || !memberOf(c.id, req.userId)) return res.status(403).json({ msg: '不是班级成员' });
  const members = db.prepare(`SELECT m.user_id, m.role, m.joined_at, u.username, u.avatar FROM class_members m JOIN users u ON u.id=m.user_id WHERE m.class_id=? ORDER BY m.role DESC, m.id`).all(c.id);
  res.json({ class: classView(c, req.userId), members });
});

/* ---------- 公告（老师发、全班读、已读名单可查） ---------- */
router.post('/:id/announcements', (req, res) => {
  const cid = Number(req.params.id);
  if (!isTeacher(cid, req.userId)) return res.status(403).json({ msg: '只有老师可以发公告' });
  const title = String((req.body || {}).title || '').slice(0, 80);
  const content = String((req.body || {}).content || '').trim().slice(0, 2000);
  if (!content) return res.status(400).json({ msg: '公告内容必填' });
  const info = db.prepare('INSERT INTO class_announcements (class_id, author_id, title, content, created_at) VALUES (?,?,?,?,?)').run(cid, req.userId, title, content, now());
  // 老师本人自动已读
  db.prepare('INSERT OR IGNORE INTO class_announcement_reads (announcement_id, user_id, read_at) VALUES (?,?,?)').run(Number(info.lastInsertRowid), req.userId, now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/:id/announcements', (req, res) => {
  const cid = Number(req.params.id);
  if (!memberOf(cid, req.userId)) return res.status(403).json({ msg: '不是班级成员' });
  const teacher = isTeacher(cid, req.userId);
  const total = db.prepare('SELECT COUNT(*) c FROM class_members WHERE class_id=?').get(cid).c;
  const rows = db.prepare(`SELECT a.*, u.username AS author_name,
    (SELECT COUNT(*) FROM class_announcement_reads r WHERE r.announcement_id=a.id) AS read_count,
    EXISTS(SELECT 1 FROM class_announcement_reads r WHERE r.announcement_id=a.id AND r.user_id=?) AS read_by_me
    FROM class_announcements a JOIN users u ON u.id=a.author_id WHERE a.class_id=? ORDER BY a.id DESC LIMIT 100`).all(req.userId, cid);
  res.json(rows.map(r => ({ ...r, read_by_me: !!r.read_by_me, member_total: total, unread_count: total - r.read_count })));
});
router.post('/:id/announcements/:aid/read', (req, res) => {
  const cid = Number(req.params.id);
  if (!memberOf(cid, req.userId)) return res.status(403).json({ msg: '不是班级成员' });
  const a = db.prepare('SELECT id FROM class_announcements WHERE id=? AND class_id=?').get(req.params.aid, cid);
  if (!a) return res.status(404).json({ msg: '公告不存在' });
  db.prepare('INSERT OR IGNORE INTO class_announcement_reads (announcement_id, user_id, read_at) VALUES (?,?,?)').run(a.id, req.userId, now());
  res.json({ ok: true });
});
router.get('/:id/announcements/:aid/readers', (req, res) => {
  const cid = Number(req.params.id);
  if (!isTeacher(cid, req.userId)) return res.status(403).json({ msg: '只有老师可以看已读名单' });
  const read = db.prepare(`SELECT r.user_id, r.read_at, u.username FROM class_announcement_reads r JOIN users u ON u.id=r.user_id WHERE r.announcement_id=? ORDER BY r.read_at`).all(req.params.aid);
  const unread = db.prepare(`SELECT m.user_id, u.username FROM class_members m JOIN users u ON u.id=m.user_id WHERE m.class_id=? AND NOT EXISTS(SELECT 1 FROM class_announcement_reads r WHERE r.announcement_id=? AND r.user_id=m.user_id)`).all(cid, req.params.aid);
  res.json({ read, unread });
});

/* ---------- 作业（老师布置、学生提交、老师批改） ---------- */
router.post('/:id/homeworks', (req, res) => {
  const cid = Number(req.params.id);
  if (!isTeacher(cid, req.userId)) return res.status(403).json({ msg: '只有老师可以布置作业' });
  const title = String((req.body || {}).title || '').trim().slice(0, 100);
  const content = String((req.body || {}).content || '').slice(0, 2000);
  const due = Number((req.body || {}).due_at) || 0;
  if (!title) return res.status(400).json({ msg: '作业标题必填' });
  const info = db.prepare('INSERT INTO homeworks (class_id, teacher_id, title, content, due_at, created_at) VALUES (?,?,?,?,?,?)').run(cid, req.userId, title, content, due, now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/:id/homeworks', (req, res) => {
  const cid = Number(req.params.id);
  if (!memberOf(cid, req.userId)) return res.status(403).json({ msg: '不是班级成员' });
  const teacher = isTeacher(cid, req.userId);
  const students = db.prepare("SELECT COUNT(*) c FROM class_members WHERE class_id=? AND role='student'").get(cid).c;
  const rows = db.prepare('SELECT * FROM homeworks WHERE class_id=? ORDER BY id DESC LIMIT 100').all(cid);
  res.json(rows.map(h => {
    const subCount = db.prepare('SELECT COUNT(*) c FROM homework_submissions WHERE homework_id=?').get(h.id).c;
    const mine = teacher ? null : db.prepare('SELECT * FROM homework_submissions WHERE homework_id=? AND student_id=?').get(h.id, req.userId);
    return { ...h, submitted_count: subCount, student_total: students, my_submission: mine || null };
  }));
});
router.post('/:id/homeworks/:hid/submit', (req, res) => {
  const cid = Number(req.params.id);
  const m = memberOf(cid, req.userId);
  if (!m) return res.status(403).json({ msg: '不是班级成员' });
  if (m.role === 'teacher') return res.status(400).json({ msg: '老师不用交作业' });
  const h = db.prepare('SELECT * FROM homeworks WHERE id=? AND class_id=?').get(req.params.hid, cid);
  if (!h) return res.status(404).json({ msg: '作业不存在' });
  const content = String((req.body || {}).content || '').slice(0, 5000);
  const attachments = JSON.stringify(Array.isArray((req.body || {}).attachments) ? req.body.attachments.slice(0, 9).map(x => String(x).slice(0, 300)) : []);
  if (!content && attachments === '[]') return res.status(400).json({ msg: '提交内容不能为空' });
  // 重新提交覆盖内容但保留已批改状态需老师重批：重置为 submitted
  db.prepare(`INSERT INTO homework_submissions (homework_id, student_id, content, attachments, status, submitted_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(homework_id, student_id) DO UPDATE SET content=excluded.content, attachments=excluded.attachments, status='submitted', score=NULL, comment='', submitted_at=excluded.submitted_at, graded_at=0`)
    .run(h.id, req.userId, content, attachments, 'submitted', now());
  res.json({ ok: true, late: h.due_at > 0 && now() > h.due_at });
});
router.get('/:id/homeworks/:hid/submissions', (req, res) => {
  const cid = Number(req.params.id);
  if (!isTeacher(cid, req.userId)) return res.status(403).json({ msg: '只有老师可以看全班提交' });
  const rows = db.prepare(`SELECT s.*, u.username FROM homework_submissions s JOIN users u ON u.id=s.student_id WHERE s.homework_id=? ORDER BY s.submitted_at`).all(req.params.hid);
  const missing = db.prepare(`SELECT m.user_id, u.username FROM class_members m JOIN users u ON u.id=m.user_id WHERE m.class_id=? AND m.role='student' AND NOT EXISTS(SELECT 1 FROM homework_submissions s WHERE s.homework_id=? AND s.student_id=m.user_id)`).all(cid, req.params.hid);
  res.json({ submissions: rows, missing });
});
router.post('/:id/homeworks/:hid/grade', (req, res) => {
  const cid = Number(req.params.id);
  if (!isTeacher(cid, req.userId)) return res.status(403).json({ msg: '只有老师可以批改' });
  const sid = Number((req.body || {}).submissionId);
  const score = Math.max(0, Math.min(100, Number((req.body || {}).score) || 0));
  const comment = String((req.body || {}).comment || '').slice(0, 500);
  const sub = db.prepare('SELECT id FROM homework_submissions WHERE id=? AND homework_id=?').get(sid, req.params.hid);
  if (!sub) return res.status(404).json({ msg: '提交不存在' });
  db.prepare("UPDATE homework_submissions SET status='graded', score=?, comment=?, graded_at=? WHERE id=?").run(score, comment, now(), sid);
  res.json({ ok: true });
});

/* ---------- 课程表（老师整表编辑、学生只读） ---------- */
router.get('/:id/schedule', (req, res) => {
  const cid = Number(req.params.id);
  if (!memberOf(cid, req.userId)) return res.status(403).json({ msg: '不是班级成员' });
  const entries = db.prepare('SELECT weekday, period, subject, note, updated_at FROM class_schedules WHERE class_id=? ORDER BY weekday, period').all(cid);
  res.json({ ok: true, entries, editable: isTeacher(cid, req.userId) });
});
router.put('/:id/schedule', (req, res) => {
  const cid = Number(req.params.id);
  if (!isTeacher(cid, req.userId)) return res.status(403).json({ msg: '只有老师可以编辑课程表' });
  const raw = Array.isArray((req.body || {}).entries) ? req.body.entries : null;
  if (!raw) return res.status(400).json({ msg: 'entries 必须是数组' });
  if (raw.length > 7 * 12) return res.status(400).json({ msg: '课程表条目过多' });
  const seen = new Set();
  const entries = [];
  for (const e of raw) {
    const weekday = Math.floor(Number(e && e.weekday));
    const period = Math.floor(Number(e && e.period));
    if (!(weekday >= 1 && weekday <= 7) || !(period >= 1 && period <= 12)) return res.status(400).json({ msg: '星期须 1-7、节次须 1-12' });
    const key = weekday + ':' + period;
    if (seen.has(key)) return res.status(400).json({ msg: '同一节次重复提交' });
    seen.add(key);
    const subject = String((e && e.subject) || '').trim().slice(0, 30);
    const note = String((e && e.note) || '').trim().slice(0, 60);
    if (subject || note) entries.push([weekday, period, subject, note]); // 双空 = 清除该节，不落行
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM class_schedules WHERE class_id=?').run(cid);
    const ins = db.prepare('INSERT INTO class_schedules (class_id, weekday, period, subject, note, updated_by, updated_at) VALUES (?,?,?,?,?,?,?)');
    const t = now();
    entries.forEach(([w, p, s, n]) => ins.run(cid, w, p, s, n, req.userId, t));
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return res.status(500).json({ msg: '保存课程表失败' }); }
  res.json({ ok: true, entries: db.prepare('SELECT weekday, period, subject, note, updated_at FROM class_schedules WHERE class_id=? ORDER BY weekday, period').all(cid) });
});

module.exports = router;
