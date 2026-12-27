/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 5.0.158 群小游戏群内自动主持：@AI出题 → 群成员直接发消息答题 → AI判对错计分排行。
   出题/判题走智谱免费链（ai-core）；无Key/失败用本地题库+精确匹配，不冒充AI判题。
   答错默认静默（防刷屏），答对广播+计分+自动出下一题；@AI 排行/结束游戏/下一题 指令。 */
const db = require('../db');
const now = () => Date.now();
db.exec(`
CREATE TABLE IF NOT EXISTS ai_group_games158 (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, host_id INTEGER DEFAULT 0,
  kind TEXT DEFAULT 'quiz', question TEXT DEFAULT '', answer TEXT DEFAULT '', hint TEXT DEFAULT '',
  status TEXT DEFAULT 'active', round INTEGER DEFAULT 1, created_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ggame158 ON ai_group_games158(group_id, status);
CREATE TABLE IF NOT EXISTS ai_group_game_scores158 (
  group_id INTEGER NOT NULL, user_id INTEGER NOT NULL, score INTEGER DEFAULT 0, wins INTEGER DEFAULT 0,
  updated_at INTEGER DEFAULT 0, PRIMARY KEY(group_id, user_id)
);`);
const BANK158 = [
  { q: '成语接龙：我出「心想事成」，请接一个以「成」开头的成语（直接发成语即可）', a: '', kind: 'idiom', accept: /^(成[一-龥]{3})$/ },
  { q: '脑筋急转弯：什么东西越洗越脏？', a: '水', kind: 'riddle' },
  { q: '脑筋急转弯：什么门永远关不上？', a: '球门', kind: 'riddle' },
  { q: '猜一猜：中国的首都是哪里？', a: '北京', kind: 'quiz' },
  { q: '猜一猜：一打鸡蛋是几个？（填数字）', a: '12', kind: 'quiz' },
  { q: '脑筋急转弯：什么人一年只上一天班？', a: '圣诞老人', kind: 'riddle' },
  { q: '猜一猜：水在标准大气压下多少度沸腾？（填数字）', a: '100', kind: 'quiz' },
  { q: '脑筋急转弯：什么东西有头无脚？', a: '砖头', kind: 'riddle' },
];
function activeGame(gid) { return db.prepare("SELECT * FROM ai_group_games158 WHERE group_id=? AND status='active' ORDER BY id DESC LIMIT 1").get(gid) || null; }
function postAi(gid, text) {
  try {
    const core = require('./ai-core');
    const aiUser = core.ensureAiUser();
    const info = db.prepare('INSERT INTO messages_group (group_id, from_id, type, content, mentions, created_at) VALUES (?,?,?,?,?,?)')
      .run(gid, aiUser.id, 'text', String(text).slice(0, 2000), '[]', now());
    const row = db.prepare('SELECT g.*, u.username, u.avatar FROM messages_group g JOIN users u ON u.id=g.from_id WHERE g.id=?').get(Number(info.lastInsertRowid));
    try { const i = require('./io').getIo(); if (i) i.to('group:' + gid).emit('group:new', { ...row, is_ai: 1 }); } catch {}
    return row;
  } catch { return null; }
}
async function genQuestion(user, kindHint) {
  const core = require('./ai-core');
  if (core.configured()) {
    try {
      const r = await core.callUpstream({ maxTokens: 300, messages: [
        { role: 'system', content: '你是群聊小游戏主持人。出一道适合群友抢答的题（成语接龙/脑筋急转弯/常识问答任选，类型提示：' + (kindHint || '随机') + '）。只输出JSON：{"kind":"idiom|riddle|quiz","question":"题目（不要含答案）","answer":"标准答案（简短）","hint":"小提示"}。答案必须简短明确、能判定对错。' },
        { role: 'user', content: '出题，随机一点，别太难。' }] });
      const m = String(r.text || '').match(/\{[\s\S]*\}/);
      if (m) { const j = JSON.parse(m[0]); if (j.question && j.answer) { try { core.logCall(user ? user.id : 0, 'group_game', r.model, r.tokens, r.ms, true, ''); } catch {} return { kind: String(j.kind || 'quiz').slice(0, 20), question: String(j.question).slice(0, 300), answer: String(j.answer).slice(0, 60), hint: String(j.hint || '').slice(0, 80), source: 'model' }; } }
    } catch {}
  }
  const b = BANK158[Math.floor(Math.random() * BANK158.length)];
  return { kind: b.kind, question: b.q, answer: b.a, hint: '', source: 'local_bank', accept: b.accept || null };
}
async function startGame(gid, hostUser, kindHint) {
  const old = activeGame(gid);
  if (old) db.prepare("UPDATE ai_group_games158 SET status='ended', updated_at=? WHERE id=?").run(now(), old.id);
  const q = await genQuestion(hostUser, kindHint);
  const info = db.prepare('INSERT INTO ai_group_games158(group_id,host_id,kind,question,answer,hint,status,round,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(gid, hostUser ? hostUser.id : 0, q.kind, q.question, q.answer, q.hint, 'active', 1, now(), now());
  const text = `🎲 群小游戏开始！第1题：${q.question}${q.hint ? '\n💡提示：' + q.hint : ''}\n直接在群里发答案抢答，答对计1分。@AI 排行 看分数，@AI 结束游戏 停。`;
  postAi(gid, text);
  return { game_id: Number(info.lastInsertRowid), question: q.question, source: q.source, text };
}
async function nextQuestion(game, user) {
  const q = await genQuestion(user, game.kind);
  db.prepare('UPDATE ai_group_games158 SET kind=?, question=?, answer=?, hint=?, round=round+1, updated_at=? WHERE id=?')
    .run(q.kind, q.question, q.answer, q.hint, now(), game.id);
  const g2 = db.prepare('SELECT * FROM ai_group_games158 WHERE id=?').get(game.id);
  postAi(game.group_id, `🎲 第${g2.round}题：${q.question}${q.hint ? '\n💡提示：' + q.hint : ''}`);
  return g2;
}
function leaderboard(gid) {
  const rows = db.prepare(`SELECT s.user_id, s.score, s.wins, u.username FROM ai_group_game_scores158 s LEFT JOIN users u ON u.id=s.user_id
    WHERE s.group_id=? ORDER BY s.score DESC, s.wins DESC LIMIT 10`).all(gid);
  if (!rows.length) return '🏆 还没有人得分，@AI 出题 开始抢答吧！';
  return '🏆 群游戏排行：\n' + rows.map((r, i) => `${i + 1}. ${r.username || ('用户' + r.user_id)} ${r.score}分（答对${r.wins}题）`).join('\n');
}
const norm = s => String(s || '').trim().replace(/[\s，。！？、,.!?：:；;「」『』"']/g, '').toLowerCase();
async function judgeAnswer(game, user, text) {
  const t = norm(text); const a = norm(game.answer);
  if (a && (t === a || (a.length >= 2 && t.includes(a)))) return { correct: true, by: 'exact' };
  if (game.kind === 'idiom' && /^[一-龥]{4}$/.test(String(text).trim())) {
    // 成语题：本地只验四字形式，是否真成语交模型；无模型时四字即算接上（标注本地判定）
    const core = require('./ai-core');
    if (!core.configured()) return { correct: true, by: 'local_idiom_form' };
  }
  const core = require('./ai-core');
  if (!core.configured() || String(text).length > 60) return { correct: false, by: 'exact_miss' };
  try {
    const r = await core.callUpstream({ maxTokens: 80, messages: [
      { role: 'system', content: '你是群游戏判题员。只输出JSON {"correct":true|false}。答案意思对即算对，明显不对/闲聊算错。' },
      { role: 'user', content: `题目：${game.question}\n标准答案：${game.answer || '（成语接龙：接得上且是真成语算对）'}\n群友回答：${String(text).slice(0, 120)}` }] });
    const m = String(r.text || '').match(/\{[\s\S]*\}/);
    if (m) { const j = JSON.parse(m[0]); try { core.logCall(user.id, 'group_game_judge', r.model, r.tokens, r.ms, true, ''); } catch {} return { correct: !!j.correct, by: 'model' }; }
  } catch {}
  return { correct: false, by: 'judge_fail' };
}
const judgeHits = new Map();
/* 群消息钩子：有进行中游戏时自动判答（出题人本人不判、@AI指令不判、长消息不判） */
async function onGroupMessage(gid, user, content) {
  try {
    const text = String(content || '').trim();
    if (!text || text.length > 60 || text.includes('@AI') || text.includes('@小助手')) return null;
    const game = activeGame(gid);
    if (!game || game.host_id === user.id) return null;
    const key = 'g' + gid; const arr = (judgeHits.get(key) || []).filter(t => now() - t < 60000);
    if (arr.length >= 30) return null;
    arr.push(now()); judgeHits.set(key, arr);
    const j = await judgeAnswer(game, user, text);
    if (!j.correct) return { judged: true, correct: false, by: j.by };
    db.prepare(`INSERT INTO ai_group_game_scores158(group_id,user_id,score,wins,updated_at) VALUES (?,?,1,1,?)
      ON CONFLICT(group_id,user_id) DO UPDATE SET score=score+1, wins=wins+1, updated_at=excluded.updated_at`).run(gid, user.id, now());
    const s = db.prepare('SELECT score FROM ai_group_game_scores158 WHERE group_id=? AND user_id=?').get(gid, user.id);
    postAi(gid, `✅ ${user.username} 答对了！答案：${game.answer || text}。${user.username} 当前 ${s.score} 分。下一题来啦👇`);
    await nextQuestion(game, user);
    return { judged: true, correct: true, by: j.by, score: s.score };
  } catch { return null; }
}
function endGame(gid) {
  const g = activeGame(gid);
  if (g) db.prepare("UPDATE ai_group_games158 SET status='ended', updated_at=? WHERE id=?").run(now(), g.id);
  const text = '🎲 群小游戏结束。' + leaderboard(gid);
  postAi(gid, text);
  return { ended: !!g, text };
}
module.exports = { startGame, nextQuestion, endGame, leaderboard, activeGame, onGroupMessage, postAi };
