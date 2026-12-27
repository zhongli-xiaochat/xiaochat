/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (36) AI 好友化支撑 + AI 辅助内容审核：
- /api/ai36/contacts：消息列表「AI 助手」分组的四个系统联系人元数据（复用第 34 轮 AI 能力，不新建第二套逻辑）。
- 审核通知助手写入：notifyCard(uid, card) 把系统卡片写进 ai_chats(contact='notify') 并 socket 轻提示。
- (36·G) AI 辅助审核：范围只限公域内容（动态/快刷/评论/资料变更）。
第一层仍是既有规则引擎（敏感词拦截/举报）；规则层标记存疑或被举报的内容异步送模型语义复核，
输出风险等级+大类+理由摘要，进 ai_reviews36 队列供管理员处置——AI 只给建议，封禁/删除由管理员确认。
私聊内容绝不送外部模型：本模块的复核调用点只挂公域路径（举报动态/资料、资料变更命中敏感词），
举报 target_type='message'（私聊）被显式跳过（静态断言守住）。 */
const express = require('express');
const db = require('../db');
const core = require('../utils/ai-core');
const { auth } = require('../middleware/auth');
const { adminAuth, requirePerm } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const audit36 = (req, action, detail) => { try { writeLog(req.admin && req.admin.id, action, 'ai', 0, { detail }, ''); } catch {} };
const { hitSensitive} = require('../utils/words');

const now = () => Date.now();
const io = () => { try { return require('../utils/io').getIo();} catch { return null;}};

db.exec(`
CREATE TABLE IF NOT EXISTS ai_reviews36 (
id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, ref_id INTEGER, author_id INTEGER, reporter_id INTEGER,
source TEXT, text_snapshot TEXT, ai_risk TEXT, ai_category TEXT, ai_reason TEXT,
status TEXT DEFAULT 'queued', created_at INTEGER, decided_at INTEGER, decided_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_air36_status ON ai_reviews36(status, id);
`);
/* (37·B) 审核通知真实未读：users.ai_notify_seen_id 记录已读到的最大 notify 消息 id */
try { db.prepare('ALTER TABLE users ADD COLUMN ai_notify_seen_id INTEGER DEFAULT 0').run(); } catch {}
/* (37·G) 存量迁移（只跑一次）：第 36 轮 ai_butler_hidden 曾被资料卡一键隐藏误触写成 1 的账号，
   升级后统一恢复显示一次；用户之后仍可通过设置页开关自行隐藏。 */
try {
  const flag = db.prepare("SELECT value FROM site_settings WHERE key='ai_butler_unhide37'").get();
  if (!flag || flag.value !== '1') {
    db.prepare('UPDATE users SET ai_butler_hidden=0 WHERE ai_butler_hidden=1').run();
    db.prepare("INSERT INTO site_settings(key, value) VALUES ('ai_butler_unhide37','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
  }
} catch {}

/* ---------------- 审核通知助手：系统卡片 ---------------- */
function notifyCard(uid, card) {
try {
const info = db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?, 'system',?,?, 'notify')").run(uid, JSON.stringify(card), now());
const i = io(); if (i) i.to('room:user:' + uid).emit('ai:notify', { id: Number(info.lastInsertRowid), at: now()});
return Number(info.lastInsertRowid);
} catch { return 0;}
}
/* 内容被规则层拦截时，同步给作者一张通知卡（B4：内容拦截进审核通知助手） */
function notifyBlocked(uid, kindLabel, reason) {
return notifyCard(uid, { kind: 'moderation', title: '内容被拦截', body: `你发布的${kindLabel}未通过规则审核：${reason || '包含敏感词'}。如有疑问可在此会话申诉。`, can_appeal: false, at: now()});
}

/* ---------------- (G) AI 语义复核（异步、仅公域） ---------------- */
async function runAiReview(id) {
const r = db.prepare('SELECT * FROM ai_reviews36 WHERE id=?').get(id);
if (!r || r.status!== 'queued') return;
if (!core.configured()) { db.prepare("UPDATE ai_reviews36 SET status='rules_only', ai_reason='AI 复核未配置（管理员未填写模型 Key），仅规则层结论' WHERE id=?").run(id); return;}
try {
/* (38·B) 视频类复核走视频链：被复核动态带视频时 role='video'；未配视频模型自动回退视觉链，
   回退事实标注进 ai_reason（实际所用模型可见，不冒充视频模型） */
let reviewRole = 'text';
if (r.kind === 'moment' && r.ref_id) {
try { const mm = db.prepare('SELECT videos FROM moments WHERE id=?').get(Number(r.ref_id)); const vv = JSON.parse((mm && mm.videos) || '[]'); if (Array.isArray(vv) && vv.length) reviewRole = 'video'; } catch {}
}
const out = await core.callUpstream({
role: reviewRole,
messages: [
{ role: 'system', content: '你是内容安全复核助手。只评估给定的公开内容文本是否存在违规风险。违规大类仅限：辱骂骚扰、色情低俗、诈骗广告、违法违规、引战仇恨、无。只输出 JSON：{"risk":"low|mid|high","category":"大类","reason":"一句话理由"}，不要输出其他文字。'},
{ role: 'user', content: '内容类型：' + r.kind + '\n内容文本：' + String(r.text_snapshot || '').slice(0, 800)},
],
});
let risk = 'low', category = '无', reason = '';
const m = String(out.text || '').match(/\{[\s\S]*\}/);
if (m) { const j = JSON.parse(m[0]); if (['low', 'mid', 'high'].includes(j.risk)) risk = j.risk; category = String(j.category || '无').slice(0, 20); reason = String(j.reason || '').slice(0, 200);}
if (out.fallback_from) reason = (reason ? reason + '；' : '') + `（${out.fallback_from === 'video' ? '视频模型未配置，已回退视觉链' : '已回退'}，实际模型：${out.model || '-'}）`;
db.prepare("UPDATE ai_reviews36 SET status='ai_done', ai_risk=?, ai_category=?, ai_reason=? WHERE id=?").run(risk, category, reason.slice(0, 300), id);
try { core.logCall(r.author_id || 0, 'moderation_review', out.model, out.tokens, out.ms, true, '', { config_name: out.config_name || '', role: out.used_role || reviewRole });} catch {}
} catch (e) {
db.prepare("UPDATE ai_reviews36 SET status='rules_only', ai_reason=? WHERE id=?").run('AI 复核调用失败：' + String(e.message || e).slice(0, 120), id);
}
}
function queueReview({ kind, ref_id = 0, author_id = 0, reporter_id = 0, source = 'report', text = ''}) {
const info = db.prepare('INSERT INTO ai_reviews36 (kind, ref_id, author_id, reporter_id, source, text_snapshot, status, created_at) VALUES (?,?,?,?,?,?,?,?)')
.run(kind, Number(ref_id) || 0, Number(author_id) || 0, Number(reporter_id) || 0, source, String(text || '').slice(0, 800), 'queued', now());
const id = Number(info.lastInsertRowid);
setTimeout(() => { runAiReview(id).catch(() => {});}, 10).unref();
return id;
}
/* 举报挂钩：只处理公域目标（moment=动态/快刷/评论同表、user=公开资料）；message=私聊，显式跳过不送审 */
function reviewFromReport(reporterId, targetType, targetId) {
try {
if (targetType === 'moment') {
const m = db.prepare('SELECT user_id, content, title FROM moments WHERE id=?').get(Number(targetId));
if (m) queueReview({ kind: 'moment', ref_id: Number(targetId), author_id: m.user_id, reporter_id: reporterId, source: 'report', text: (m.title? m.title + ' ': '') + (m.content || '')});
} else if (targetType === 'user') {
const t = db.prepare('SELECT username, signature FROM users WHERE id=?').get(Number(targetId));
if (t) queueReview({ kind: 'profile', ref_id: Number(targetId), author_id: Number(targetId), reporter_id: reporterId, source: 'report', text: (t.username || '') + ' ' + (t.signature || '')});
}
// targetType === 'message' 为私聊内容：不取原文、不入队、不送模型（红线）
} catch {}
}
/* 资料变更挂钩：昵称/签名命中敏感词时入队复核（内容本身按既有规则处理，本钩子只做复核留痕） */
function reviewProfileChange(uid, username, signature) {
try {
const text = (username || '') + ' ' + (signature || '');
if (hitSensitive(text)) queueReview({ kind: 'profile', ref_id: uid, author_id: uid, source: 'rule', text});
} catch {}
}

/* ---------------- 用户端：联系人元数据 + 申诉 ---------------- */
const router = express.Router();
router.use(auth);
const CONTACTS = [
{ key: 'support', name: '小聊客服', icon: 'chat', desc: '功能答疑、常见问题、转人工找站长', data_note: '对话仅用于为你答疑；转人工时问题会生成工单给站长。', examples: ['人脸支付怎么开', '怎么注销账号', '钱包余额不对怎么办']},
{ key: 'butler', name: '我的 AI 管家', icon: 'sparkles', desc: '聊天陪伴、管家指令、AI 工具与代付（需资格）', data_note: '管家类功能为 SVIP 专属或后台单独开通；发送类操作先出确认卡，转账/红包永不免密。', examples: ['陪我聊聊今天的事', '提醒我喝水', '帮我润色一句话']},
{ key: 'pay', name: '支付助手', icon: 'wallet', desc: '余额口径、账单引导、人脸支付与红包规则答疑', data_note: '支付助手只有只读答疑能力，没有任何资金操作工具，不会经手你的钱。', examples: ['余额为什么和明细对不上', '人脸支付怎么开通', '红包没领会退回吗']},
{ key: 'notify', name: '审核通知', icon: 'shield', desc: '内容处置、举报处理结果与申诉通道', data_note: '这里只接收系统处置通知；申诉会进入后台队列，处理结果会回告到此会话。', examples: []},
];
router.get('/contacts', (req, res) => {
const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.userId);
/* (37·B) 未读 = id 大于已读位点的 notify 卡片数（第 36 轮是全量计数、无已读态，本轮补齐） */
const seenId = Number(u.ai_notify_seen_id) || 0;
const unread = db.prepare("SELECT COUNT(*) c FROM ai_chats WHERE user_id=? AND contact='notify' AND id>?").get(req.userId, seenId).c;
const lastNotify = db.prepare("SELECT content, created_at FROM ai_chats WHERE user_id=? AND contact='notify' ORDER BY id DESC LIMIT 1").get(req.userId);
let lastCard = null; try { lastCard = lastNotify? JSON.parse(lastNotify.content): null;} catch {}
res.json({
contacts: CONTACTS.map(c => ({
...c,
hidden: c.key === 'butler'? Number(u.ai_butler_hidden) === 1: false,
available: c.key === 'butler'? core.eligible(u): true,
lock_msg: c.key === 'butler' &&!core.eligible(u)? (core.tierOf(u) === 0? '管理员已为你的账号关闭 AI 功能': 'AI 管家为 SVIP 专属，或联系管理员单独开通'): '',
unread: c.key === 'notify'? unread: 0,
last_text: c.key === 'notify' && lastCard? (lastCard.title || '系统通知'): '',
last_time: c.key === 'notify' && lastNotify? lastNotify.created_at: 0,
})),
});
});
/* (37·B) 审核通知标已读：已读位点推进到当前最大 notify 消息 id，标题行角标随之清零 */
router.post('/notify/seen', (req, res) => {
const row = db.prepare("SELECT COALESCE(MAX(id),0) m FROM ai_chats WHERE user_id=? AND contact='notify'").get(req.userId);
db.prepare('UPDATE users SET ai_notify_seen_id=? WHERE id=?').run(Number(row.m) || 0, req.userId);
res.json({ ok: true, seen_id: Number(row.m) || 0 });
});
/* 申诉：进既有反馈队列（category='appeal'），结果由管理员处置后回告审核通知会话 */
router.post('/appeal', (req, res) => {
const text = String((req.body || {}).text || '').trim().slice(0, 500);
if (!text) return res.status(400).json({ msg: '请填写申诉说明'});
const reviewId = Number((req.body || {}).review_id) || 0;
const info = db.prepare("INSERT INTO feedbacks (user_id, content, status, category, media, title, created_at) VALUES (?,?, 'submitted', 'appeal', '[]',?,?)")
.run(req.userId, '' + (reviewId? `关联复核 #${reviewId}：`: '') + text, reviewId? `对复核 #${reviewId} 的申诉`: '内容处置申诉', now());
if (reviewId) db.prepare("UPDATE ai_reviews36 SET status='appealed' WHERE id=? AND author_id=? AND status IN ('ai_done','rules_only','actioned')").run(reviewId, req.userId);
try { require('../utils/activities').notifyGlobal({ type: 'report', title: '新的内容申诉', subtitle: '用户提交了审核申诉，请在反馈处理中查看', priority: 30, payload: { tab: 'feedbacks'}});} catch {}
res.json({ ok: true, appeal_id: Number(info.lastInsertRowid)});
});

/* ---------------- 后台：AI 复核队列 ---------------- */
const adminRouter = express.Router();
// AI 复核队列处置（删动态/评论/清签名）属内容审核：须 content 权限，站长恒放行
adminRouter.use(adminAuth, requirePerm('content'));
adminRouter.get('/reviews', (req, res) => {
const page = Math.max(1, Number(req.query.page) || 1); const size = 20;
const status = String(req.query.status || '');
const where = status? 'WHERE r.status=?': '';
const args = status? [status]: [];
const total = db.prepare(`SELECT COUNT(*) c FROM ai_reviews36 r ${where}`).get(...args).c;
const rows = db.prepare(`SELECT r.*, u.username author_name FROM ai_reviews36 r LEFT JOIN users u ON u.id=r.author_id ${where} ORDER BY r.id DESC LIMIT? OFFSET?`).all(...args, size, (page - 1) * size);
res.json({ code: 0, data: { rows, total, page, ai_configured: core.configured()}});
});
adminRouter.post('/reviews/:id/decide', (req, res) => {
const r = db.prepare('SELECT * FROM ai_reviews36 WHERE id=?').get(Number(req.params.id));
if (!r) return res.status(404).json({ msg: '复核记录不存在'});
const action = String((req.body || {}).action || '');
if (!['dismiss', 'delete', 'keep'].includes(action)) return res.status(400).json({ msg: '处置动作不对'});
if (action === 'delete') {
if (r.kind === 'moment') db.prepare('DELETE FROM moments WHERE id=?').run(r.ref_id);
else if (r.kind === 'comment') db.prepare('DELETE FROM comments WHERE id=?').run(r.ref_id);
else if (r.kind === 'profile') db.prepare("UPDATE users SET signature='' WHERE id=?").run(r.ref_id);
}
db.prepare("UPDATE ai_reviews36 SET status='actioned', decided_at=?, decided_by=? WHERE id=?").run(now(), (req.admin && req.admin.id) || 0, r.id);
if (r.author_id) {
notifyCard(r.author_id, {
kind: 'moderation', review_id: r.id, title: action === 'delete'? '内容已被处理': '复核已完成',
body: action === 'delete'? '经复核，你的一条公开内容违反社区规范，已被删除。如有疑问可在此申诉。'
: action === 'dismiss'? '经复核，你的公开内容未发现违规，举报不成立。'
: '经复核，你的公开内容已确认保留。',
can_appeal: action === 'delete', at: now(),
});
}
audit36(req, 'ai_review_decide', `复核 #${r.id} 处置 ${action}`);
res.json({ code: 0, ok: true});
});
adminRouter.post('/reviews/:id/appeal-decide', (req, res) => {
const r = db.prepare('SELECT * FROM ai_reviews36 WHERE id=?').get(Number(req.params.id));
if (!r) return res.status(404).json({ msg: '复核记录不存在'});
const upheld =!!(req.body || {}).upheld; // upheld=true 申诉成立
db.prepare("UPDATE ai_reviews36 SET status=?, decided_at=?, decided_by=? WHERE id=?").run(upheld ? 'appeal_upheld' : 'appeal_rejected', now(), (req.admin && req.admin.id) || 0, r.id);
if (r.author_id) notifyCard(r.author_id, { kind: 'appeal_result', review_id: r.id, title: upheld? '申诉成立': '申诉未成立', body: upheld? '你的申诉已通过，相关处置已撤销/更正。': '经复核，原处置维持不变。如仍有疑问可再次说明情况。', can_appeal: false, at: now()});
audit36(req, 'ai_review_appeal', `复核 #${r.id} 申诉${upheld ? '成立' : '驳回'}`);
res.json({ code: 0, ok: true});
});

module.exports = { router, adminRouter, notifyCard, notifyBlocked, queueReview, reviewFromReport, reviewProfileChange};
