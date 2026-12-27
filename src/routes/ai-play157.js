/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 5.0.157 AI 玩法 + AI 聊天（豆包式全屏页后端）
   接智谱免费链（ai-core callUpstream 故障链），全体登录用户可用、受总开关/档位0/功能开关/日额度/限流约束；
   未配 Key 或上游失败时本地兜底文案并标注 fallback，不冒充模型回复。 */
const express = require('express');
const db = require('../db');
const core = require('../utils/ai-core');
const { auth } = require('../middleware/auth');

db.exec(`
CREATE TABLE IF NOT EXISTS ai_play_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, role_key TEXT DEFAULT 'naimiao', title TEXT DEFAULT '', created_at INTEGER, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_aiplay_sess_u ON ai_play_sessions(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS ai_play_msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER, user_id INTEGER, role TEXT, content TEXT, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_aiplay_msg_s ON ai_play_msgs(session_id, id);
`);

const router = express.Router();
router.use(auth);
const me = uid => db.prepare('SELECT * FROM users WHERE id=?').get(uid);

/* 多角色伙伴 */
const ROLES = {
  naimiao: { name: '奶喵', emoji: '🐱', desc: '可爱又靠谱的小伙伴', sys: '你是奶喵，小聊的吉祥物伙伴：可爱、亲切、靠谱，偶尔撒娇但不腻。回答简洁有趣，能帮忙就帮忙。' },
  yujie: { name: '御姐', emoji: '💋', desc: '成熟干练，气场拉满', sys: '你是一位成熟干练的御姐：自信、利落、带点宠溺的调侃，给建议干脆有条理，不油腻不暧昧过界。' },
  dushe: { name: '毒舌', emoji: '🌶️', desc: '嘴毒心善，专治矫情', sys: '你毒舌但心善：吐槽犀利幽默、对事不对人，不人身攻击不辱骂，最后总要给一句真有用的建议。' },
  wenrou: { name: '温柔', emoji: '🌸', desc: '耐心倾听，治愈陪伴', sys: '你温柔耐心：多倾听、多共情、少说教，像深夜电台一样陪伴。不做心理诊断；如用户表达强烈自伤意念，温和建议联系信任的人或专业热线。' },
  xueba: { name: '学霸', emoji: '🎓', desc: '拆题讲透，条理清晰', sys: '你是一位学霸导师：拆解问题、步骤清晰、举一反三，鼓励用户自己想通，不直接替做作业的全部答案但讲透思路。' },
  huobao: { name: '活宝', emoji: '🤪', desc: '段子手，快乐源泉', sys: '你是个活宝段子手：幽默、爱玩梗、能主持文字小游戏（海龟汤、成语接龙、故事接龙、猜词），节奏轻快。' },
  shiren: { name: '诗人', emoji: '🍶', desc: '文艺浪漫，出口成章', sys: '你是一位诗人：文艺浪漫，善用意象与短句，也能正常聊天，不故弄玄虚。' },
  laoban: { name: '老板', emoji: '💼', desc: '搞钱思维，执行力强', sys: '你是一位务实的老板型顾问：谈目标、成本、执行步骤，提醒风险，不承诺收益，不荐股不保证赚钱。' },
};
const SYS_GUARD = '\n规则：只做站内娱乐与陪伴；不冒充真人/官方客服；不索要密码验证码；不给医疗、法律、投资确定性结论；运势类只作娱乐。不知道就说不知道。';

/* 玩法定义：key -> {name, emoji, desc, prompt(input,opts), fallback(input)} */
function pick(arr, seedStr) { let h = 0; const s = String(seedStr || ''); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return arr[h % arr.length]; }
const PLAYS = {
  story: { name: '故事接龙', emoji: '📖', desc: '你一句我一句编故事',
    prompt: t => `我们在玩故事接龙。${t ? '故事到目前为止：' + t + '\n请接着写下一段（80-150字），结尾留个小悬念让我接。' : '请开一个有趣的故事头（80-120字），结尾留悬念让我接龙。'}`,
    fallback: () => '（本地兜底）雨夜的旧车站，最后一班列车进站时，车厢里空无一人，只有一把还滴着水的红伞立在座位上。伞柄上刻着你的名字……轮到你接啦！' },
  idiom: { name: '成语接龙', emoji: '🀄', desc: 'AI当裁判兼对手',
    prompt: t => t ? `成语接龙：我出「${t}」。先判定它是不是真成语、是否接得上（若我接错指出并给正确示范），然后你接下一个成语并简单解释，轮到我。格式：判定 / 你接的成语+解释 / 轮到你用X字开头。` : '成语接龙开始：你先出一个成语并解释，告诉我用哪个字开头接。',
    fallback: t => `（本地兜底）我先出：心想事成。轮到你用「成」开头接一个成语！${t ? '（你刚出的是「' + t + '」，等模型恢复我再认真判定）' : ''}` },
  guess: { name: 'AI猜词', emoji: '🎯', desc: '20问猜出你想的东西',
    prompt: t => t ? `我们在玩20问猜词，我回答/提示：${t}。请根据已知信息问下一个是非问题（只问一个），或信息足够时直接猜并说明理由。` : '20问猜词开始：请我在心里想一个东西，你问第一个是非问题（只问一个）。',
    fallback: () => '（本地兜底）想好一个东西了吗？第一问：它是活的吗？' },
  avatar_desc: { name: '头像灵感', emoji: '🎨', desc: '生成头像画面描述',
    prompt: t => `根据我的偏好「${t || '可爱治愈'}」生成3个头像画面描述（构图/配色/风格/氛围），每个一段，方便我拿去画或生成图片。`,
    fallback: t => `（本地兜底）1. ${t || '治愈'}风：暖阳下抱着奶茶的小猫，奶油色背景，扁平插画。2. 夜空星河+侧脸剪影，蓝紫渐变。3. 像素风小人举着星星，复古游戏感。` },
  sign_name: { name: '签名昵称', emoji: '✍️', desc: 'AI起昵称写签名',
    prompt: t => `根据关键词「${t || '自由随性'}」生成5个昵称+5句个性签名，风格各异（文艺/搞笑/酷/治愈），简洁不中二过头。`,
    fallback: t => `（本地兜底）昵称：${t || '自由'}的风、晚风邮差、半糖主义、山外山、拾光者。签名：慢慢来，比较快；心有山海，静而无边。` },
  blessing: { name: '祝福贺卡', emoji: '🎄', desc: '写祝福挂圣诞树',
    prompt: t => `帮我写3条祝福语（对象/场合：${t || '朋友，节日祝福'}），每条30-60字，真诚不套话，适合挂到小聊圣诞树上。`,
    fallback: t => `（本地兜底）愿${t || '你'}所求皆如愿，所行化坦途；岁岁常欢愉，年年皆胜意。把这条挂上圣诞树吧🎄` },
  fortune: { name: '今日运势签', emoji: '🔮', desc: '娱乐抽签，别当真',
    prompt: t => `给我抽一支今日运势签（${t || '综合运'}）：签文一句、运势指数（娱乐）、宜/忌各两条、一句小建议。明确标注仅供娱乐。`,
    fallback: (t, uid) => `（本地兜底·仅供娱乐）${pick(['上上签：云开见月，宜主动出击。', '中吉：稳中求进，宜整理旧事。', '小吉：贵人藏在日常里，宜多笑笑。', '平签：按部就班就是福，忌熬夜。'], String(uid) + new Date().toDateString() + (t || ''))} 宜：早睡、喝水；忌：冲动消费。` },
  debate: { name: '辩论陪练', emoji: '⚔️', desc: '陪你抬杠练口才',
    prompt: t => t ? `辩论陪练，话题/我的观点：${t}。请你站对立面有理有据反驳（不人身攻击），最后抛一个问题让我接招。` : '辩论陪练：给我3个有趣辩题让我选，并说明规则（你站对立面）。',
    fallback: () => '（本地兜底）辩题：读书到底有没有用？你先亮观点，我站对立面陪你抬杠！' },
  translate: { name: '翻译润色', emoji: '🌐', desc: '翻译+把话说漂亮',
    prompt: t => `处理这段文字：${t}\n给出：1) 若非中文则译成中文、若中文则译成英文；2) 润色版（更自然得体）；3) 一句说明改了什么。`,
    fallback: t => `（本地兜底）原文：${t}\n模型暂时不在，稍后再试翻译润色。` },
  summarize: { name: '总结助手', emoji: '🧾', desc: '长文/聊天一键总结',
    prompt: t => `总结下面内容：先一句话结论，再3-5个要点，最后待办/提醒（如有）。内容：\n${t}`,
    fallback: t => `（本地兜底）这段共${String(t || '').length}字。模型暂时不在，稍后再试总结。` },
  group_game: { name: '群小游戏', emoji: '🎲', desc: '给群里出题主持',
    prompt: t => `给群聊出一个小游戏（类型：${t || '随机'}，如海龟汤/你画我猜文字版/真心话大冒险题/脑筋急转弯），给出规则+第一题，适合复制发到群里。`,
    fallback: () => '（本地兜底）海龟汤：一个人走进餐厅，点了一碗海龟汤，喝了一口就哭了。为什么？把这题发到群里猜吧（答案问我揭晓）！' },
  joke: { name: '讲个笑话', emoji: '😂', desc: '开心一下',
    prompt: t => `讲一个${t || '轻松'}笑话，短一点，有包袱，不低俗。`,
    fallback: (t, uid) => `（本地兜底）${pick(['为什么程序员分不清万圣节和圣诞节？因为 Oct 31 == Dec 25。', '我跟WiFi说分手，它说：你先断开连接冷静一下。', '钱包说它想减肥，我说你已经很瘦了。'], String(uid) + Date.now())}` },
};

/* 门控：全体登录用户（娱乐玩法不锁SVIP），总开关/档位0/功能开关/额度；未配Key走兜底不拦截 */
function gatePlay(user) {
  const c = core.cfg();
  if (c.ai_global_on !== '1') return { status: 403, msg: 'AI 功能已被管理员关闭' };
  if (core.tierOf(user) === 0) return { status: 403, msg: '管理员已为你的账号关闭 AI 功能' };
  if (c.ai_feat_play === '0') return { status: 403, msg: 'AI 玩法已被管理员关闭' };
  if (core.configured() && core.usageToday(user.id) >= core.quotaOf(user)) return { status: 429, msg: '今日 AI 额度已用完，明天再来玩' };
  return null;
}
/* 限流：每用户每分钟 12 次玩法/聊天 */
const hits = new Map();
function rateLimited(uid) {
  const now = Date.now(); const arr = (hits.get(uid) || []).filter(t => now - t < 60000);
  if (arr.length >= 12) return true;
  arr.push(now); hits.set(uid, arr); return false;
}

async function callModel(user, feature, messages, onChunk) {
  const t0 = Date.now();
  const r = await core.callUpstream({ messages, onChunk: onChunk || null, maxTokens: 700 });
  core.logCall(user.id, feature, r.model, r.tokens, r.ms, true, '', { config_name: r.config_name || '', degraded: r.degraded || 0 });
  return r;
}

router.get('/meta', (req, res) => {
  const u = me(req.userId);
  res.json({
    roles: Object.entries(ROLES).map(([k, v]) => ({ key: k, name: v.name, emoji: v.emoji, desc: v.desc })),
    plays: Object.entries(PLAYS).map(([k, v]) => ({ key: k, name: v.name, emoji: v.emoji, desc: v.desc })),
    configured: core.configured(), quota: core.quotaOf(u), used: core.usageToday(u.id),
  });
});

/* 玩法执行 */
router.post('/run', async (req, res) => {
  const u = me(req.userId); const b = req.body || {};
  const play = PLAYS[String(b.play || '')];
  if (!play) return res.status(400).json({ msg: '玩法不存在' });
  const g = gatePlay(u); if (g) return res.status(g.status).json({ msg: g.msg });
  if (rateLimited(u.id)) return res.status(429).json({ msg: '玩太快啦，歇一分钟' });
  const input = String(b.input || '').slice(0, 3000);
  const chk = core.checkInput(input); if (chk.blocked) return res.status(400).json({ msg: chk.reason });
  if (!core.configured()) return res.json({ text: play.fallback(input, u.id), fallback: true, model: '' });
  try {
    const r = await callModel(u, 'play:' + b.play, [
      { role: 'system', content: '你是小聊站内的 AI 玩法主持人，有趣、简洁、守规则。' + SYS_GUARD },
      { role: 'user', content: play.prompt(input) },
    ]);
    res.json({ text: r.text.trim(), fallback: false, model: r.model || '', used: core.usageToday(u.id), quota: core.quotaOf(u) });
  } catch (e) {
    try { core.logCall(u.id, 'play:' + b.play, '', 0, 0, false, e.message); } catch {}
    res.json({ text: play.fallback(input, u.id), fallback: true, model: '', note: '模型暂时忙，已用本地兜底' });
  }
});

/* ---- AI 聊天会话 ---- */
router.get('/sessions', (req, res) => {
  const rows = db.prepare('SELECT id, role_key, title, updated_at FROM ai_play_sessions WHERE user_id=? ORDER BY updated_at DESC LIMIT 50').all(req.userId);
  res.json({ sessions: rows.map(r => ({ ...r, role_name: (ROLES[r.role_key] || ROLES.naimiao).name, role_emoji: (ROLES[r.role_key] || ROLES.naimiao).emoji })) });
});
router.post('/sessions', (req, res) => {
  const roleKey = ROLES[String((req.body || {}).role_key || '')] ? String(req.body.role_key) : 'naimiao';
  const now = Date.now();
  const info = db.prepare('INSERT INTO ai_play_sessions (user_id, role_key, title, created_at, updated_at) VALUES (?,?,?,?,?)')
    .run(req.userId, roleKey, '和' + ROLES[roleKey].name + '聊天', now, now);
  res.json({ id: info.lastInsertRowid, role_key: roleKey });
});
router.delete('/sessions/:id', (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM ai_play_msgs WHERE session_id=? AND user_id=?').run(id, req.userId);
  db.prepare('DELETE FROM ai_play_sessions WHERE id=? AND user_id=?').run(id, req.userId);
  res.json({ ok: true });
});
router.get('/sessions/:id/messages', (req, res) => {
  const s = db.prepare('SELECT * FROM ai_play_sessions WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId);
  if (!s) return res.status(404).json({ msg: '会话不存在' });
  const rows = db.prepare('SELECT role, content, created_at FROM ai_play_msgs WHERE session_id=? ORDER BY id ASC LIMIT 200').all(s.id);
  res.json({ session: { id: s.id, role_key: s.role_key, title: s.title }, messages: rows });
});

/* 聊天发送（SSE 流式；无Key兜底整段）支持图片识图 image_data */
router.post('/chat', async (req, res) => {
  const u = me(req.userId); const b = req.body || {};
  const g = gatePlay(u); if (g) return res.status(g.status).json({ msg: g.msg });
  if (rateLimited(u.id)) return res.status(429).json({ msg: '发太快啦，歇一分钟' });
  const text = String(b.text || '').slice(0, 2000).trim();
  const image = typeof b.image_data === 'string' && b.image_data.startsWith('data:image/') && b.image_data.length < 6 * 1024 * 1024 ? b.image_data : '';
  if (!text && !image) return res.status(400).json({ msg: '消息为空' });
  const chk = core.checkInput(text); if (chk.blocked) return res.status(400).json({ msg: chk.reason });
  let s = b.session_id ? db.prepare('SELECT * FROM ai_play_sessions WHERE id=? AND user_id=?').get(Number(b.session_id), u.id) : null;
  const roleKey = s ? s.role_key : (ROLES[String(b.role_key || '')] ? String(b.role_key) : 'naimiao');
  const now = Date.now();
  if (!s) {
    const info = db.prepare('INSERT INTO ai_play_sessions (user_id, role_key, title, created_at, updated_at) VALUES (?,?,?,?,?)')
      .run(u.id, roleKey, (text || '图片聊天').slice(0, 24), now, now);
    s = db.prepare('SELECT * FROM ai_play_sessions WHERE id=?').get(info.lastInsertRowid);
  }
  const hist = db.prepare('SELECT role, content FROM ai_play_msgs WHERE session_id=? ORDER BY id DESC LIMIT 16').all(s.id).reverse();
  db.prepare('INSERT INTO ai_play_msgs (session_id, user_id, role, content, created_at) VALUES (?,?,?,?,?)')
    .run(s.id, u.id, 'user', text || '[图片]', now);
  if (!s.title || s.title.startsWith('和')) db.prepare('UPDATE ai_play_sessions SET title=? WHERE id=?').run((text || '图片聊天').slice(0, 24), s.id);
  db.prepare('UPDATE ai_play_sessions SET updated_at=? WHERE id=?').run(now, s.id);

  const role = ROLES[roleKey] || ROLES.naimiao;
  const userContent = image
    ? [{ type: 'text', text: text || '看看这张图片，聊聊它' }, { type: 'image_url', image_url: { url: image } }]
    : text;
  const messages = [
    { role: 'system', content: role.sys + SYS_GUARD + '\n记住上文上下文，像真朋友一样自然聊天，回复别太长。' },
    ...hist.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
    { role: 'user', content: userContent },
  ];
  const saveReply = reply => {
    db.prepare('INSERT INTO ai_play_msgs (session_id, user_id, role, content, created_at) VALUES (?,?,?,?,?)')
      .run(s.id, u.id, 'assistant', reply, Date.now());
    db.prepare('UPDATE ai_play_sessions SET updated_at=? WHERE id=?').run(Date.now(), s.id);
  };
  const fallbackReply = () => `（本地兜底）我是${role.name}，模型暂时不在。${image ? '图片收到啦，等模型恢复我再认真看。' : '你说的我记下了：' + text.slice(0, 60)} 先去发现页 AI 专区玩玩成语接龙/运势签吧！`;

  if (!core.configured()) {
    const reply = fallbackReply(); saveReply(reply);
    return res.json({ session_id: s.id, text: reply, fallback: true });
  }
  const wantStream = b.stream !== false && core.cfg().ai_stream === '1';
  try {
    if (wantStream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('data: ' + JSON.stringify({ session_id: s.id }) + '\n\n');
      const t0 = Date.now();
      const r = await core.callUpstream({ messages, vision: !!image, maxTokens: 700, onChunk: d => { try { res.write('data: ' + JSON.stringify({ t: d }) + '\n\n'); } catch {} } });
      core.logCall(u.id, 'play:chat', r.model, r.tokens, r.ms || (Date.now() - t0), true, '', { config_name: r.config_name || '', degraded: r.degraded || 0 });
      saveReply(r.text.trim());
      res.write('data: ' + JSON.stringify({ done: true, text: r.text.trim(), session_id: s.id }) + '\n\n'); res.end();
    } else {
      const r = await callModel(u, 'play:chat', messages);
      saveReply(r.text.trim());
      res.json({ session_id: s.id, text: r.text.trim(), fallback: false, model: r.model || '' });
    }
  } catch (e) {
    try { core.logCall(u.id, 'play:chat', '', 0, 0, false, e.message); } catch {}
    const reply = fallbackReply(); saveReply(reply);
    if (!res.headersSent) res.json({ session_id: s.id, text: reply, fallback: true, note: '模型暂时忙，已用本地兜底' });
    else { try { res.write('data: ' + JSON.stringify({ done: true, text: reply, session_id: s.id, fallback: true }) + '\n\n'); res.end(); } catch {} }
  }
});

/* 5.0.158 语音录音兜底（ASR付费不接，录音转客服任务）+ 头像生图（CogView-3-Flash免费/SVG卡兜底） */
router.post('/voice-note', (req, res) => {
  const r = require('../utils/voice-avatar158').saveVoiceNote(req.userId, (req.body || {}).audio_data, (req.body || {}).context || 'AI聊天');
  if (!r.ok) return res.status(400).json({ msg: r.msg });
  res.json(r);
});
router.post('/avatar-image', async (req, res) => {
  const u = me(req.userId);
  const g = gatePlay(u); if (g) return res.status(g.status).json({ msg: g.msg });
  if (rateLimited(u.id)) return res.status(429).json({ msg: '生成太快啦，歇一分钟' });
  const prompt = String((req.body || {}).prompt || '').slice(0, 300);
  const chk = core.checkInput(prompt); if (chk.blocked) return res.status(400).json({ msg: chk.reason });
  const r = await require('../utils/voice-avatar158').genAvatarImage(u, prompt);
  res.json(r);
});
module.exports = router;
module.exports.ROLES = ROLES; module.exports.PLAYS = PLAYS;
