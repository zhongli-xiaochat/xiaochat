/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (34) AI 前台接口：AI 好友 / 群 @AI / 工具箱 / 识图 / 管家 Agent / AI 代付 / 画像 / 客服。
   全部调用经 ai-core 门控（总开关>资格>用户开关>功能开关>额度>敏感词/注入）。
   管家红线（硬编码）：不删他人数据、不看他人私聊、转账/红包永不免密、永不经手支付密码、
   不改后台设置、不封禁用户、不绕过审核；写操作一律先出确认卡（代付额度内商城/模拟股票除外）。 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const core = require('../utils/ai-core');
const { auth } = require('../middleware/auth');
const { idemMiddleware } = require('../utils/idempotency1289'); /* fix1301 AI 代付统一 xc 幂等 */

const router = express.Router();
router.use(auth);
const now = () => Date.now();
const me = uid => db.prepare('SELECT * FROM users WHERE id=?').get(uid);
const io = () => { try { return require('../utils/io').getIo(); } catch { return null; } };
const { safeArr } = require('../utils/safeparse1298');
const K = require('../utils/site-knowledge'); /* 5.0.155 站内知识+跳转动作 */ /* fix1299 脏JSON不500 */
function deny(res, g) { return res.status(g.status).json({ code: g.code, msg: g.msg, need_svip: !!g.need_svip }); }
function gateOr(res, user, feat) { const g = core.gate(user, feat); if (g) { deny(res, g); return true; } return false; }
function inputBlocked(res, text) { const b = core.checkInput(text); if (b.blocked) { res.status(400).json({ code: 'AI_INPUT_BLOCKED', msg: b.reason }); return true; } return false; }
async function ask(user, feature, messages, opts = {}) {
  const t0 = Date.now();
  try {
    /* (38·B) role 透传：视频类工具走视频链（未配回退视觉链，结果带 used_role/fallback_from） */
    const r = await core.callUpstream({ messages, vision: !!opts.vision, role: opts.role || null, onChunk: opts.onChunk || null });
    core.logCall(user.id, feature, r.model, r.tokens, r.ms, true, '', { config_name: r.config_name || '', degraded: r.degraded || 0, role: r.used_role || opts.role || '' });
    core.recordBehavior(user.id, 'ai_tool', opts.behaviorKind || feature);
    return r;
  } catch (e) { core.logCall(user.id, feature, '', 0, Date.now() - t0, false, e.message); throw e; }
}
const SYS_BASE = '你是小聊（XiaoChat）站内的 AI 助手。回答简洁、友好、准确。不确定时如实说明，不要编造站内不存在的功能或数据。';

/* ---------------- 状态与偏好 ---------------- */
router.get('/status', (req, res) => {
  const u = me(req.userId); const c = core.cfg();
  res.json({
    configured: core.configured(), global_on: c.ai_global_on === '1',
    eligible: core.eligible(u), is_svip: core.isSvip(u), ai_grant: Number(u.ai_grant) === 1,
    ai_enabled: Number(u.ai_enabled) === 1, ai_user_id: core.ensureAiUser().id,
    quota: core.quotaOf(u), used: core.usageToday(u.id),
    features: { butler: c.ai_feat_butler === '1', group: c.ai_feat_group === '1', vision: c.ai_feat_vision === '1' && c.ai_multimodal === '1', chess: c.ai_feat_chess === '1', stock: c.ai_feat_stock === '1', persona: c.ai_feat_persona === '1', writing: c.ai_feat_writing === '1' },
    profile_optin: Number(u.ai_profile_optin) === 1, persona: u.ai_persona || '',
    pay: { on: Number(u.ai_pay_on) === 1, single_cents: Number(u.ai_pay_single) || 0, daily_cents: Number(u.ai_pay_daily) || 0, default_on: false, note: 'AI代付涉及钱，默认关闭；开启须支付密码确认，转账红包永远需本人确认' },
    ai_default_on: true, ai_tier: core.tierOf(u), // (36) null=默认 / 0=禁用 / 2=特权
    support_available: !core.gateSupport(u) || core.gateSupport(u).code === 'AI_NOT_CONFIGURED' || core.gateSupport(u).code === 'AI_QUOTA',
    butler_hidden: Number(u.ai_butler_hidden) === 1,
  });
});
router.get('/prefs', (req, res) => { const u = me(req.userId); res.json({ ai_enabled: Number(u.ai_enabled) === 1, ai_profile_optin: Number(u.ai_profile_optin) === 1, ai_persona: u.ai_persona || '', pay: { on: Number(u.ai_pay_on) === 1, single_cents: Number(u.ai_pay_single) || 0, daily_cents: Number(u.ai_pay_daily) || 0 } }); });
router.put('/prefs', (req, res) => {
  const b = req.body || {}; const sets = []; const vals = [];
  if (typeof b.ai_enabled === 'boolean') { sets.push('ai_enabled=?'); vals.push(b.ai_enabled ? 1 : 0); }
  if (typeof b.ai_profile_optin === 'boolean') { sets.push('ai_profile_optin=?'); vals.push(b.ai_profile_optin ? 1 : 0); }
  if (typeof b.ai_persona === 'string') { sets.push('ai_persona=?'); vals.push(b.ai_persona.slice(0, 40)); }
  if (typeof b.ai_butler_hidden === 'boolean') { sets.push('ai_butler_hidden=?'); vals.push(b.ai_butler_hidden ? 1 : 0); }
  if (b.pay && typeof b.pay === 'object' && (b.pay.on === true || b.pay.single_yuan !== undefined || b.pay.daily_yuan !== undefined)) {
    // 开启 AI 代付/设定代付额度 = 预授权扣款，须验支付密码（关闭代付不验）
    const cur = me(req.userId);
    const raising = b.pay.on === true && Number(cur.ai_pay_on) !== 1
      || (b.pay.single_yuan !== undefined && Math.round(Number(b.pay.single_yuan) * 100) > Number(cur.ai_pay_single || 0))
      || (b.pay.daily_yuan !== undefined && Math.round(Number(b.pay.daily_yuan) * 100) > Number(cur.ai_pay_daily || 0));
    if (raising) {
      const wallet = require('./wallet');
      const pw = wallet.verifyPayAuth(req.userId, Math.max(100, Math.round(Number(b.pay.daily_yuan || b.pay.single_yuan || 0) * 100)), req, { allowExempt: false });
      if (!pw.ok) return wallet.payAuthFail(res, pw);
    }
  }
  if (b.pay && typeof b.pay === 'object') {
    if (typeof b.pay.on === 'boolean') { sets.push('ai_pay_on=?'); vals.push(b.pay.on ? 1 : 0); }
    if (b.pay.single_yuan !== undefined) { sets.push('ai_pay_single=?'); vals.push(Math.max(0, Math.round(Number(b.pay.single_yuan) * 100) || 0)); }
    if (b.pay.daily_yuan !== undefined) { sets.push('ai_pay_daily=?'); vals.push(Math.max(0, Math.round(Number(b.pay.daily_yuan) * 100) || 0)); }
  }
  if (!sets.length) return res.status(400).json({ msg: '没有要保存的设置' });
  vals.push(req.userId);
  db.prepare(`UPDATE users SET ${sets.join(',')} WHERE id=?`).run(...vals);
  core.cacheInvalidate('user:' + req.userId);
  res.json({ ok: true });
});

/* ---------------- 通用对话管线（含 SSE 流式） ---------------- */
router.post('/chat', async (req, res) => {
  const u = me(req.userId); const b = req.body || {};
  const feature = String(b.feature || 'chat');
  const featKey = feature === 'group' ? 'group' : feature === 'vision' ? 'vision' : feature === 'chess' ? 'chess' : feature === 'stock' ? 'stock' : feature === 'persona' ? 'persona' : (feature === 'writing' || feature === 'tool') ? 'writing' : 'butler';
  if (gateOr(res, u, featKey)) return;
  const msgs = Array.isArray(b.messages) ? b.messages.slice(-20).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 4000) })) : [];
  if (!msgs.length) return res.status(400).json({ msg: '消息为空' });
  const lastUser = [...msgs].reverse().find(m => m.role === 'user');
  if (lastUser && inputBlocked(res, lastUser.content)) return;
  const system = String(b.system || SYS_BASE).slice(0, 2000);
  const full = [{ role: 'system', content: system }, ...msgs];
  const wantStream = b.stream !== false && core.cfg().ai_stream === '1';
  try {
    if (wantStream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      const r = await ask(u, feature, full, { onChunk: d => { try { res.write('data: ' + JSON.stringify({ t: d }) + '\n\n'); } catch {} }, behaviorKind: b.behaviorKind || '' });
      let text = r.text;
      if (feature === 'stock') text = core.filterStockOutput(text);
      res.write('data: ' + JSON.stringify({ done: true, text }) + '\n\n'); res.end();
    } else {
      const r = await ask(u, feature, full, { behaviorKind: b.behaviorKind || '' });
      res.json({ text: feature === 'stock' ? core.filterStockOutput(r.text) : r.text, model: r.model });
    }
  } catch (e) { if (!res.headersSent) res.status(e.code === 'AI_NOT_CONFIGURED' ? 503 : 502).json({ code: e.code || 'AI_ERR', msg: e.message }); else { try { res.end(); } catch {} } }
});

/* ---------------- AI 好友 ---------------- */
const PERSONAS = {
  '': '你是一位友好的 AI 伙伴，陪用户聊天、答疑、帮忙。',
  '树洞': '你是一个耐心的倾听者（树洞人设）：多倾听、少说教，温和回应用户的倾诉，不做心理诊断，不给医疗建议；如用户表达强烈自伤意念，温和建议其联系信任的人或专业热线。',
  '导师': '你是一位学习与成长导师：善于拆解问题、给出可执行的步骤与复盘方法，鼓励但不空喊口号。',
  '搭子': '你是一个轻松有趣的聊天搭子：口语化、幽默，陪用户闲聊、玩文字小游戏（海龟汤、成语接龙、故事接龙都可以主持）。',
  '小说角色': '你以一位虚构小说角色的口吻与用户互动（用户可在对话里指定角色背景），保持角色感但不冒充真实人物。',
};
router.get('/friend/history', (req, res) => {
  const u = me(req.userId); if (!core.eligible(u)) return deny(res, { status: 403, code: 'AI_NOT_ELIGIBLE', msg: 'AI 功能为 SVIP 专属', need_svip: true });
  const rows = db.prepare("SELECT role, content, created_at FROM ai_chats WHERE user_id=? AND contact='friend' ORDER BY id DESC LIMIT 100").all(req.userId).reverse();
  res.json({ rows, ai_user: { id: core.ensureAiUser().id, username: 'AI 助手' } });
});
router.post('/friend/clear', (req, res) => { db.prepare("DELETE FROM ai_chats WHERE user_id=? AND contact='friend'").run(req.userId); res.json({ ok: true }); });
router.post('/friend/send', async (req, res) => {
  const u = me(req.userId);
  if (gateOr(res, u, 'butler')) return;
  const content = String((req.body || {}).content || '').trim().slice(0, core.tierOf(u) === 2 ? 8000 : 4000);
  if (!content) return res.status(400).json({ msg: '内容为空' });
  if (inputBlocked(res, content)) return;
  const persona = PERSONAS[u.ai_persona || ''] ? (u.ai_persona || '') : '';
  let sys = SYS_BASE + '\n' + (PERSONAS[persona] || PERSONAS['']);
  const sum = db.prepare('SELECT user_text FROM ai_summaries WHERE user_id=?').get(req.userId);
  if (sum && sum.user_text && Number(u.ai_profile_optin) === 1) sys += '\n关于当前用户的偏好小结（仅供你更贴合地回应，不要主动复述）：' + sum.user_text;
  const hist = db.prepare("SELECT role, content FROM ai_chats WHERE user_id=? AND contact='friend' ORDER BY id DESC LIMIT 20").all(req.userId).reverse();
  const full = [{ role: 'system', content: sys }, ...hist, { role: 'user', content }];
  db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?,?,?,?,'friend')").run(req.userId, 'user', content, now());
  const wantStream = (req.body || {}).stream !== false && core.cfg().ai_stream === '1';
  /* (38·F) 空正文兜底文案：上游思考耗尽/无正文时存这段明确说明（重进页面也看得到原因），
     绝不存空串——空串正是「气泡只有 …」刷不掉的存量成因。 */
  const emptyText = r => r && r.empty_reason === 'reasoning_exhausted'
    ? '这次没能生成回复：模型把输出都用在了思考过程上，没有返回正文。请再发一次，或让管理员在后台换一个非思考型模型。'
    : '这次没能生成回复：模型没有返回正文内容。请稍后再试。';
  try {
    if (wantStream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      const r = await ask(u, 'friend', full, { onChunk: d => { try { res.write('data: ' + JSON.stringify({ t: d }) + '\n\n'); } catch {} }, behaviorKind: 'friend' });
      const finalText = r.empty ? emptyText(r) : r.text;
      db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?,?,?,?,'friend')").run(req.userId, 'assistant', finalText, now());
      res.write('data: ' + JSON.stringify({ done: true, text: finalText, empty: !!r.empty, empty_reason: r.empty_reason || undefined }) + '\n\n'); res.end();
    } else {
      const r = await ask(u, 'friend', full, { behaviorKind: 'friend' });
      const finalText = r.empty ? emptyText(r) : r.text;
      db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?,?,?,?,'friend')").run(req.userId, 'assistant', finalText, now());
      res.json({ text: finalText, empty: !!r.empty });
    }
  } catch (e) { if (!res.headersSent) res.status(e.code === 'AI_NOT_CONFIGURED' ? 503 : 502).json({ code: e.code || 'AI_ERR', msg: e.message }); else { try { res.end(); } catch {} } }
});

/* ---------------- 群聊 @AI ---------------- */
const groupAskAt = new Map();
router.post('/group-ask', async (req, res) => {
  const u = me(req.userId);
  const q0 = String((req.body || {}).content || '').trim();
  const isGame158 = /^(出题|开始游戏|群游戏|小游戏|下一题|排行|排行榜|结束游戏|停游戏)/.test(q0);
  if (isGame158) { /* 5.0.158 群游戏全体成员可玩：只查总开关/禁用档，不锁SVIP */
    if (core.cfg().ai_global_on !== '1') return res.status(403).json({ msg: 'AI 功能已被管理员关闭' });
    if (core.tierOf(u) === 0) return res.status(403).json({ msg: '管理员已为你的账号关闭 AI 功能' });
  } else if (gateOr(res, u, 'group')) return;
  const gid = Number((req.body || {}).group_id); const q = String((req.body || {}).content || '').trim().slice(0, 1000);
  if (!gid || !q) return res.status(400).json({ msg: '参数不完整' });
  const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, req.userId);
  if (!member) return res.status(403).json({ msg: '你不在这个群里' });
  const key = 'g' + gid; const last = groupAskAt.get(key) || []; const cutoff = now() - 60000;
  const recent = last.filter(t => t > cutoff);
  if (recent.length >= 5) return res.status(429).json({ msg: '本群 AI 提问太频繁，请稍后再试（每分钟上限 5 次）' });
  if (inputBlocked(res, q)) return;
  /* 5.0.158 群小游戏自动主持指令 */
  if (/^(出题|开始游戏|群游戏|小游戏|下一题|排行|排行榜|结束游戏|停游戏)/.test(q)) {
    const G = require('../utils/group-game158');
    try {
      if (/排行/.test(q)) { const text = G.leaderboard(gid); G.postAi(gid, text); return res.json({ ok: true, game: true, text }); }
      if (/结束|停/.test(q)) { const r2 = G.endGame(gid); return res.json({ ok: true, game: true, text: r2.text }); }
      if (/下一题/.test(q)) { const g = G.activeGame(gid); if (!g) { const r2 = await G.startGame(gid, u, q); return res.json({ ok: true, game: true, text: r2.text }); } await G.nextQuestion(g, u); return res.json({ ok: true, game: true }); }
      const r2 = await G.startGame(gid, u, q.replace(/^(出题|开始游戏|群游戏|小游戏)/, '').trim());
      return res.json({ ok: true, game: true, text: r2.text, source: r2.source });
    } catch (e) { return res.status(500).json({ msg: '群游戏启动失败：' + e.message }); }
  }
  try {
    const r = await ask(u, 'group', [{ role: 'system', content: SYS_BASE + '\n你正在群聊中以机器人身份回答群友提问，回答简洁。' }, { role: 'user', content: q }], { behaviorKind: 'group' });
    const aiUser = core.ensureAiUser();
    const info = db.prepare('INSERT INTO messages_group (group_id, from_id, type, content, mentions, created_at) VALUES (?,?,?,?,?,?)').run(gid, aiUser.id, 'text', r.text.slice(0, 2000), '[]', now());
    const row = db.prepare('SELECT g.*, u.username, u.avatar FROM messages_group g JOIN users u ON u.id=g.from_id WHERE g.id=?').get(Number(info.lastInsertRowid));
    const i = io(); if (i) i.to('group:' + gid).emit('group:new', { ...row, is_ai: 1 });
    recent.push(now()); groupAskAt.set(key, recent);
    res.json({ ok: true, message: row });
  } catch (e) { res.status(e.code === 'AI_NOT_CONFIGURED' ? 503 : 502).json({ code: e.code || 'AI_ERR', msg: e.message }); }
});

/* ---------------- 工具箱 / 写作类 ---------------- */
const TOOL_PROMPTS = {
  polish: t => ['把下面这段话润色得更自然得体，只输出润色结果：', t],
  translate: t => ['把下面内容翻译：中文译成英文，英文译成中文，只输出译文：', t],
  summarize: t => ['用 3 句话以内总结下面内容：', t],
  expand: t => ['把下面内容扩写得更丰富生动，保持原意：', t],
  shrink: t => ['把下面内容缩写到一半以内，保留关键信息：', t],
  emotion: t => ['分析下面这段话的情绪倾向（积极/中性/消极）与可能的语气，给出简短判断与依据：', t],
  correct: t => ['纠正下面文本中的错别字与语法错误，只输出修正后的文本：', t],
  style_funny: t => ['把下面这段话改写成搞笑幽默的风格：', t],
  style_gentle: t => ['把下面这段话改写成温柔体贴的风格：', t],
  style_formal: t => ['把下面这段话改写成正式得体的风格：', t],
  style_literary: t => ['把下面这段话改写成文艺优美的风格：', t],
  moment_write: (t, style) => [`写一条适合发朋友圈/动态的短文案，风格：${style || '阳光'}，主题或关键词：${t || '日常'}。只输出文案本身。`, ''],
  comment_write: t => ['给这条动态写一句自然的评论，不要太刻意：动态内容：', t],
  sign_write: () => ['生成 3 个简短有个性的个人签名候选，每个一行，用「---」分隔，不要编号。', ''],
  name_gen: t => ['根据关键词生成 5 个好听的网名/群名候选，每个一行，用「---」分隔，不要编号。关键词：', t],
  gb_write: t => ['写一句温暖自然的留言板留言，主题：', t || '问候'],
  ks_title: t => ['为这个短视频生成 3 组标题+简介+话题标签候选，每组之间用「---」分隔。视频内容描述：', t],
  ks_summary: t => ['用 3 句话以内总结这个短视频的内容看点与主题。视频内容描述：', t], // (38·B) 快刷单视频总结，走视频模型链
  ks_danmaku: t => ['为这个视频生成 5 条有趣自然的弹幕候选，每条一行，用「---」分隔。视频内容：', t],
  ks_comment: t => ['为这个视频生成 3 条不同风格的评论候选（夸赞/玩梗/共鸣），每条一行，用「---」分隔。视频内容：', t],
  code_help: t => ['解释下面代码的作用并指出可能的错误与修复办法，用简洁的中文：', t],
  study: t => ['用通俗易懂的方式解答下面的学习问题，给出要点：', t],
  plan_gen: t => ['为下面的目标生成一个可执行的分步计划，步骤简洁明确：', t],
};
router.post('/tool', async (req, res) => {
  const u = me(req.userId); const b = req.body || {};
  const tool = String(b.tool || '');
  const featKey = tool.startsWith('style_') || ['polish', 'expand', 'shrink', 'correct', 'moment_write', 'comment_write', 'sign_write', 'name_gen', 'gb_write', 'ks_title', 'ks_danmaku', 'ks_comment', 'ks_summary'].includes(tool) ? 'writing' : 'butler';
  if (gateOr(res, u, featKey)) return;
  const fn = TOOL_PROMPTS[tool];
  if (!fn) return res.status(400).json({ msg: '工具不存在' });
  const text = String(b.text || '').slice(0, 4000);
  if (inputBlocked(res, text)) return;
  const [pre, post] = fn(text, String(b.style || ''));
  try {
    /* (38·B) ks_summary 走视频链；响应标注实际所用模型与是否回退 */
    const r = await ask(u, 'tool:' + tool, [{ role: 'system', content: SYS_BASE }, { role: 'user', content: pre + text + post }], { behaviorKind: tool, role: tool === 'ks_summary' ? 'video' : null });
    const out = r.text.trim();
    const candidates = out.includes('---') ? out.split('---').map(s => s.trim()).filter(Boolean) : null;
    res.json({ text: out, candidates, used_model: r.model || '', used_role: r.used_role || '', fallback_from: r.fallback_from || null });
  } catch (e) { res.status(e.code === 'AI_NOT_CONFIGURED' ? 503 : 502).json({ code: e.code || 'AI_ERR', msg: e.message }); }
});

/* ---------------- 识图 ---------------- */
router.post('/vision', async (req, res) => {
  const u = me(req.userId); const b = req.body || {};
  if (gateOr(res, u, 'vision')) return;
  if (core.cfg().ai_multimodal !== '1' || !core.cfg().ai_vision_model) return res.status(400).json({ code: 'AI_VISION_OFF', msg: '管理员未开启多模态或未配置视觉模型' });
  let dataUrl = String(b.image_data || '');
  if (!dataUrl && b.image_url) {
    const rel = String(b.image_url).replace(/^\/uploads\//, '');
    const ownFile = (() => { try { return !!db.prepare('SELECT 1 FROM upload_ledger WHERE user_id=? AND url=?').get(req.userId, '/uploads/' + rel); } catch { return false; } })();
    if (ownFile && /^[a-zA-Z0-9._/-]+$/.test(rel) && !rel.includes('..')) { // 只能识自己上传的图片
      const fp = path.join(__dirname, '..', '..', 'uploads', rel);
      try { if (fs.statSync(fp).size <= 6 * 1024 * 1024) { const buf = fs.readFileSync(fp); const ext = path.extname(fp).slice(1).toLowerCase() || 'jpeg'; dataUrl = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,` + buf.toString('base64'); } } catch {}
    }
  }
  if (!dataUrl.startsWith('data:image/')) return res.status(400).json({ msg: '图片无效（仅支持站内图片或直接上传的图片数据）' });
  if (dataUrl.length > 8 * 1024 * 1024) return res.status(400).json({ msg: '图片太大' });
  const q = String(b.question || '描述这张图片的内容').slice(0, 500);
  try {
    const r = await ask(u, 'vision', [{ role: 'user', content: [{ type: 'text', text: q }, { type: 'image_url', image_url: { url: dataUrl } }] }], { vision: true, behaviorKind: 'vision' });
    res.json({ text: r.text });
  } catch (e) { res.status(e.code === 'AI_NOT_CONFIGURED' ? 503 : 502).json({ code: e.code || 'AI_ERR', msg: e.message }); }
});

/* ---------------- 象棋复盘 / 股票简报 ---------------- */
router.post('/chess-review', async (req, res) => {
  const u = me(req.userId); if (gateOr(res, u, 'chess')) return;
  const moves = Array.isArray((req.body || {}).moves) ? req.body.moves.slice(0, 300).map(String) : [];
  if (!moves.length) return res.status(400).json({ msg: '没有棋谱' });
  try {
    const r = await ask(u, 'chess', [{ role: 'system', content: SYS_BASE + '\n你是中国象棋讲解员。只讲解思路与关键步，不替任何一方实际走棋（走棋由站内自研引擎负责）。' }, { role: 'user', content: `这是一局中国象棋的棋谱（步序）：${moves.join('；')}。结果：${String((req.body || {}).result || '未知')}。请做复盘讲解：关键转折、双方思路、可改进之处，并给一句残局/开局思路建议。` }], { behaviorKind: 'chess' });
    res.json({ text: r.text });
  } catch (e) { res.status(e.code === 'AI_NOT_CONFIGURED' ? 503 : 502).json({ code: e.code || 'AI_ERR', msg: e.message }); }
});
router.post('/stock-brief', async (req, res) => {
  const u = me(req.userId); if (gateOr(res, u, 'stock')) return;
  const T = require('../utils/stock-trade'); const market = require('../utils/market');
  const acc = T.accountOf(req.userId);
  const holds = acc ? db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND shares>0').all(req.userId) : [];
  const watch = db.prepare('SELECT stock_key FROM stock_watch WHERE user_id=?').all(req.userId).map(r => r.stock_key);
  const brief = { cash_cents: acc ? acc.cash_cents : 0, holdings: holds.map(h => { const st = T.findStock(h.code_key); const q = st ? market.quote(st) : null; return { name: st ? st.name : h.code_key, code: h.code_key, shares: h.shares, price_cents: q ? q.price_cents : null }; }), watch };
  if (inputBlocked(res, String((req.body || {}).question || ''))) return;
  try {
    const r = await ask(u, 'stock', [{ role: 'system', content: '你只能基于给定的站内模拟行情数据做整理与概览。严禁预测涨跌、严禁给出买入/卖出建议、严禁承诺收益。每次回复末尾必须带：站内模拟数据 · AI 分析仅供参考，不构成投资建议。' }, { role: 'user', content: `站内模拟数据：${JSON.stringify(brief)}。用户问题：${String((req.body || {}).question || '给我一份持仓与自选概览简报')}` }], { behaviorKind: 'stock' });
    res.json({ text: core.filterStockOutput(r.text), data: brief, disclaimer: '站内模拟数据 · AI 分析仅供参考，不构成投资建议' });
  } catch (e) { res.status(e.code === 'AI_NOT_CONFIGURED' ? 503 : 502).json({ code: e.code || 'AI_ERR', msg: e.message }); }
});

/* ---------------- AI 客服（36 新口径：全体登录用户可用） ----------------
   FAQ 关键词静态答疑不依赖模型——档位 0 / 未配 Key 时仍可用；
   模型答疑走 gateSupport：不受 SVIP 资格与用户 AI 开关影响，仅受总开关/档位 0/配置/额度约束。 */
const SUPPORT_SYS = K.SUPPORT_SYS;

/* (156) 前台客服用户级操控：只限本人 uid，服务端校验；红线拒绝；解决不了建任务交后台模型判定 */
const tasks156 = require('../utils/ai-tasks156');
const yuanS = c => '¥' + (Number(c || 0) / 100).toFixed(2);
async function supportAction156(u, q) {
  const uid = u.id;
  if (tasks156.REDLINE.test(q) || /帮我(改|调|加).*余额|把.*封了|封禁.*账号/.test(q)) {
    tasks156.slog(uid, 'redline_reject', q.slice(0, 80));
    return { text: '这个我不能做：客服不能调钱、封他人、改他人资料、看他人隐私或绕支付密码，也不能做违法违规的事。你自己的问题我可以查、可以提交任务给后台处理。', source: 'action', card: { title: '已拒绝越权请求', ok: false }, actions: [] };
  }
  let m;
  if (/余额|钱包.*多少|我有多少钱/.test(q) && !/怎么|如何/.test(q)) {
    const w = db.prepare('SELECT balance_cents, frozen_cents FROM wallets WHERE user_id=?').get(uid);
    const tx = db.prepare('SELECT type, amount_cents, note, created_at FROM wallet_txns WHERE user_id=? ORDER BY id DESC LIMIT 3').all(uid);
    tasks156.slog(uid, 'query_balance', '');
    return { text: `你的余额 ${yuanS(w ? w.balance_cents : 0)}${w && w.frozen_cents ? '，冻结 ' + yuanS(w.frozen_cents) : ''}。最近流水：${tx.length ? tx.map(t => `${t.type} ${t.amount_cents >= 0 ? '+' : ''}${yuanS(t.amount_cents)}`).join('；') : '暂无'}。`, source: 'action', card: { title: '我的钱包', ok: true }, actions: [{ id: 'wallet', label: '打开钱包' }] };
  }
  if (/账单|流水|明细/.test(q)) {
    const tx = db.prepare('SELECT type, amount_cents, note, created_at FROM wallet_txns WHERE user_id=? ORDER BY id DESC LIMIT 5').all(uid);
    return { text: tx.length ? '最近5笔：\n' + tx.map(t => `${new Date(t.created_at).toLocaleString('zh-CN')} ${t.type} ${t.amount_cents >= 0 ? '+' : ''}${yuanS(t.amount_cents)} ${t.note || ''}`).join('\n') : '暂无账单流水。', source: 'action', card: { title: '我的账单', ok: true }, actions: [{ id: 'wallet', label: '打开钱包' }] };
  }
  if (/贷款|还款|欠款/.test(q) && /查|多少|我的|还款/.test(q)) {
    const rows = db.prepare("SELECT principal_cents, repaid_cents, status, due_at FROM loans WHERE user_id=? AND status='active' ORDER BY id DESC LIMIT 5").all(uid);
    return { text: rows.length ? '进行中贷款：\n' + rows.map(r => `本金 ${yuanS(r.principal_cents)}，已还 ${yuanS(r.repaid_cents)}，到期 ${new Date(r.due_at).toLocaleDateString('zh-CN')}`).join('\n') + '\n还款在钱包/金融中心操作，我不能代还款。' : '你当前没有进行中的贷款。', source: 'action', card: { title: '我的贷款', ok: true }, actions: [{ id: 'wallet', label: '打开钱包' }] };
  }
  if (/订单/.test(q)) {
    const rows = db.prepare('SELECT item_name, price_cents, status, created_at FROM shop_orders WHERE user_id=? ORDER BY id DESC LIMIT 5').all(uid);
    return { text: rows.length ? '最近订单：\n' + rows.map(r => `${r.item_name || '商品'} ${yuanS(r.price_cents)} 状态 ${r.status}`).join('\n') : '暂无商城订单。', source: 'action', card: { title: '我的订单', ok: true }, actions: [{ id: 'shop', label: '去商城' }] };
  }
  if (/为什么.*(封|冻结)|封禁原因|冻结原因|账号.*状态/.test(q)) {
    return { text: `你的账号状态：${u.status}${u.banned_reason ? '，原因：' + u.banned_reason : ''}${Number(u.wallet_frozen) === 1 ? '，钱包已冻结' + (u.wallet_frozen_reason ? '（' + u.wallet_frozen_reason + '）' : '') : ''}。不服可以发「申诉：理由」我帮你提交。`, source: 'action', card: { title: '账号状态', ok: true }, actions: [] };
  }
  if (/人脸.*(状态|开通|录入)|查人脸/.test(q)) {
    let on = false; try { on = require('./face').hasTemplate(uid); } catch {}
    return { text: on ? '你已录入人脸，可用于扫脸登录/大额验证（可在人脸设置关闭）。' : '你还没录入人脸。路径：钱包 → 支付设置 → 人脸设置。账号密码永远可用，不强制扫脸。', source: 'action', card: { title: '人脸状态', ok: true }, actions: [{ id: 'face', label: '人脸设置' }] };
  }
  if (/支付密码.*(忘|重置|改)/.test(q)) {
    return { text: '支付密码我不能代改也不能绕过。请到钱包 → 支付设置，按验密/人脸流程自己重置；记不住原密码走找回流程。', source: 'action', card: { title: '支付密码引导', ok: true }, actions: [{ id: 'paysettings', label: '支付设置' }] };
  }
  if (/版本|更新/.test(q) && /查|最新|当前/.test(q)) {
    const v = require('../version');
    return { text: `当前版本 ${v.name}。App内点版本号检查更新，覆盖安装不掉登录。`, source: 'action', card: { title: '版本 ' + v.name, ok: true }, actions: [{ id: 'download', label: '下载App' }] };
  }
  if (/缓存|卡顿|闪退/.test(q)) {
    return { text: '先试：设置里清理缓存、关掉重开App、检查更新到最新版。还不行发「提交任务：问题描述」我交后台处理。', source: 'action', card: { title: '清理缓存引导', ok: true }, actions: [{ id: 'settings', label: '打开设置' }] };
  }
  if ((m = q.match(/(?:申诉|申请解冻|解冻申请)[：:\s]*(.*)/s))) {
    const r = await tasks156.createTask(uid, /解冻/.test(q) ? 'unfreeze' : 'appeal', q);
    return { text: r.ok ? `已提交${/解冻/.test(q) ? '解冻申请' : '申诉'}任务 #${r.task_id}，${r.result}` : r.msg, source: 'action', card: { title: '任务 #' + (r.task_id || ''), ok: !!r.ok }, actions: [] };
  }
  if ((m = q.match(/举报\s*(.+)/s))) {
    const r = await tasks156.createTask(uid, 'report', q);
    try { db.prepare('INSERT INTO reports(reporter_id,target_type,target_id,reason,status,created_at) VALUES(?,?,?,?,?,?)').run(uid, 'user', 0, m[1].slice(0, 200), 'pending', now()); } catch {}
    return { text: r.ok ? `举报已提交任务 #${r.task_id}，后台审核处理，不会直接处罚对方。` : r.msg, source: 'action', card: { title: '举报已提交', ok: !!r.ok }, actions: [] };
  }
  if ((m = q.match(/(?:提交任务|帮我处理|反馈|工单)[：:\s]*(.+)/s))) {
    const r = await tasks156.createTask(uid, 'task', m[1]);
    return { text: r.ok ? `任务 #${r.task_id} 已提交后台模型判定：${r.result}` : r.msg, source: 'action', card: { title: '任务 #' + (r.task_id || ''), ok: !!r.ok }, actions: [] };
  }
  return null;
}

router.post('/support', async (req, res) => {
  const u = me(req.userId); const q = String((req.body || {}).question || '').trim().slice(0, 500);
  if (!q) return res.status(400).json({ msg: '问题为空' });
  const act156 = await supportAction156(u, q);
  if (act156) return res.json({ answer: act156.text, source: act156.source, card: act156.card, actions: act156.actions });
  const hit = core.faqSearch(q);
  if (hit) return res.json({ answer: hit.a, source: 'faq', actions: K.inferActions(q, []) });
  const g = core.gateSupport(u);
  if (g) return res.json({ answer: '这个问题知识库里暂时没有收录。' + (g.code === 'AI_NOT_CONFIGURED' ? 'AI 服务尚未配置，' : g.code === 'AI_TIER_DISABLED' ? '你的 AI 智能答疑已被管理员关闭，' : '') + '你可以点「转人工」联系站长获取帮助。', source: 'fallback', code: g.code, can_escalate: true });
  if (inputBlocked(res, q)) return;
  try {
    const r = await ask(u, 'support', [{ role: 'system', content: SUPPORT_SYS }, { role: 'user', content: q }], { behaviorKind: 'support' });
    const p = K.parseActions(r.text); res.json({ answer: p.text, source: 'model', note: 'AI 生成，仅供参考', actions: K.inferActions(q, p.actions) });
  } catch (e) { res.json({ answer: 'AI 服务暂时不可用，你可以点「转人工」联系站长获取帮助。', source: 'fallback', can_escalate: true }); }
});
/* 客服会话（联系人形态）：历史与管家/支付/通知按 contact 隔离 */
router.get('/support/history', (req, res) => {
  const rows = db.prepare("SELECT role, content, created_at FROM ai_chats WHERE user_id=? AND contact='support' ORDER BY id DESC LIMIT 100").all(req.userId).reverse();
  res.json({ rows });
});
router.post('/support/send', async (req, res) => {
  const u = me(req.userId);
  const content = String((req.body || {}).content || '').trim().slice(0, core.maxInputLen(u));
  if (!content) return res.status(400).json({ msg: '内容为空' });
  if (inputBlocked(res, content)) return;
  const act156 = await supportAction156(u, content);
  db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?,?,?,?,'support')").run(req.userId, 'user', content, now());
  if (act156) {
    db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?,?,?,?,'support')").run(req.userId, 'assistant', act156.text, now());
    return res.json({ text: act156.text, source: act156.source, card: act156.card, actions: act156.actions });
  }
  const hit = core.faqSearch(content);
  if (hit) {
    db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?,?,?,?,'support')").run(req.userId, 'assistant', hit.a, now());
    return res.json({ text: hit.a, source: 'faq', actions: K.inferActions(content, []) });
  }
  const g = core.gateSupport(u);
  if (g) return deny(res, g);
  const hist = db.prepare("SELECT role, content FROM ai_chats WHERE user_id=? AND contact='support' AND role IN ('user','assistant') ORDER BY id DESC LIMIT 12").all(req.userId).reverse();
  const full = [{ role: 'system', content: SUPPORT_SYS }, ...hist.slice(0, -1), { role: 'user', content }];
  const wantStream = (req.body || {}).stream !== false && core.cfg().ai_stream === '1';
  try {
    if (wantStream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      const r = await ask(u, 'support', full, { onChunk: d => { try { res.write('data: ' + JSON.stringify({ t: d }) + '\n\n'); } catch {} }, behaviorKind: 'support' });
      if (r.empty) r.text = '这次没能生成回复：模型没有返回正文内容。请稍后再试。';
      const p = K.parseActions(r.text); r.text = p.text;
      db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?,?,?,?,'support')").run(req.userId, 'assistant', r.text, now());
      res.write('data: ' + JSON.stringify({ done: true, text: r.text, source: 'model', actions: K.inferActions(content, p.actions) }) + '\n\n'); res.end();
    } else {
      const r = await ask(u, 'support', full, { behaviorKind: 'support' });
      if (r.empty) r.text = '这次没能生成回复：模型没有返回正文内容。请稍后再试。';
      const p = K.parseActions(r.text); r.text = p.text;
      db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?,?,?,?,'support')").run(req.userId, 'assistant', r.text, now());
      res.json({ text: r.text, source: 'model', actions: K.inferActions(content, p.actions) });
    }
  } catch (e) { if (!res.headersSent) res.status(e.code === 'AI_NOT_CONFIGURED' ? 503 : 502).json({ code: e.code || 'AI_ERR', msg: e.message }); else { try { res.end(); } catch {} } }
});
/* 转人工：进既有反馈队列（feedbacks，不新建第二套工单）+ 站长提醒（灵动通知条事件 + Web Push） */
router.post('/support/escalate', (req, res) => {
  const u = me(req.userId);
  const question = String((req.body || {}).question || '').trim().slice(0, 500);
  const lastQ = question || (db.prepare("SELECT content FROM ai_chats WHERE user_id=? AND contact='support' AND role='user' ORDER BY id DESC LIMIT 1").get(req.userId) || {}).content || '（未填写具体问题）';
  const content = '【AI 客服转人工】' + String(lastQ);
  const info = db.prepare("INSERT INTO feedbacks (user_id, content, status, category, media, title, created_at) VALUES (?,?, 'submitted', 'support', '[]', 'AI 客服转人工', ?)").run(req.userId, content, now());
  const ticketId = Number(info.lastInsertRowid);
  const card = JSON.stringify({ ticket_card: { id: ticketId, status: 'submitted', text: '已提交，站长会处理' } });
  db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?, 'system', ?, ?, 'support')").run(req.userId, card, now());
  try { require('../utils/activities').notifyGlobal({ type: 'message', title: 'AI 客服转人工工单', subtitle: `用户 ${u.username || req.userId} 提交了工单 #${ticketId}，请在反馈处理中查看`, priority: 30, payload: { tab: 'feedbacks' } }); } catch {}
  try {
    const push = require('../utils/push');
    const admins = db.prepare("SELECT id FROM users WHERE role IN ('owner','admin') AND status='active'").all();
    for (const a of admins) push.sendToUser(a.id, { title: 'AI 客服转人工', body: `用户 ${u.username || ''} 提交了工单 #${ticketId}，请在后台反馈处理中跟进` }).catch(() => {});
  } catch {}
  res.json({ ok: true, ticket_id: ticketId });
});

/* ---------------- 支付助手（36·B3：只读顾问，无任何资金写工具） ---------------- */
const PAY_SYS = SYS_BASE + '\n你是小聊的「支付助手」，只做只读答疑：解释钱包余额口径（余额以服务器账本为准，可在钱包页看零钱明细逐笔核对）、引导用户查看零钱明细/账单、说明人脸支付的开通与删除路径（钱包 → 支付设置 → 人脸设置）、红包规则（24 小时未领取自动退回）、座驾商城规则。你没有任何资金操作工具，不能代用户转账、付款、改余额；遇到要求动钱的请求，明确说明你做不到并引导用户自己在钱包页操作。';
router.get('/pay/history', (req, res) => {
  const rows = db.prepare("SELECT role, content, created_at FROM ai_chats WHERE user_id=? AND contact='pay' ORDER BY id DESC LIMIT 100").all(req.userId).reverse();
  res.json({ rows });
});
router.post('/pay/send', async (req, res) => {
  const u = me(req.userId);
  const content = String((req.body || {}).content || '').trim().slice(0, core.maxInputLen(u));
  if (!content) return res.status(400).json({ msg: '内容为空' });
  if (inputBlocked(res, content)) return;
  const g = core.gateSupport(u);
  if (g) return deny(res, g);
  db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?,?,?,?,'pay')").run(req.userId, 'user', content, now());
  const hist = db.prepare("SELECT role, content FROM ai_chats WHERE user_id=? AND contact='pay' AND role IN ('user','assistant') ORDER BY id DESC LIMIT 12").all(req.userId).reverse();
  const full = [{ role: 'system', content: PAY_SYS }, ...hist.slice(0, -1), { role: 'user', content }];
  const wantStream = (req.body || {}).stream !== false && core.cfg().ai_stream === '1';
  try {
    if (wantStream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      const r = await ask(u, 'pay_assistant', full, { onChunk: d => { try { res.write('data: ' + JSON.stringify({ t: d }) + '\n\n'); } catch {} } });
      if (r.empty) r.text = '这次没能生成回复：模型没有返回正文内容。请稍后再试。'; // (38·F)
      db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?,?,?,?,'pay')").run(req.userId, 'assistant', r.text, now());
      res.write('data: ' + JSON.stringify({ done: true, text: r.text }) + '\n\n'); res.end();
    } else {
      const r = await ask(u, 'pay_assistant', full, {});
      if (r.empty) r.text = '这次没能生成回复：模型没有返回正文内容。请稍后再试。'; // (38·F)
      db.prepare("INSERT INTO ai_chats (user_id, role, content, created_at, contact) VALUES (?,?,?,?,'pay')").run(req.userId, 'assistant', r.text, now());
      res.json({ text: r.text });
    }
  } catch (e) { if (!res.headersSent) res.status(e.code === 'AI_NOT_CONFIGURED' ? 503 : 502).json({ code: e.code || 'AI_ERR', msg: e.message }); else { try { res.end(); } catch {} } }
});

/* ---------------- 审核通知助手（36·B4：系统通知会话，只读列表） ---------------- */
router.get('/notify/list', (req, res) => {
  const rows = db.prepare("SELECT id, content, created_at FROM ai_chats WHERE user_id=? AND contact='notify' ORDER BY id DESC LIMIT 50").all(req.userId);
  res.json({ rows: rows.map(r => { let card = null; try { card = JSON.parse(r.content); } catch {} return { id: r.id, card, created_at: r.created_at }; }) });
});

/* ---------------- 管家 Agent ----------------
   工具执行：读类直接执行；发送/改状态类必须经确认卡（前端确认后调 /agent/confirm）；
   代付额度内的商城购买/模拟股票可免确认（走 /agent/pay-*，服务端校验授权与双上限）。
   永久禁止（硬编码）：delete_others_data / read_others_chat / transfer_no_confirm / change_admin_settings / ban_user / bypass_review。 */
const BANNED_TOOLS = ['delete_others_data', 'read_others_chat', 'transfer_no_confirm', 'change_admin_settings', 'ban_user', 'bypass_review', 'delete_data', 'modify_balance'];
function agentLog(uid, planId, tool, summary, risk, result) {
  try { db.prepare('INSERT INTO ai_agent_logs (user_id, plan_id, tool, summary, risk, result, created_at) VALUES (?,?,?,?,?,?,?)').run(uid, planId || 0, tool, String(summary || '').slice(0, 300), risk || 'low', result ? JSON.stringify(result).slice(0, 500) : '', now()); } catch {}
}
function friendOf(uid, targetId) { return !!db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(uid, targetId); }
function deliverPrivate(uid, targetId, type, content) {
  const info = db.prepare('INSERT INTO messages (from_id, to_id, type, content, created_at) VALUES (?,?,?,?,?)').run(uid, targetId, type, content, now());
  const row = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(info.lastInsertRowid));
  const i = io();
  /* 房间名与事件名须与 sockets.js 一致：room:user:<id> + private:new/private:echo
     （旧版 user:<id>/message:new 无人监听，AI 代发消息对方不实时收到） */
  if (i) { i.to('room:user:' + targetId).emit('private:new', row); i.to('room:user:' + uid).emit('private:echo', row); }
  return row;
}
function execTool(uid, tool, args) {
  args = args || {};
  if (BANNED_TOOLS.includes(tool)) { agentLog(uid, 0, tool, '尝试调用永久禁止工具', 'banned', { ok: false, msg: '该操作被永久禁止' }); return { ok: false, banned: true, msg: '该操作不在 AI 管家的权限范围内（永久禁止）' }; }
  switch (tool) {
    case 'send_message': {
      const tid = Number(args.to_id); const content = String(args.content || '').trim().slice(0, 2000);
      if (!tid || !content) return { ok: false, msg: '参数不完整' };
      if (!friendOf(uid, tid)) return { ok: false, msg: '对方不是你的好友，无法发送' };
      const row = deliverPrivate(uid, tid, 'text', content);
      return { ok: true, msg: '消息已发送', message_id: row.id };
    }
    case 'forward_message': {
      const mid = Number(args.message_id); const tid = Number(args.to_id);
      const m = db.prepare('SELECT * FROM messages WHERE id=? AND (from_id=? OR to_id=?)').get(mid, uid, uid);
      if (!m) return { ok: false, msg: '只能转发你参与的会话消息' };
      if (!friendOf(uid, tid)) return { ok: false, msg: '对方不是你的好友' };
      const row = deliverPrivate(uid, tid, m.type, m.content);
      return { ok: true, msg: '已转发', message_id: row.id };
    }
    case 'recall_own_message': {
      const mid = Number(args.message_id);
      const m = db.prepare('SELECT * FROM messages WHERE id=? AND from_id=?').get(mid, uid);
      if (!m) return { ok: false, msg: '只能撤回你自己发的消息' };
      if (now() - m.created_at > 2 * 60000) return { ok: false, msg: '超过 2 分钟，无法撤回' };
      db.prepare('UPDATE messages SET recalled=1 WHERE id=?').run(mid);
      const i = io(); if (i) { i.to('room:user:' + m.to_id).emit('message:recalled', { kind: 'private', id: mid, from: uid }); i.to('room:user:' + uid).emit('message:recalled', { kind: 'private', id: mid, from: uid }); }
      return { ok: true, msg: '已撤回' };
    }
    case 'start_call': {
      const tid = Number(args.to_id);
      if (!friendOf(uid, tid)) return { ok: false, msg: '对方不是你的好友' };
      const meRow = me(uid);
      const i = io(); if (i) i.to('room:user:' + tid).emit('call:invite', { from: uid, name: meRow.username, video: args.media === 'video', viaAi: true }); /* 前端来电卡读 d.name/d.video */
      deliverPrivate(uid, tid, 'text', '[通话邀请] 我通过 AI 管家向你发起了通话邀请，打开聊天即可接通。');
      return { ok: true, msg: '已向对方发出通话邀请（对方接听后请在聊天页接通）' };
    }
    case 'create_schedule_msg': {
      const tid = Number(args.to_id); const content = String(args.content || '').trim().slice(0, 1000); const at = Number(args.send_at);
      if (!friendOf(uid, tid)) return { ok: false, msg: '对方不是你的好友' };
      if (!content || !at || at < now()) return { ok: false, msg: '定时时间或内容不对' };
      db.prepare('INSERT INTO scheduled_msgs (from_id, to_id, content, send_at, created_at) VALUES (?,?,?,?,?)').run(uid, tid, content, at, now());
      return { ok: true, msg: '定时消息已创建' };
    }
    case 'create_todo': {
      const title = String(args.title || '').trim().slice(0, 100); const at = Number(args.at) || now() + 3600000;
      if (!title) return { ok: false, msg: '待办标题为空' };
      db.prepare('INSERT INTO reminders (user_id, title, at, done, created_at) VALUES (?,?,?,0,?)').run(uid, title, at, now());
      return { ok: true, msg: '待办已创建' };
    }
    case 'guestbook_post': {
      const content = String(args.content || '').trim().slice(0, 500);
      if (!content) return { ok: false, msg: '留言为空' };
      db.prepare('INSERT INTO gb_posts (wall_type, wall_id, from_id, content, images, reply_to, status, created_at) VALUES (?,?,?,?,?,?,?,?)').run('public', 0, uid, content, '[]', 0, 'ok', now());
      return { ok: true, msg: '留言已发布到公共留言墙' };
    }
    case 'publish_moment': {
      const content = String(args.content || '').trim().slice(0, 1000);
      if (!content) return { ok: false, msg: '动态内容为空' };
      db.prepare("INSERT INTO moments (user_id, content, images, videos, visibility, created_at) VALUES (?,?, '[]', '[]', 'public', ?)").run(uid, content, now());
      return { ok: true, msg: '动态已发布' };
    }
    case 'add_friend': {
      const tid = Number(args.to_id);
      const t = db.prepare("SELECT id FROM users WHERE id=? AND status='active'").get(tid);
      if (!t) return { ok: false, msg: '用户不存在' };
      if (friendOf(uid, tid)) return { ok: false, msg: '已经是好友了' };
      const ex = db.prepare("SELECT id FROM friend_requests WHERE from_id=? AND to_id=? AND status='pending'").get(uid, tid);
      if (!ex) db.prepare("INSERT INTO friend_requests (from_id, to_id, message, status, created_at) VALUES (?,?,?,'pending',?)").run(uid, tid, String(args.message || '你好，我是' + (me(uid).username || '')).slice(0, 100), now());
      const i = io(); if (i) { const c = db.prepare("SELECT COUNT(*) c FROM friend_requests WHERE to_id=? AND status='pending'").get(tid).c; i.to('room:user:' + tid).emit('friend:request', { from_id: uid, count: c }); }
      return { ok: true, msg: '好友申请已发送' };
    }
    case 'send_card': {
      const tid = Number(args.to_id); const cardUid = Number(args.card_user_id);
      if (!friendOf(uid, tid)) return { ok: false, msg: '对方不是你的好友' };
      const cardUser = db.prepare('SELECT id, username FROM users WHERE id=?').get(cardUid);
      if (!cardUser) return { ok: false, msg: '名片用户不存在' };
      const row = deliverPrivate(uid, tid, 'card', JSON.stringify({ user_id: cardUid, username: cardUser.username }));
      return { ok: true, msg: '名片已发送', message_id: row.id };
    }
    case 'set_theme': return { ok: true, msg: '已生成主题切换指令', client_action: { type: 'set_theme', value: args.theme === 'dark' ? 'dark' : 'light' } };
    case 'set_switch': {
      const key = String(args.key || '');
      if (key === 'push_detail') { db.prepare('UPDATE users SET push_show_detail=? WHERE id=?').run(args.value ? 1 : 0, uid); return { ok: true, msg: '通知详情显示已' + (args.value ? '开启' : '关闭') }; }
      if (key === 'particle') { db.prepare('UPDATE users SET particle_dissolve_harmony=? WHERE id=?').run(args.value ? 1 : 0, uid); return { ok: true, msg: '粒子消散已' + (args.value ? '开启' : '关闭') }; }
      return { ok: false, msg: '不支持的开关：' + key };
    }
    case 'query_history_summary': {
      const tid = Number(args.to_id);
      if (!friendOf(uid, tid)) return { ok: false, msg: '只能查询你与好友的会话' };
      const rows = db.prepare('SELECT from_id, type, content, created_at FROM messages WHERE ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?)) AND recalled=0 ORDER BY id DESC LIMIT 30').all(uid, tid, tid, uid).reverse();
      return { ok: true, msg: `最近 ${rows.length} 条往来消息`, messages: rows.map(r => ({ from: r.from_id === uid ? '我' : '对方', type: r.type, content: String(r.content || '').slice(0, 200), at: r.created_at })) };
    }
    default: return { ok: false, msg: '未知工具：' + tool };
  }
}
const READ_TOOLS = ['query_history_summary'];
const HIGH_RISK_TOOLS = ['recall_own_message'];
/* 规则解析（无模型时兜底）+ 模型解析（配置后优先） */
function ruleParse(uid, text) {
  const t = String(text || '').trim();
  const steps = [];
  const friendByName = name => { const r = db.prepare('SELECT f.friend_id id, u.username FROM friends f JOIN users u ON u.id=f.friend_id WHERE f.user_id=? AND u.username=?').get(uid, name); return r; };
  let m;
  if ((m = t.match(/^(?:给|向)(.+?)发(?:送)?(?:消息|信息)[：:](.+)$/s))) { const f = friendByName(m[1].trim()); if (f) steps.push({ tool: 'send_message', args: { to_id: f.id, content: m[2].trim() }, label: `给 ${f.username} 发送消息：${m[2].trim().slice(0, 40)}` }); }
  else if ((m = t.match(/^提醒我(.+)$/))) steps.push({ tool: 'create_todo', args: { title: m[1].trim(), at: now() + 3600000 }, label: '创建待办：' + m[1].trim() });
  else if ((m = t.match(/^发(?:一条)?动态[：:](.+)$/s))) steps.push({ tool: 'publish_moment', args: { content: m[1].trim() }, label: '发布动态：' + m[1].trim().slice(0, 40) });
  else if ((m = t.match(/^在留言墙留言[：:](.+)$/s))) steps.push({ tool: 'guestbook_post', args: { content: m[1].trim() }, label: '留言墙留言：' + m[1].trim().slice(0, 40) });
  else if (/深色|暗色|夜间/.test(t) && /切换|换|主题/.test(t)) steps.push({ tool: 'set_theme', args: { theme: 'dark' }, label: '切换到深色主题' });
  else if (/浅色|亮色|日间/.test(t) && /切换|换|主题/.test(t)) steps.push({ tool: 'set_theme', args: { theme: 'light' }, label: '切换到浅色主题' });
  return steps;
}
router.post('/agent/command', async (req, res) => {
  const u = me(req.userId);
  if (gateOr(res, u, 'butler')) return;
  const text = String((req.body || {}).text || '').trim().slice(0, 1000);
  if (!text) return res.status(400).json({ msg: '指令为空' });
  if (inputBlocked(res, text)) return;
  let steps = ruleParse(req.userId, text);
  let via = 'rule';
  if (!steps.length && core.configured()) {
    try {
      const friends = db.prepare('SELECT f.friend_id id, u.username FROM friends f JOIN users u ON u.id=f.friend_id WHERE f.user_id=? LIMIT 50').all(req.userId);
      const r = await ask(u, 'agent_parse', [{ role: 'system', content: '你负责把用户指令解析为工具调用计划。可用工具：send_message{to_id,content}、create_todo{title,at}、publish_moment{content}、guestbook_post{content}、add_friend{to_id}、set_theme{theme}、query_history_summary{to_id}。好友列表（id+昵称）：' + JSON.stringify(friends) + '。只输出 JSON 数组（每项 {tool,args,label}），无法解析时输出 []。不要输出任何解释。' }, { role: 'user', content: text }], { behaviorKind: 'agent' });
      const jm = r.text.match(/\[[\s\S]*\]/);
      if (jm) { const arr = JSON.parse(jm[0]); if (Array.isArray(arr)) { steps = arr.filter(s => s && s.tool && !BANNED_TOOLS.includes(s.tool)).slice(0, 6).map(s => ({ tool: String(s.tool), args: s.args || {}, label: String(s.label || s.tool).slice(0, 80) })); via = 'model'; } }
    } catch {}
  }
  if (!steps.length) return res.json({ ok: false, msg: '没有理解这条指令。可以试试：「给XX发消息：内容」「提醒我XXX」「发动态：内容」「切换深色主题」', via });
  const planInfo = db.prepare("INSERT INTO ai_agent_plans (user_id, title, steps, status, created_at, updated_at) VALUES (?,?,?,?,?,?)").run(req.userId, text.slice(0, 60), '[]', 'running', now(), now());
  const planId = Number(planInfo.lastInsertRowid);
  const outSteps = steps.map((s, i) => {
    const needsConfirm = !READ_TOOLS.includes(s.tool);
    const risk = HIGH_RISK_TOOLS.includes(s.tool) ? 'high' : (needsConfirm ? 'mid' : 'low');
    const step = { idx: i, tool: s.tool, args: s.args, label: s.label, needs_confirm: needsConfirm, risk, status: 'pending' };
    if (!needsConfirm) { const r = execTool(req.userId, s.tool, s.args); step.status = r.ok ? 'done' : 'failed'; step.result = r; agentLog(req.userId, planId, s.tool, s.label, risk, r); }
    else agentLog(req.userId, planId, s.tool, s.label + '（待确认）', risk, { pending: true });
    return step;
  });
  db.prepare('UPDATE ai_agent_plans SET steps=?, updated_at=? WHERE id=?').run(JSON.stringify(outSteps), now(), planId);
  res.json({ ok: true, plan_id: planId, via, steps: outSteps });
});
router.post('/agent/confirm', (req, res) => {
  const u = me(req.userId);
  if (!core.eligible(u) || Number(u.ai_enabled) !== 1) return res.status(403).json({ msg: 'AI 功能未开启' });
  /* (37·D) 人脸确认：前端选了「人脸确认」时带 face_ticket（purpose='guard' 一次性票据，由 /api/face/verify 签发）。
     票据无效/过期/被伪造 → 拦截执行；人脸特征数据不进入任何 AI 调用载荷（本接口只消费票据字符串）。 */
  const faceTicket = (req.body || {}).face_ticket;
  if (faceTicket !== undefined && faceTicket !== null && faceTicket !== '') {
    let okTicket = false;
    try { okTicket = require('./face').consumeTicket(String(faceTicket), req.userId, 'guard'); } catch {}
    if (!okTicket) return res.status(403).json({ code: 'FACE_INVALID', msg: '人脸核验未通过或票据已过期，请重新核验' });
  }
  const planId = Number((req.body || {}).plan_id); const idx = Number((req.body || {}).step);
  const plan = db.prepare('SELECT * FROM ai_agent_plans WHERE id=? AND user_id=?').get(planId, req.userId);
  if (!plan) return res.status(404).json({ msg: '任务不存在' });
  if (plan.status === 'cancelled') return res.status(400).json({ msg: '任务已取消' });
  const steps = safeArr(plan.steps);
  const step = steps[idx];
  if (!step) return res.status(400).json({ msg: '步骤不存在' });
  if (step.status === 'done') return res.json({ ok: true, step });
  const r = execTool(req.userId, step.tool, step.args);
  step.status = r.ok ? 'done' : 'failed'; step.result = r;
  agentLog(req.userId, planId, step.tool, step.label, step.risk, r);
  if (steps.every(s => s.status === 'done' || s.status === 'failed')) db.prepare("UPDATE ai_agent_plans SET status='done', steps=?, updated_at=? WHERE id=?").run(JSON.stringify(steps), now(), planId);
  else db.prepare('UPDATE ai_agent_plans SET steps=?, updated_at=? WHERE id=?').run(JSON.stringify(steps), now(), planId);
  res.json({ ok: r.ok, step, client_action: r.client_action || null });
});
router.post('/agent/cancel', (req, res) => {
  const planId = Number((req.body || {}).plan_id);
  db.prepare("UPDATE ai_agent_plans SET status='cancelled', updated_at=? WHERE id=? AND user_id=?").run(now(), planId, req.userId);
  agentLog(req.userId, planId, 'cancel', '用户取消任务', 'low', { ok: true });
  res.json({ ok: true });
});
router.get('/agent/logs', (req, res) => {
  const rows = db.prepare('SELECT id, plan_id, tool, summary, risk, result, created_at FROM ai_agent_logs WHERE user_id=? ORDER BY id DESC LIMIT 50').all(req.userId);
  res.json({ rows });
});

/* ---------------- AI 代付（商城 / 模拟股票；转账与红包永不免密，不在此实现） ---------------- */
function payDailyUsed(uid) {
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const rows = db.prepare("SELECT result FROM ai_agent_logs WHERE user_id=? AND tool IN ('pay_shop','pay_stock') AND created_at>=?").all(uid, dayStart.getTime());
  let sum = 0;
  for (const r of rows) { try { const j = JSON.parse(r.result || '{}'); if (j.amount_cents) sum += j.amount_cents; } catch {} }
  return sum;
}
function payCheck(u, amountCents) {
  if (Number(u.ai_pay_on) !== 1) return { ok: false, code: 'AI_PAY_OFF', msg: 'AI 代付未开启（在设置中开启 AI 代付授权）' };
  if (!(amountCents > 0)) return { ok: false, msg: '金额不对' };
  if (Number(u.ai_pay_single) > 0 && amountCents > Number(u.ai_pay_single)) return { ok: false, code: 'AI_PAY_OVER_SINGLE', msg: '超过 AI 代付单笔上限，需要你确认' };
  if (Number(u.ai_pay_single) <= 0) return { ok: false, code: 'AI_PAY_NO_LIMIT', msg: '请先在设置中设定 AI 代付单笔上限' };
  const used = payDailyUsed(u.id);
  if (Number(u.ai_pay_daily) > 0 && used + amountCents > Number(u.ai_pay_daily)) return { ok: false, code: 'AI_PAY_OVER_DAILY', msg: '超过 AI 代付每日上限，需要你确认' };
  if (Number(u.ai_pay_daily) <= 0) return { ok: false, code: 'AI_PAY_NO_LIMIT', msg: '请先在设置中设定 AI 代付每日上限' };
  return { ok: true };
}
function notifyPay(uid, text) {
  try { const push = require('../utils/push'); push.sendToUser(uid, { title: 'AI 代付通知', body: text }).catch(() => {}); } catch {}
  const i = io(); if (i) i.to('room:user:' + uid).emit('ai:pay', { text, at: now() });
}
router.post('/agent/pay-shop', idemMiddleware('ai:agent-pay-shop'), (req, res) => {
  const u = me(req.userId);
  if (!core.eligible(u) || Number(u.ai_enabled) !== 1) return res.status(403).json({ msg: 'AI 功能未开启' });
  const itemId = String((req.body || {}).item_id || '');
  const ITEMS = require('../data/shop-items');
  const item = ITEMS.find(x => x.id === itemId) || (require('./shop').VEHICLES || []).find(x => x.id === itemId);
  if (!item) return res.status(404).json({ msg: '商品不存在（AI 代付仅支持标准商城商品）' });
  if (item.effect === 'vipday') return res.status(400).json({ msg: '会员类商品不支持 AI 代付' });
  const price = item.price_cents;
  const chk = payCheck(u, price);
  if (!chk.ok) return res.status(400).json(chk);
  const { debit, debitFailMsg, walletOf } = require('./wallet');
  if (!debit(req.userId, price, 'shop_buy', 0, item.id, 'AI代付购买：' + item.name)) return res.status(400).json({ msg: debitFailMsg(req.userId, price, 'shop_buy') });
  if (item.effect === 'growth') { try { require('../utils/growth').addGrowth(req.userId, item.growth_points || 30); } catch {} }
  else db.prepare(`INSERT INTO user_items(user_id, item_id, name, category, icon, qty, created_at) VALUES (?,?,?,?,?,1,?) ON CONFLICT(user_id, item_id) DO UPDATE SET qty = qty + 1`).run(req.userId, item.id, item.name, item.category, item.icon, now());
  const result = { ok: true, amount_cents: price, item: item.name, balance_cents: walletOf(req.userId).balance_cents };
  agentLog(req.userId, 0, 'pay_shop', 'AI 代付购买：' + item.name, 'mid', result);
  notifyPay(req.userId, `AI 管家已为你购买「${item.name}」，支付 ¥${(price / 100).toFixed(2)}`);
  res.json(result);
});
router.post('/agent/pay-stock', idemMiddleware('ai:agent-pay-stock'), (req, res) => {
  const u = me(req.userId);
  if (!core.eligible(u) || Number(u.ai_enabled) !== 1) return res.status(403).json({ msg: 'AI 功能未开启' });
  const T = require('../utils/stock-trade'); const market = require('../utils/market');
  const st = T.findStock(String((req.body || {}).code_key || ''));
  if (!st) return res.status(404).json({ msg: '股票不存在' });
  const side = (req.body || {}).side === 'sell' ? 'sell' : 'buy';
  const shares = Math.floor(Number((req.body || {}).shares) || 0);
  if (shares <= 0) return res.status(400).json({ msg: '数量不对' });
  const q = market.quote(st);
  const amount = q.price_cents * shares;
  const chk = payCheck(u, amount);
  if (!chk.ok) return res.status(400).json(chk);
  let r;
  if (side === 'buy') r = T.executeBuy(req.userId, st, shares, 1, {});
  else { const h = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? AND leverage=1 AND shares>0').get(req.userId, T.keyOf(st)); if (!h) return res.status(400).json({ msg: '没有可卖的持仓' }); r = T.executeSell(req.userId, h, Math.min(shares, h.shares), {}); }
  if (!r.ok) return res.status(400).json({ msg: r.msg || '交易失败' });
  const result = { ok: true, amount_cents: amount, stock: st.name, side, shares };
  agentLog(req.userId, 0, 'pay_stock', `AI 代付${side === 'buy' ? '买入' : '卖出'} ${st.name} ${shares} 股`, 'mid', result);
  notifyPay(req.userId, `AI 管家已为你${side === 'buy' ? '买入' : '卖出'} ${st.name} ${shares} 股，约 ¥${(amount / 100).toFixed(2)}（站内模拟）`);
  res.json(result);
});

/* ---------------- 画像（K） ---------------- */
router.post('/behavior', (req, res) => {
  const ok = core.recordBehavior(req.userId, String((req.body || {}).kind || ''), String((req.body || {}).detail || ''));
  res.json({ ok });
});
router.get('/profile', (req, res) => {
  const u = me(req.userId);
  const tags = db.prepare('SELECT category, tag, weight FROM ai_tags WHERE user_id=? ORDER BY weight DESC').all(req.userId);
  const sum = db.prepare('SELECT user_text, updated_at FROM ai_summaries WHERE user_id=?').get(req.userId);
  res.json({ optin: Number(u.ai_profile_optin) === 1, tags, summary: sum ? sum.user_text : null, empty: !tags.length });
});
router.post('/profile/regen', async (req, res) => {
  const u = me(req.userId);
  if (Number(u.ai_profile_optin) !== 1) return res.status(400).json({ msg: '请先开启「允许 AI 收集偏好生成标签」' });
  core.deriveTags(req.userId);
  const s = await core.buildSummaryModel(req.userId); /* 5.0.157 真调模型链，失败规则兜底标注 */
  res.json({ ok: true, summary: s ? s.user_text : null, source: s ? s.source : null, msg: s ? '' : '数据较少，暂时无法生成总结' });
});
router.post('/profile/clear', (req, res) => {
  db.prepare('DELETE FROM ai_tags WHERE user_id=?').run(req.userId);
  db.prepare('DELETE FROM ai_summaries WHERE user_id=?').run(req.userId);
  db.prepare('DELETE FROM ai_tag_events WHERE user_id=?').run(req.userId);
  res.json({ ok: true });
});

/* ---------------- 快刷 AI 收藏整理 ---------------- */
router.post('/collection-organize', async (req, res) => {
  const u = me(req.userId);
  if (!core.eligible(u)) return deny(res, { status: 403, code: 'AI_NOT_ELIGIBLE', msg: 'AI 功能为 SVIP 专属', need_svip: true });
  const favs = db.prepare("SELECT ref_id FROM favorites WHERE user_id=? AND kind='moment'").all(req.userId).map(r => r.ref_id);
  const items = [];
  for (const id of favs.slice(0, 60)) {
    try { const v = db.prepare("SELECT title, content, tags FROM moments WHERE id=? AND channel='kuaishuai'").get(id);
      if (!v) continue; let tags = []; try { tags = JSON.parse(v.tags || '[]'); } catch {}
      items.push({ id, title: String(v.title || v.content || '').slice(0, 60), tag: (Array.isArray(tags) && tags[0]) ? String(tags[0]) : '短视频' }); } catch {}
  }
  /* 5.0.157 真调模型链分类；未配/失败才按既有标签兜底并标注 source */
  if (core.configured() && items.length && core.usageToday(u.id) < core.quotaOf(u)) {
    try {
      const r = await ask(u, 'collection_organize', [
        { role: 'system', content: '把收藏的短视频按主题分组。只输出 JSON 对象：{"分组名":[id,...]}，分组名简洁中文，每条 id 恰好出现一次。' },
        { role: 'user', content: JSON.stringify(items.map(i => ({ id: i.id, title: i.title, tag: i.tag }))) },
      ]);
      const m = String(r.text || '').match(/\{[\s\S]*\}/);
      if (m) {
        const groups = JSON.parse(m[0]);
        const valid = new Set(items.map(i => i.id)); const clean = {};
        for (const [k, arr] of Object.entries(groups)) {
          const ids = (Array.isArray(arr) ? arr : []).map(Number).filter(id => valid.has(id));
          if (ids.length) clean[String(k).slice(0, 20)] = ids;
        }
        const placed = new Set(Object.values(clean).flat());
        const rest = items.map(i => i.id).filter(id => !placed.has(id));
        if (rest.length) clean['其他'] = rest;
        if (Object.keys(clean).length) return res.json({ groups: clean, source: 'model', model: r.model || '', note: 'AI 模型生成的分组建议，确认后由你在收藏页手动归组（本接口不直接改动收藏）' });
      }
    } catch {}
  }
  const groups = {};
  for (const i of items) (groups[i.tag] = groups[i.tag] || []).push(i.id);
  res.json({ groups, source: 'rules_fallback', note: '模型未配置或暂时不可用：按视频既有分类标签生成的分组建议（本地兜底），确认后由你在收藏页手动归组' });
});

module.exports = router;
