/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* ================================================================
 * 模块 8 · 中国象棋路由（挂载 /api/chess）+ 联机房间 socket（自包含）
 * - 人机对局：服务端用 chess-engine 走步与二次校验，AI 在服务端计算。
 * - 联机房间：内存 Map 管理 + 对局落库；socket 事件 chess:* 在本文件内
 *   通过 utils/io.getIo() 懒挂载 io.on('connection')，不改 sockets.js。
 *   注意：sockets.js 的 io.use 鉴权已给 socket 设置 socket.uid，本文件只处理带 uid 的连接。
 * - ELO：chess_ratings 表按 mode 分开（ai / online），K=32。
 * ================================================================ */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { safeArr, safeObj } = require('../utils/safeparse1298');
const { auth } = require('../middleware/auth');
const E = require('../utils/chess-engine');
const { adminAuth, hasPerm } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');

const router = express.Router();
router.use(auth);

db.exec(`
CREATE TABLE IF NOT EXISTS chess_games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  red_id INTEGER NOT NULL DEFAULT 0, black_id INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'ai',          -- ai / online / puzzle
  level INTEGER DEFAULT 0,                  -- 人机难度 1/2/3；残局存 puzzle_id
  fen_start TEXT NOT NULL DEFAULT '',
  moves TEXT NOT NULL DEFAULT '[]',         -- 棋谱 JSON [{from,to,piece,captured,fen}]
  result TEXT NOT NULL DEFAULT '',          -- '' 进行中 / red / black / draw
  reason TEXT DEFAULT '',                   -- checkmate/stalemate/resign/timeout/draw-agreed/repetition/perpetual-check/puzzle-done
  red_elo_delta INTEGER DEFAULT 0, black_elo_delta INTEGER DEFAULT 0,
  duration_ms INTEGER DEFAULT 0,
  time_control INTEGER DEFAULT 0,           -- 每方总秒数，0=不限时
  clocks TEXT DEFAULT '',                   -- JSON {red:ms, black:ms, lastAt}
  handicap TEXT DEFAULT 'none',
  variant TEXT DEFAULT 'standard',          -- standard / pawncharge
  created_at INTEGER NOT NULL, finished_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_chess_games_red ON chess_games(red_id, id);
CREATE INDEX IF NOT EXISTS idx_chess_games_black ON chess_games(black_id, id);
CREATE TABLE IF NOT EXISTS chess_ratings (
  user_id INTEGER NOT NULL, mode TEXT NOT NULL,   -- ai / online
  elo INTEGER NOT NULL DEFAULT 1200,
  wins INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, mode)
);
CREATE TABLE IF NOT EXISTS chess_puzzle_progress (
  user_id INTEGER NOT NULL, puzzle_id INTEGER NOT NULL,
  stars INTEGER NOT NULL DEFAULT 0, best_plies INTEGER DEFAULT 0, finished_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, puzzle_id)
);
`);

/* ---------------- 段位 ---------------- */
const RANKS = [
  { min: 0, name: '棋友' }, { min: 1000, name: '棋士' }, { min: 1150, name: '棋师' },
  { min: 1300, name: '大师' }, { min: 1500, name: '特级大师' }, { min: 1700, name: '棋王' },
];
function eloRank(elo) {
  let cur = RANKS[0], next = null;
  for (const r of RANKS) { if (elo >= r.min) cur = r; else { next = r; break; } }
  return { name: cur.name, elo, nextAt: next ? next.min : null };
}
const AI_ELO = { 1: 1300, 2: 1800, 3: 2300, 4: 2700 }; /* v1.23.42 棋圣最强 */
/* v1.19.0 真人化 AI 配置（后台「象棋 AI」页可调，存 site_settings） */
try { db.prepare("ALTER TABLE chess_games ADD COLUMN ai_style TEXT DEFAULT ''").run(); } catch {}
const CHESS_CFG_DEF = {
  chess_humanize: '1',            // 真人化总开关（0=纯引擎机器棋）
  chess_disturbance: '45',        // 扰动强度 0-100
  chess_default_style: 'random',  // random/attack/solid/fighting/cautious
  chess_think_min_ms: '120', chess_think_max_ms: '900',
  chess_elo1: '1300', chess_elo2: '1800', chess_elo3: '2300', chess_elo4: '2700', chess_compute_mode: 'local', chess_saint_ms: '2200', chess_evolve: '1', chess_weights: '{"attack":1,"defense":1,"mobility":1,"king":1,"endgame":1}', chess_evolve_gen: '0',
  chess_sound: '1', chess_anim: '1',
  chess_allow_undo: '1', chess_allow_draw: '1', chess_dark_blind: '1',
};
function chessCfg() {
  const out = {};
  for (const [k, d] of Object.entries(CHESS_CFG_DEF)) {
    try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); out[k] = r ? r.value : d; }
    catch { out[k] = d; }
  }
  return out;
}
const aiElo = level => { const v = Number(chessCfg()['chess_elo' + level]); return Number.isFinite(v) && v > 0 ? v : AI_ELO[level] || 1200; };
const aiLog = []; // 最近 AI 决策日志（候选/加权理由，后台可查，内存环形）
/* AI 限时（计算本身）：简单 300 / 普通 600 / 大师 1200ms。
 * 旧版主进程同步搜索 1500/2800ms + thinkMs 模拟延迟再叠加，单步 1.5-3.6s 且多局串行堵事件循环。
 * 现计算移入 worker_threads 池（2 个并行），模拟思考只「补」到限时+小随机封顶，总时长不叠加。 */
const AI_LIMIT_MS = { 1: 250, 2: 500, 3: 900, 4: 1600 }; /* (156) 落子延迟修复封顶 */ /* 棋圣云端实时计算 */
const aiLimitMs = level => level===4 ? Math.max(800,Math.min(5000,Number(chessCfg().chess_saint_ms)||2400)) : (AI_LIMIT_MS[level] || 600);
function chessWeights(){try{return JSON.parse(chessCfg().chess_weights||'{}')}catch{return{}}}
/* v1.23.42 可进化智能体：有界微调+日志+可回滚，后台可关，不无监督乱改 */
db.exec(`CREATE TABLE IF NOT EXISTS chess_evolve_log(id INTEGER PRIMARY KEY AUTOINCREMENT,gen INTEGER,weights TEXT,prev TEXT,reason TEXT,created_at INTEGER)`);
function evolveChess(result,level,source){try{const cfg=chessCfg();if(cfg.chess_evolve==='0'||level<3)return;const prev=chessWeights();const w={...prev};const aiWon=result==='black'||result==='red';const step=0.01;w.attack=Math.max(0.7,Math.min(1.4,(w.attack||1)+(result==='draw'?0:step)));w.defense=Math.max(0.7,Math.min(1.4,(w.defense||1)+(result==='draw'?step:0)));const gen=(Number(cfg.chess_evolve_gen)||0)+1;const up=db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');up.run('chess_weights',JSON.stringify(w));up.run('chess_evolve_gen',String(gen));db.prepare('INSERT INTO chess_evolve_log(gen,weights,prev,reason,created_at) VALUES(?,?,?,?,?)').run(gen,JSON.stringify(w),JSON.stringify(prev),(source||'对局')+'结果'+result+'有界进化',Date.now());}catch{}}
let aiWorkers = null; // [{ w, busy, resolve, reject, timer }]
const aiQueue = [];
let aiSeq = 0;
function spawnAiWorker() {
  const { Worker } = require('worker_threads');
  const path = require('path');
  const slot = { w: null, busy: false, resolve: null, reject: null, timer: null };
  const w = new Worker(path.join(__dirname, '../utils/chess-ai-worker.js'));
  slot.w = w;
  if (w.unref) w.unref(); // 不挡进程退出；服务进程有监听 socket 保活，消息照常投递
  w.on('message', msg => {
    const done = slot.resolve, fail = slot.reject; slot.resolve = slot.reject = null; slot.busy = false;
    if (slot.timer) { clearTimeout(slot.timer); slot.timer = null; }
    pumpAiQueue();
    if (msg && msg.ok) { if (done) done(msg.best || null); }
    else if (fail) fail(new Error((msg && msg.error) || 'chess-ai-worker 失败'));
  });
  const onDead = err => {
    const rej = slot.reject; slot.resolve = slot.reject = null; slot.busy = false;
    if (slot.timer) { clearTimeout(slot.timer); slot.timer = null; }
    if (aiWorkers) aiWorkers = aiWorkers.filter(x => x !== slot); // 死线程移出池，下次派发时补 spawn
    pumpAiQueue();
    if (rej) rej(err instanceof Error ? err : new Error('chess-ai-worker 退出'));
  };
  w.on('error', onDead);
  w.on('exit', code => { if (code !== 0) onDead(new Error('chess-ai-worker exit ' + code)); });
  return slot;
}
function pumpAiQueue() {
  if (!aiQueue.length) return;
  if (!aiWorkers) aiWorkers = [];
  while (aiWorkers.length < 1) /* 2核2G单线程限时队列防堵 */ { try { aiWorkers.push(spawnAiWorker()); } catch { break; } }
  const slot = aiWorkers.find(x => !x.busy);
  if (!slot) return; // 2 个都在算：排队等空位（不回主进程同步算，免堵事件循环）
  const job = aiQueue.shift();
  slot.busy = true; slot.resolve = job.resolve; slot.reject = job.reject;
  slot.timer = setTimeout(() => { // 引擎自带 deadline 本应先停；超时视为线程卡死，杀掉重建并走回退
    try { slot.w.terminate(); } catch {}
  }, job.timeoutMs);
  if (slot.timer.unref) slot.timer.unref();
  try { slot.w.postMessage(job.payload); }
  catch (e) { slot.busy = false; slot.resolve = slot.reject = null; clearTimeout(slot.timer); job.reject(e); pumpAiQueue(); }
}
function runAiWorker(kind, state, level, opts) {
  return new Promise((resolve, reject) => {
    aiQueue.push({
      resolve, reject,
      timeoutMs: (opts.timeLimitMs || 600) + 2000,
      payload: { id: ++aiSeq, kind, fen: E.toFen(state), level, opts },
    });
    pumpAiQueue();
  });
}
/* worker 失败/卡死回退：主进程限时算（封顶 300ms，宁可棋弱一点也不堵全站） */
async function runAi(kind, state, level, opts) {
  try { return await runAiWorker(kind, state, level, opts); }
  catch {
    const fbOpts = { ...opts, timeLimitMs: Math.min(opts.timeLimitMs || 600, 300) };
    return kind === 'best' ? E.findBestMove(state, level, fbOpts) : E.findHumanMove(state, level, fbOpts);
  }
}
async function humanAi(state, level, game) {
  const cfg = chessCfg();
  const style = (game && E.AI_STYLES.includes(game.ai_style)) ? game.ai_style
    : (E.AI_STYLES.includes(cfg.chess_default_style) ? cfg.chess_default_style : undefined);
  const limit = aiLimitMs(level);
  const capMs = limit + Math.floor(Math.random() * 251); // 总时长封顶：限时 + 0-250ms 小随机
  const thinkMaxMs = Math.min(Number(cfg.chess_think_max_ms) || capMs, capMs);
  const thinkMinMs = Math.min(Number(cfg.chess_think_min_ms) || 0, thinkMaxMs);
  const t0 = Date.now();
  const best = await runAi('human', state, level, {
    style, humanize: cfg.chess_humanize !== '0',
    disturbance: level===4?Math.min(12,Number(cfg.chess_disturbance)||0):Number(cfg.chess_disturbance), weights: chessWeights(),
    thinkMinMs, thinkMaxMs,
    timeLimitMs: Math.max(100, limit - 100), // 留 100ms 给引擎 deadline 检查粒度/线程往返，实测总时长落在限时内
  });
  if (best) {
    best.elapsedMs = Date.now() - t0;
    best.limitMs = limit; best.capMs = capMs;
    best.thinkMs = Math.min(best.thinkMs || 0, capMs); // 双保险：模拟延迟绝不超封顶
    aiLog.unshift({ at: Date.now(), gameId: game ? game.id : 0, level, style: best.style, thinkMs: best.thinkMs,
      missed: best.missed, reason: best.reason, score: best.score,
      move: E.moveToString(best.move),
      candidates: (best.candidates || []).map(c => ({ move: E.moveToString(c.move), score: c.score })) });
    if (aiLog.length > 60) aiLog.length = 60;
  }
  return best;
}
/* 只补到封顶：已算了 elapsedMs，就只再睡 (min(thinkMs,capMs)-elapsed)，不与计算时长叠加 */
const sleepThink = async best => {
  if (!best || !best.thinkMs) return;
  const target = Math.min(best.thinkMs, best.capMs || best.thinkMs);
  const wait = Math.max(0, target - (best.elapsedMs || 0));
  if (wait > 30) await new Promise(r => setTimeout(r, wait));
};
const aiMeta = best => best ? { style: best.style, styleCn: best.styleCn, thinkMs: best.thinkMs, missed: !!best.missed, reason: best.reason, emotion: best.emotion, tactic: best.tactic } : null;
db.exec(`CREATE TABLE IF NOT EXISTS chess_profile(user_id INTEGER PRIMARY KEY,attack INTEGER DEFAULT 0,defense INTEGER DEFAULT 0,captures INTEGER DEFAULT 0,checks INTEGER DEFAULT 0,games INTEGER DEFAULT 0,updated_at INTEGER)`);
function profileCounterStyle(uid){try{const r=db.prepare('SELECT * FROM chess_profile WHERE user_id=?').get(uid);if(!r)return null;return r.attack>r.defense+5?'solid':r.defense>r.attack+5?'attack':'balanced';}catch{return null}} /* 记对手打法针对 */

function getRating(uid, mode) {
  let r = db.prepare('SELECT * FROM chess_ratings WHERE user_id=? AND mode=?').get(uid, mode);
  if (!r) { db.prepare('INSERT INTO chess_ratings(user_id, mode) VALUES (?,?)').run(uid, mode); r = db.prepare('SELECT * FROM chess_ratings WHERE user_id=? AND mode=?').get(uid, mode); }
  return r;
}
/* ---- 求和防刷段位（P0）----
 * 旧版：开局评估=0，AI 立即接受求和，且按对手分结算——1200 对大师档(2300)
 * 每和一局 +16 分，32 局 15 秒刷到 1704。三重堵漏，缺一不可：
 *  ① 协商和（draw-agreed）ELO delta 恒为 0（只记和棋场次），求和永不涨分；
 *  ② 步数+时长门槛：未满 20 步（双方各 10 步）或开局未满 60 秒不受理求和；
 *  ③ 限频：同一用户两次求和提议至少间隔 30 秒（人机/联机共用计数）。
 * 自然和棋（重复局面 repetition）不是求和，仍按正常 ELO 结算。 */
const DRAW_MIN_PLIES = 20;
const DRAW_MIN_MS = 60e3;
const DRAW_OFFER_COOLDOWN_MS = 30e3;
const drawOfferAt = new Map(); // uid -> 上次求和提议时间戳（内存限频，重启清零也无妨：①已保证不涨分）
function drawGateMsg(plies, startedAt, now) {
  now = now || Date.now();
  if ((plies || 0) < DRAW_MIN_PLIES) return `求和需先下满 ${DRAW_MIN_PLIES} 步（当前 ${plies || 0} 步），继续对弈吧`;
  const elapsed = now - (startedAt || now);
  if (elapsed < DRAW_MIN_MS) return `开局未满 ${DRAW_MIN_MS / 1000} 秒不能求和（还差 ${Math.ceil((DRAW_MIN_MS - elapsed) / 1000)} 秒）`;
  return null;
}
/* 限频检查并登记本次提议；返回拒绝文案或 null（放行） */
function drawOfferRateMsg(uid, now) {
  now = now || Date.now();
  const last = drawOfferAt.get(uid) || 0;
  if (now - last < DRAW_OFFER_COOLDOWN_MS) return `求和提议太频繁，请 ${Math.ceil((DRAW_OFFER_COOLDOWN_MS - (now - last)) / 1000)} 秒后再试`;
  drawOfferAt.set(uid, now);
  if (drawOfferAt.size > 5000) for (const [k, v] of drawOfferAt) if (now - v > DRAW_OFFER_COOLDOWN_MS) drawOfferAt.delete(k);
  return null;
}

/* 结算 ELO 并写回 ratings；返回双方 delta。mode: 'ai' 时 blackId=0 表示 AI（用 AI_ELO 固定分，不落 AI 的 rating 行） */
function settleElo(game, result) {
  const agreedDraw = result === 'draw' && game.reason === 'draw-agreed'; // 协商和不涨分（也不扣分），只记和棋场次
  const mode = game.mode === 'online' ? 'online' : 'ai';
  const upd = (uid, d, field) => { if (uid > 0) db.prepare(`UPDATE chess_ratings SET elo=elo+?, ${field}=${field}+1 WHERE user_id=? AND mode=?`).run(d, uid, mode); };
  if (game.mode !== 'online') {
    // 人机：玩家可能执红或执黑，按玩家实际颜色结算，AI 用 aiElo 作对手分，不建 uid=0 行
    const playerIsRed = game.red_id > 0;
    const uid = playerIsRed ? game.red_id : game.black_id;
    const pr = getRating(uid, mode);
    const exp = 1 / (1 + Math.pow(10, (aiElo(game.level) - pr.elo) / 400));
    const score = result === 'draw' ? 0.5 : ((result === 'red') === playerIsRed ? 1 : 0);
    const d = agreedDraw ? 0 : Math.round(32 * (score - exp));
    upd(uid, d, score === 1 ? 'wins' : score === 0.5 ? 'draws' : 'losses');
    return playerIsRed ? { redDelta: d, blackDelta: 0 } : { redDelta: 0, blackDelta: d };
  }
  const redR = getRating(game.red_id, mode);
  const blackElo = getRating(game.black_id, mode).elo;
  const expR = 1 / (1 + Math.pow(10, (blackElo - redR.elo) / 400));
  const scoreR = result === 'red' ? 1 : result === 'draw' ? 0.5 : 0;
  const dR = agreedDraw ? 0 : Math.round(32 * (scoreR - expR));
  const dB = agreedDraw ? 0 : Math.round(32 * ((1 - scoreR) - (1 - expR)));
  upd(game.red_id, dR, result === 'red' ? 'wins' : result === 'draw' ? 'draws' : 'losses');
  upd(game.black_id, dB, result === 'black' ? 'wins' : result === 'draw' ? 'draws' : 'losses');
  return { redDelta: dR, blackDelta: dB };
}

/* ---------------- 残局库（FEN 与解法均经引擎脚本验证：前 8 个为一步将死，后 4 个为红先胜残局） ---------------- */
const PUZZLES = [
  { id: 1, name: '双车错杀', grade: 1, fen: '3k5/9/R8/9/9/4R4/9/9/9/4K4 w - - 0 1', goal: '红先，一步将死黑方', solution: ['2,0-2,3'], hint: '两车不在同一线，错位夹击宫城左侧。' },
  { id: 2, name: '双兵封宫', grade: 1, fen: '4k4/3P1P3/9/6R2/9/9/9/9/9/3K5 w - - 0 1', goal: '红先，一步将死黑方', solution: ['3,6-0,6'], hint: '双兵已锁住将门，车从侧翼登顶。' },
  { id: 3, name: '重炮杀', grade: 2, fen: '4k4/3P1P3/4C4/9/9/3C5/9/9/9/4K4 w - - 0 1', goal: '红先，一步将死黑方', solution: ['5,3-5,4'], hint: '两炮同线，前炮作架，后炮发力。' },
  { id: 4, name: '马后炮', grade: 2, fen: '4k4/9/4N4/9/9/3C5/9/9/9/3K5 w - - 0 1', goal: '红先，一步将死黑方', solution: ['5,3-5,4'], hint: '马作炮架，炮到中线马口全封。' },
  { id: 5, name: '卧槽马', grade: 3, fen: '4k4/3P5/9/9/4NC3/9/9/9/9/3K5 w - - 0 1', goal: '红先，一步将死黑方', solution: ['4,4-2,5'], hint: '马入卧槽，将军之余还要有人管住底线出口。' },
  { id: 6, name: '铁门栓', grade: 3, fen: '4k4/3P1P3/3R5/9/9/9/4C4/9/9/3K5 w - - 0 1', goal: '红先，一步将死黑方', solution: ['2,3-2,4'], hint: '车占中线作栓，炮在车后压阵。' },
  { id: 7, name: '兵临宫门', grade: 4, fen: '4k4/5P3/2N1P4/9/9/9/9/9/9/4K4 w - - 0 1', goal: '红先，一步将死黑方', solution: ['2,4-1,4'], hint: '小兵直捣宫门，马在身后护驾。' },
  { id: 8, name: '双马饮泉', grade: 4, fen: '4k4/5P3/2N2N3/9/5C3/9/9/9/9/3K5 w - - 0 1', goal: '红先，一步将死黑方', solution: ['1,5-0,5'], hint: '兵一让路，卧槽之马自见天日。' },
  { id: 9, name: '单车胜单象', grade: 2, fen: '4k4/9/2b6/9/9/4R4/9/9/9/3K5 w - - 0 1', goal: '红先胜：用车吃掉黑象或将死黑方即通关', solution: ['5,4-2,4'], hint: '车先占肋道，再借帅力赶象。', winBy: 'any' },
  { id: 10, name: '双兵胜双士', grade: 3, fen: '3aka3/9/9/9/3P1P3/9/9/9/9/3K5 w - - 0 1', goal: '红先胜：将死黑方或吃光黑士即通关', solution: ['4,3-3,3'], hint: '双兵过河成势，互相掩护徐徐推进。', winBy: 'any' },
  { id: 11, name: '马兵胜士象', grade: 4, fen: '3ak4/9/6b2/9/2P1N4/9/9/9/9/3K5 w - - 0 1', goal: '红先胜：将死黑方或吃光黑方士象即通关', solution: ['4,4-3,2'], hint: '马兵配合，先破一翼再收官。', winBy: 'any' },
  { id: 12, name: '车炮胜士象全', grade: 4, fen: '3aka3/9/2b3b2/9/9/R8/4C4/9/9/3K5 w - - 0 1', goal: '红先胜：将死黑方或吃光黑方士象即通关', solution: ['5,0-5,4'], hint: '车炮联攻士象全，逐个击破防线。', winBy: 'any' },
];
const puzzleById = id => PUZZLES.find(p => p.id === Number(id));

/* ---------------- 对局状态（内存权威态 + 落库棋谱） ---------------- */
/* 进行中的人机/残局对局状态放内存（state 对象），moves 落库；服务重启后按 fen_start+moves 重演恢复 */
const liveGames = new Map(); // gameId -> { state, clocks:{red,black,lastAt}, drawOfferBy }
/* v1.19.0 审计修复：房间/对局 Map 周期回收，防只增不删 */
setInterval(() => {
  const now = Date.now();
  try {
    for (const [id, lg] of liveGames) {
      const g = db.prepare('SELECT result, created_at FROM chess_games WHERE id=?').get(id);
      if (!g || g.result || now - g.created_at > 7 * 864e5) liveGames.delete(id);
    }
    for (const [code, room] of rooms) {
      if (room.status === 'finished' || (room.status === 'waiting' && now - (room.createdAt || 0) > 30 * 60e3)) rooms.delete(code);
    }
    for (const [code, room] of coopRooms) {
      if (room.result || now - room.created_at > 2 * 3600e3) coopRooms.delete(code);
    }
  } catch {}
}, 5 * 60e3).unref?.();
function rebuildState(game) {
  if (game.variant === 'dark' || game.variant === 'jieqi') {
    const vs = variantState(game.id);
    if (vs && vs.board_fen) {
      const st = E.parseFen(vs.board_fen);
      st.moves = safeArr(game.moves);
      return st;
    }
  }
  let st = E.parseFen(game.fen_start);
  const moves = safeArr(game.moves);
  for (const m of moves) st = E.applyMove(st, m);
  return st;
}
function getLive(game) {
  let lg = liveGames.get(game.id);
  if (!lg) {
    lg = { state: rebuildState(game), clocks: game.clocks ? safeObj(game.clocks) : null, drawOfferBy: 0 };
    liveGames.set(game.id, lg);
  }
  return lg;
}
/* 引擎 gameStatus 的 result 是颜色码 'r'/'b'/'draw'，落库与接口口径统一为 'red'/'black'/'draw' */
function normResult(r) { return r === 'r' ? 'red' : r === 'b' ? 'black' : r; }
function publicState(game, lg) {
  const st = lg.state;
  const gs = E.gameStatus(st);
  return {
    gameId: game.id, fen: E.toFen(st), turn: st.turn, inCheck: gs.inCheck,
    over: !!game.result || gs.over, result: game.result || normResult(gs.result), reason: game.reason || gs.reason,
    moves: st.moves.map(m => ({ from: m.from, to: m.to, piece: m.piece, captured: m.captured })),
    legalMoves: (game.result || gs.over) ? [] : E.genMoves(st).map(m => ({ from: m.from, to: m.to, captured: m.captured })),
    clocks: lg.clocks, mode: game.mode, level: game.level,
    redId: game.red_id, blackId: game.black_id, handicap: game.handicap, variant: game.variant,
    covered: (game.variant === 'dark' || game.variant === 'jieqi') ? [...variantCovered(game.id)] : undefined,
    aiStyle: game.ai_style || '', aiStyleCn: E.AI_STYLE_CN[game.ai_style] || '',
  };
}
/* await（AI 思考）后必须重读 DB：认输/求和走的是另一份 game 对象，
   本地 game.result 仍为空，只查本地会在终局后再落 AI 子并重复结算。 */
function refreshGameResult(game) {
  const row = db.prepare('SELECT result, reason, red_elo_delta, black_elo_delta FROM chess_games WHERE id=?').get(game.id);
  if (row && row.result) {
    game.result = row.result; game.reason = row.reason;
    game.red_elo_delta = row.red_elo_delta; game.black_elo_delta = row.black_elo_delta;
    return true;
  }
  return false;
}
function saveMoves(game, lg) {
  /* 不覆盖终局：DB 已有 result 且不是本对象刚抢占终局的，拒绝写棋谱
     （AI 思考期认输后迟到的落子不得进终局棋谱）；本对象 finishGame 后
     紧跟的 saveMoves 是终局棋谱落库，放行。 */
  const row = db.prepare('SELECT result FROM chess_games WHERE id=?').get(game.id);
  if (row && row.result && !(game._finishedByMe && game.result === row.result)) return false;
  db.prepare('UPDATE chess_games SET moves=?, clocks=? WHERE id=?')
    .run(JSON.stringify(lg.state.moves.map(m => ({ from: m.from, to: m.to, piece: m.piece, captured: m.captured }))), lg.clocks ? JSON.stringify(lg.clocks) : '', game.id);
  return true;
}
function finishGame(game, result, reason) {
  if (game.result) { refreshGameResult(game); return game; }
  const lg = liveGames.get(game.id);
  const dur = Date.now() - game.created_at;
  /* 条件更新抢占终局：只有抢占成功者结算 ELO/残局进度，认输与 AI 落子
     判终并发时绝不双结算。抢占+结算同一事务。 */
  const run = () => {
    const claim = db.prepare("UPDATE chess_games SET result=?, reason=?, duration_ms=?, finished_at=? WHERE id=? AND (result='' OR result IS NULL)")
      .run(result, reason, dur, Date.now(), game.id);
    if (!claim.changes) return false;
    let deltas = { redDelta: 0, blackDelta: 0 };
    if (game.mode === 'ai' || game.mode === 'online') deltas = settleElo({ ...game, result, reason }, result);
    db.prepare('UPDATE chess_games SET red_elo_delta=?, black_elo_delta=? WHERE id=? AND result=?')
      .run(deltas.redDelta, deltas.blackDelta, game.id, result);
    game.result = result; game.reason = reason; game.red_elo_delta = deltas.redDelta; game.black_elo_delta = deltas.blackDelta;
    game._finishedByMe = true;
    if (game.mode === 'puzzle' && result === 'red') {
      const plies = lg ? lg.state.moves.length : safeArr(game.moves).length;
      const stars = plies <= 2 ? 3 : plies <= 6 ? 2 : 1;
      db.prepare('INSERT INTO chess_puzzle_progress(user_id, puzzle_id, stars, best_plies, finished_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id, puzzle_id) DO UPDATE SET stars=MAX(stars, excluded.stars), best_plies=CASE WHEN best_plies=0 OR excluded.best_plies<best_plies THEN excluded.best_plies ELSE best_plies END, finished_at=excluded.finished_at')
        .run(game.red_id, game.level, stars, plies, Date.now());
    }
    return true;
  };
  let claimed;
  if (db.isTransaction) claimed = run();
  else {
    db.exec('BEGIN IMMEDIATE');
    try { claimed = run(); db.exec('COMMIT'); }
    catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  }
  if (claimed && game.mode==='ai') evolveChess(result, game.level, '人机');
  if (!claimed) refreshGameResult(game); // 别人先终局：同步真实结果，不结算
  return game;
}
/* 计时：走步时扣减落子方用时；返回是否超时 */
function tickClocks(lg, moverColor) {
  if (!lg.clocks) return false;
  const now = Date.now();
  const used = now - (lg.clocks.lastAt || now);
  lg.clocks[moverColor === 'r' ? 'red' : 'black'] -= used;
  lg.clocks.lastAt = now;
  return lg.clocks[moverColor === 'r' ? 'red' : 'black'] <= 0;
}
function newClocks(tcSec) {
  if (!tcSec) return null;
  return { red: tcSec * 1000, black: tcSec * 1000, lastAt: Date.now() };
}
function getGame(id, uid) {
  const g = db.prepare('SELECT * FROM chess_games WHERE id=?').get(Number(id));
  if (!g) return null;
  if (uid && g.red_id !== uid && g.black_id !== uid) return null;
  return g;
}
function userColor(game, uid) { return game.red_id === uid ? 'r' : game.black_id === uid ? 'b' : null; }

/* ================================================================
 * REST 接口
 * ================================================================ */

/* 主页数据：双 ELO/段位 + 最近对局 + 残局进度 + 在线房间数 */
router.get('/home', (req, res) => {
  const uid = req.userId;
  const ai = getRating(uid, 'ai'), on = getRating(uid, 'online');
  const recent = db.prepare('SELECT id, mode, level, result, reason, created_at FROM chess_games WHERE (red_id=? OR black_id=?) ORDER BY id DESC LIMIT 5 /*161含进行中*/').all(uid, uid);
  const prog = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(stars),0) s FROM chess_puzzle_progress WHERE user_id=?').get(uid);
  res.json({
    ratings: { ai: { ...ai, rank: eloRank(ai.elo) }, online: { ...on, rank: eloRank(on.elo) } },
    recent, puzzleDone: prog.c, puzzleStars: prog.s, puzzleTotal: PUZZLES.length,
    openRooms: [...rooms.values()].filter(r => r.status === 'waiting').length,
    ai: { styles: E.AI_STYLES.map(k => ({ key: k, name: E.AI_STYLE_CN[k] })), elo: { 1: aiElo(1), 2: aiElo(2), 3: aiElo(3), 4: aiElo(4) }, levels: E.LEVEL_CN, computeMode: chessCfg().chess_compute_mode, evolveGen: Number(chessCfg().chess_evolve_gen)||0, humanize: chessCfg().chess_humanize !== '0', sound: chessCfg().chess_sound !== '0', anim: chessCfg().chess_anim !== '0', darkBlind: chessCfg().chess_dark_blind !== '0', allowUndo: chessCfg().chess_allow_undo !== '0', allowDraw: chessCfg().chess_allow_draw !== '0' },
    ranks: RANKS, handicaps: E.HANDICAPS,
  });
});

/* 合法着法（前端点选/拖拽/摆棋推演用；服务端权威生成） */
router.post('/legal-moves', (req, res) => {
  try {
    const st = E.parseFen(String(req.body.fen || ''));
    const gs = E.gameStatus(st);
    res.json({ moves: gs.over ? [] : E.genMoves(st).map(m => ({ from: m.from, to: m.to, captured: m.captured })), status: gs });
  } catch (e) { res.status(400).json({ msg: e.message }); }
});

/* AI 走步：POST /api/chess/ai-move {fen, level} -> 最佳步（服务端算，前后端双校验天然成立） */
router.post('/ai-move', async (req, res) => {
  try {
    const st = E.parseFen(String(req.body.fen || ''));
    if (E.gameStatus(st).over) return res.status(400).json({ msg: '对局已结束' });
    const level = [1, 2, 3, 4].includes(+req.body.level) ? +req.body.level : 2;
    const best = await humanAi(st, level, E.AI_STYLES.includes(req.body.style) ? { ai_style: req.body.style } : null);
    if (!best) return res.status(400).json({ msg: '无合法着法' });
    const ns = E.applyMove(st, best.move);
    res.json({
      move: { from: best.move.from, to: best.move.to, piece: best.move.piece, captured: best.move.captured },
      coord: E.moveToCoord(best.move), score: best.score, depth: best.depth, nodes: best.nodes,
      fen: E.toFen(ns), status: E.gameStatus(ns), ai: aiMeta(best),
      candidates: (best.candidates || []).map(c => ({ move: E.moveToString(c.move), score: c.score })),
    });
  } catch (e) { res.status(400).json({ msg: e.message }); }
});

/* ================================================================
 * (27) 变体玩法：暗棋 dark / 揭棋 jieqi / 盲棋 blind（标准对局+前端隐藏）
 * 真实身份只存服务端 chess_variant_state，公开状态只给掩码棋盘 + covered 列表，绝不下发未翻开的真实身份。
 * 揭棋：扣置子按所在原始位置的棋子走法行棋，首次移动后翻开定身份（通行揭棋规则）。
 * 暗棋：扣置子不能移动，本方回合可选择翻开一枚己方扣置子定身份；已翻开子在「真实棋盘」上行棋，
 *       扣置子在判定中按同色象（相）占位（阻挡位，吃子可直接吃掉扣置子）——玩法内规则说明已注明此口径。
 * ================================================================ */
db.exec(`CREATE TABLE IF NOT EXISTS chess_variant_state (
  game_id INTEGER PRIMARY KEY, true_fen TEXT NOT NULL, board_fen TEXT DEFAULT '', covered TEXT DEFAULT '[]', history TEXT DEFAULT '[]')`);
function shuffledTrueFen() {
  const st = E.parseFen(E.START_FEN);
  const board = st.board.slice(); // 引擎棋盘为一维 90 格（idx = r*9+c）
  for (const color of ['r', 'b']) {
    const idxs = [], chars = [];
    for (let i = 0; i < 90; i++) {
      const p = board[i];
      if (p && E.colorOf(p) === color && E.typeOf(p) !== 'K') { idxs.push(i); chars.push(p); }
    }
    for (let i = chars.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [chars[i], chars[j]] = [chars[j], chars[i]]; }
    idxs.forEach((idx, i) => { board[idx] = chars[i]; });
  }
  return E.toFen({ board, turn: 'r', moves: [], halfmove: 0, fullmove: 1, checkSeq: [] });
}
function variantState(gameId) { return db.prepare('SELECT * FROM chess_variant_state WHERE game_id=?').get(gameId); }
function variantCovered(gameId) { const vs = variantState(gameId); return new Set(vs ? safeArr(vs.covered) : []); }
function variantSave(game, lg) {
  const row = db.prepare('SELECT result FROM chess_games WHERE id=?').get(game.id);
  if (row && row.result && !(game._finishedByMe && game.result === row.result)) return; // 终局后不覆盖变体状态
  const vs = variantState(game.id); if (!vs) return;
  const covered = [...variantCovered(game.id)];
  const hist = safeArr(vs.history);
  const fen = E.toFen(lg.state);
  const entry = JSON.stringify({ f: fen, c: covered });
  if (hist[hist.length - 1] !== entry) hist.push(entry);
  db.prepare('UPDATE chess_variant_state SET board_fen=?, covered=?, history=? WHERE game_id=?').run(fen, JSON.stringify(covered), JSON.stringify(hist.slice(-200)), game.id);
}
function variantSetCovered(gameId, set) { db.prepare('UPDATE chess_variant_state SET covered=? WHERE game_id=?').run(JSON.stringify([...set]), gameId); }
function variantInit(game, lg) {
  const trueFen = shuffledTrueFen();
  const covered = [];
  const st = E.parseFen(E.START_FEN);
  for (let i = 0; i < 90; i++) { const p = st.board[i]; if (p && E.typeOf(p) !== 'K') covered.push(Math.floor(i / 9) + ',' + (i % 9)); }
  if (game.variant === 'dark') {
    // 暗棋有效棋盘：扣置子以同色象占位（仅作阻挡/被吃，不可移动）
    const board = lg.state.board.map(p => !p ? p : (E.typeOf(p) === 'K' ? p : (E.colorOf(p) === 'r' ? 'B' : 'b')));
    lg.state = { ...lg.state, board };
  }
  db.prepare('INSERT INTO chess_variant_state(game_id, true_fen, board_fen, covered, history) VALUES (?,?,?,?,?)')
    .run(game.id, trueFen, E.toFen(lg.state), JSON.stringify(covered), JSON.stringify([JSON.stringify({ f: E.toFen(lg.state), c: covered })]));
}
/* 一步落子后处理变体状态：揭棋翻开移动的扣置子；吃掉的扣置子移出 covered */
function variantAfterMove(game, lg, mv) {
  if (game.variant !== 'dark' && game.variant !== 'jieqi') return;
  const covered = variantCovered(game.id);
  const toKey = mv.to.r + ',' + mv.to.c;
  if (covered.has(toKey)) covered.delete(toKey); // 被吃掉的扣置子
  if (game.variant === 'jieqi') {
    const fromKey = mv.from.r + ',' + mv.from.c;
    if (covered.has(fromKey)) {
      covered.delete(fromKey);
      const trueBoard = E.parseFen(variantState(game.id).true_fen).board;
      lg.state.board[mv.to.r * 9 + mv.to.c] = trueBoard[mv.from.r * 9 + mv.from.c];
    }
  }
  variantSetCovered(game.id, covered);
  variantSave(game, lg);
}
/* 变体 AI 一步：优先引擎最佳步（过滤掉扣置子的伪着法）；暗棋无可走明子时改为翻子 */
async function variantAiStep(game, lg) {
  const covered = variantCovered(game.id);
  const aiColor = lg.state.turn;
  const trueBoard = E.parseFen(variantState(game.id).true_fen).board;
  const myCovered = () => [...covered].map(k => k.split(',').map(Number)).filter(([r, c]) => { const p = trueBoard[r * 9 + c]; return p && E.colorOf(p) === aiColor; });
  // 暗棋：扣置子不可移动，需过滤；揭棋：扣置子按原位走法行棋，不过滤
  const legal = game.variant === 'dark' ? E.genMoves(lg.state).filter(m => !covered.has(m.from.r + ',' + m.from.c)) : E.genMoves(lg.state);
  if (!legal.length) {
    if (game.variant === 'dark') { const mine = myCovered(); if (mine.length) return { flip: mine[0] }; }
    return null;
  }
  const best = await humanAi(lg.state, game.level, game);
  if (best && (game.variant !== 'dark' || !covered.has(best.move.from.r + ',' + best.move.from.c))) return { move: best.move, ai: best };
  if (game.variant === 'dark' && covered.size) {
    const mine = myCovered();
    // 暗棋 AI 前期偏向翻子开局（有己方扣置子且明子着法不多时先翻）
    if (mine.length && legal.length < 6) return { flip: mine[0], ai: best }; // 带思考时长，翻子也走 sleepThink+终局重读
  }
  return { move: legal[0], ai: best };
}
function variantApplyFlip(game, lg, r, c, color) {
  const vs = variantState(game.id);
  const trueBoard = E.parseFen(vs.true_fen).board;
  const piece = trueBoard[r * 9 + c];
  if (!piece || E.colorOf(piece) !== color) return null;
  const covered = variantCovered(game.id);
  if (!covered.has(r + ',' + c)) return null;
  covered.delete(r + ',' + c);
  lg.state.board[r * 9 + c] = piece;
  lg.state.turn = E.enemy(color);
  if (!Array.isArray(lg.state.checkSeq)) lg.state.checkSeq = [];
  lg.state.checkSeq.push(false);
  lg.state.moves.push({ from: { r, c }, to: { r, c }, piece, captured: null, flip: true });
  variantSetCovered(game.id, covered);
  variantSave(game, lg);
  return piece;
}

/* v1.23.25 本地引擎着法：简单/普通客户端本地算，服务端只校验合法性后采用，不再重复计算等待 */
function clientAiStep1255(req, lg, game){
  const cm=req.body&&req.body.clientAiMove; if(!cm||!cm.from||!cm.to) return null;
  if(game.mode==='ai' && game.level>2) return null; if(chessCfg().chess_compute_mode==='cloud') return null; /* 后台可切简单普通云端计算 */
  if(['dark','jieqi'].includes(game.variant)) return null;
  const legal=E.genMoves(lg.state).find(m=>m.from.r===cm.from.r&&m.from.c===cm.from.c&&m.to.r===cm.to.r&&m.to.c===cm.to.c);
  return legal?{move:legal,local:true}:null;
}
/* 创建对局：人机（mode=ai）/ 残局（mode=puzzle, level=puzzleId 在 /puzzles/:id/start） */
async function createAiGame(uid, b) {
  b = b || {};
  const level = [1, 2, 3, 4].includes(+b.level) ? +b.level : 2;
  let variant = ['pawncharge', 'dark', 'jieqi', 'blind'].includes(b.variant) ? b.variant : 'standard';
  if ((variant === 'dark' || variant === 'blind') && chessCfg().chess_dark_blind === '0') variant = 'standard';
  let handicap = E.HANDICAPS[b.handicap] ? b.handicap : 'none';
  if (variant === 'dark' || variant === 'jieqi') handicap = 'none'; // 扣置子按全集洗牌，让子会让棋盘与 covered/trueFen 对不上
  const side = b.side === 'black' ? 'black' : 'red'; // 玩家执红/执黑（执黑即换先，AI 先走）
  const tc = [0, 300, 600, 900, 1800].includes(+b.timeControl) ? +b.timeControl : 0;
  const cfgStyle = chessCfg().chess_default_style;
  let aiStyle = E.AI_STYLES.includes(b.style) ? b.style : (E.AI_STYLES.includes(cfgStyle) ? cfgStyle : '');
  let fen = variant === 'pawncharge' ? E.PAWN_CHARGE_FEN : E.START_FEN;
  // 让子 = AI 让子：削 AI 那一方（玩家执红削黑子、执黑削红子），两种执子都生效，绝不削玩家自己
  if (handicap !== 'none') fen = E.applyHandicap(fen, handicap, side === 'red' ? 'b' : 'r');
  const info = db.prepare('INSERT INTO chess_games(red_id, black_id, mode, level, fen_start, time_control, handicap, variant, created_at) VALUES (?,?,?, ?,?,?, ?,?,?)')
    .run(side === 'red' ? uid : 0, side === 'red' ? 0 : uid, 'ai', level, fen, tc, handicap, variant, Date.now());
  const game = getGame(Number(info.lastInsertRowid), uid);
  if (!aiStyle) aiStyle = E.AI_STYLES[game.id % E.AI_STYLES.length]; // 每局固定一种性格
  game.ai_style = aiStyle;
  try { db.prepare('UPDATE chess_games SET ai_style=? WHERE id=?').run(aiStyle, game.id); } catch {}
  const lg = { state: E.parseFen(fen), clocks: newClocks(tc), drawOfferBy: 0 };
  liveGames.set(game.id, lg);
  if (variant === 'dark' || variant === 'jieqi') variantInit(game, lg);
  if (side === 'black') { // AI 执红先行一手
    if (variant === 'dark' || variant === 'jieqi') {
      const step = await variantAiStep(game, lg);
      if (step && step.flip) variantApplyFlip(game, lg, step.flip[0], step.flip[1], 'r');
      else if (step && step.move) { lg.state = E.applyMove(lg.state, step.move); variantAfterMove(game, lg, step.move); }
      tickClocks(lg, 'r'); saveMoves(game, lg);
    } else {
      const best = await humanAi(lg.state, level, game);
      if (best) { lg.state = E.applyMove(lg.state, best.move); tickClocks(lg, 'r'); saveMoves(game, lg); }
    }
  }
  return { game: { id: game.id, mode: game.mode, level, side, handicap, variant, timeControl: tc, style: aiStyle, styleCn: E.AI_STYLE_CN[aiStyle] }, state: publicState(game, lg) };
}
router.post('/games', async (req, res) => { try { res.json(await createAiGame(req.userId, req.body)); } catch (e) { res.status(500).json({ msg: '创建对局失败，请重试' }); } });

/* 走步（人机/残局共用）：服务端引擎校验 -> 落子 -> AI 回步（人机）-> 判定/落库 */
router.post('/games/:id/move', async (req, res) => {
  const game = getGame(req.params.id, req.userId);
  if (!game) return res.status(404).json({ msg: '对局不存在' });
  if (game.mode === 'online') return res.status(400).json({ msg: '联机对局请走 socket 通道' });
  if (game.result) return res.status(400).json({ msg: '对局已结束' });
  const lg = getLive(game);
  const myColor = userColor(game, req.userId);
  if (lg.state.turn !== myColor) return res.status(400).json({ msg: '还没轮到你' });
  const mv = (req.body && req.body.move) || E.parseCoord(req.body && req.body.coord) || E.parseMoveString(req.body && req.body.moveStr);
  if (!mv) return res.status(400).json({ msg: '着法格式错误' });
  if (game.variant === 'dark' && variantCovered(game.id).has(mv.from.r + ',' + mv.from.c)) return res.status(400).json({ msg: '暗子尚未翻开，不能移动（先点它翻开）' });
  let ns;
  try { ns = E.applyMove(lg.state, mv); } catch { return res.status(400).json({ msg: '非法着法' }); }
  lg.state = ns;
  variantAfterMove(game, lg, mv);
  if (tickClocks(lg, myColor)) { finishGame(game, myColor === 'r' ? 'black' : 'red', 'timeout'); saveMoves(game, lg); return res.json({ state: publicState(game, lg), timeout: true }); }
  let gs = E.gameStatus(lg.state);
  if (gs.over) { finishGame(game, normResult(gs.result), gs.reason); saveMoves(game, lg); return res.json({ state: publicState(game, lg) }); }
  if (game.mode === 'puzzle') {
    // 残局里黑方由内置 AI（普通档）应招；winBy=any 的残局另判「吃光目标子」通关
    const pz = puzzleById(game.level);
    const best = clientAiStep1255(req,lg,game) || await runAi('best', lg.state, 2, { timeLimitMs: aiLimitMs(2) - 100 });
    if (best) { lg.state = E.applyMove(lg.state, best.move); tickClocks(lg, 'b'); }
    gs = E.gameStatus(lg.state);
    if (gs.over) finishGame(game, normResult(gs.result), gs.reason);
    else if (pz && pz.winBy === 'any') {
      const rest = lg.state.board.filter(p => p && E.colorOf(p) === 'b' && 'AB'.includes(E.typeOf(p)));
      if (!rest.length) finishGame(game, 'red', 'puzzle-done');
    }
    saveMoves(game, lg);
    return res.json({ state: publicState(game, lg), aiMove: best ? { from: best.move.from, to: best.move.to } : null });
  }
  // 人机变体（暗棋/揭棋）：AI 回步走变体通道（可翻子/翻开定身份）
  if (game.variant === 'dark' || game.variant === 'jieqi') {
    const step = await variantAiStep(game, lg);
    let aiMove = null, aiFlip = null;
    await sleepThink(step && step.ai);
    if (refreshGameResult(game)) return res.json({ state: publicState(game, lg), aiMove: null, aiFlip: null }); // 思考期已认输/求和：重读 DB，不再落子
    if (step && step.flip) { variantApplyFlip(game, lg, step.flip[0], step.flip[1], lg.state.turn); aiFlip = step.flip; }
    else if (step && step.move) { lg.state = E.applyMove(lg.state, step.move); variantAfterMove(game, lg, step.move); aiMove = { from: step.move.from, to: step.move.to, piece: step.move.piece, captured: step.move.captured }; }
    tickClocks(lg, myColor === 'r' ? 'b' : 'r');
    gs = E.gameStatus(lg.state);
    if (gs.over) finishGame(game, normResult(gs.result), gs.reason);
    saveMoves(game, lg);
    return res.json({ state: publicState(game, lg), aiMove, aiFlip, ai: aiMeta(step && step.ai) });
  }
  // 人机：AI 回步（真人化：先算候选加权，再按模拟思考时长异步等待后落子）
  const best = clientAiStep1255(req,lg,game) || await humanAi(lg.state, game.level, game);
  let aiMove = null;
  if(!best.local) await sleepThink(best);
  if (refreshGameResult(game)) return res.json({ state: publicState(game, lg), aiMove: null, ai: aiMeta(best) }); // 思考期已认输/求和：重读 DB，不再落子
  if (best) { lg.state = E.applyMove(lg.state, best.move); aiMove = { from: best.move.from, to: best.move.to, piece: best.move.piece, captured: best.move.captured }; tickClocks(lg, myColor === 'r' ? 'b' : 'r'); }
  gs = E.gameStatus(lg.state);
  if (gs.over) finishGame(game, normResult(gs.result), gs.reason);
  saveMoves(game, lg);
  res.json({ state: publicState(game, lg), aiMove, ai: aiMeta(best) });
});

/* (27) 暗棋翻子：翻开一枚己方扣置子定身份（消耗本回合），随后 AI 回步（走子或翻子） */
router.post('/games/:id/flip', async (req, res) => {
  const game = getGame(req.params.id, req.userId);
  if (!game) return res.status(404).json({ msg: '对局不存在' });
  if (game.variant !== 'dark') return res.status(400).json({ msg: '只有暗棋可以翻子' });
  if (game.result) return res.status(400).json({ msg: '对局已结束' });
  const lg = getLive(game);
  const myColor = userColor(game, req.userId);
  if (lg.state.turn !== myColor) return res.status(400).json({ msg: '还没轮到你' });
  const r = Number(req.body && req.body.r), c = Number(req.body && req.body.c);
  const piece = variantApplyFlip(game, lg, r, c, myColor);
  if (!piece) return res.status(400).json({ msg: '该位置不是你的扣置子' });
  let gs = E.gameStatus(lg.state);
  let aiMove = null, aiFlip = null;
  if (!gs.over && game.mode === 'ai') {
    const step = await variantAiStep(game, lg);
    await sleepThink(step && step.ai);
    if (refreshGameResult(game)) return res.json({ state: publicState(game, lg), flipped: piece, aiMove: null, aiFlip: null }); // 暗棋翻子后思考期认输：AI 不再回步
    if (step && step.flip) { variantApplyFlip(game, lg, step.flip[0], step.flip[1], lg.state.turn); aiFlip = step.flip; }
    else if (step && step.move) { lg.state = E.applyMove(lg.state, step.move); variantAfterMove(game, lg, step.move); aiMove = { from: step.move.from, to: step.move.to }; }
    gs = E.gameStatus(lg.state);
    if (gs.over) finishGame(game, normResult(gs.result), gs.reason);
  }
  saveMoves(game, lg);
  res.json({ state: publicState(game, lg), flipped: piece, aiMove, aiFlip });
});

/* 悔棋：人机退 2 步（连 AI 的回步），残局退 1 步；联机不支持 */
router.post('/games/:id/undo', (req, res) => {
  if (chessCfg().chess_allow_undo === '0') return res.status(403).json({ msg: '站长已关闭悔棋' });
  const game = getGame(req.params.id, req.userId);
  if (!game) return res.status(404).json({ msg: '对局不存在' });
  if (game.mode === 'online') return res.status(400).json({ msg: '联机对局不支持悔棋' });
  if (game.result) return res.status(400).json({ msg: '对局已结束，不能悔棋' });
  const lg = getLive(game);
  const myColor = userColor(game, req.userId);
  if (lg.state.turn !== myColor) return res.status(400).json({ msg: '对方思考中，稍后再悔' });
  const steps = Math.min(2, lg.state.moves.length); // 人机/残局 AI 都应招，退一整轮 2 步（残局只退1步会卡死）
  if (lg.state.moves.length < steps) return res.status(400).json({ msg: '步数不足，无法悔棋' });
  if (game.variant === 'dark' || game.variant === 'jieqi') {
    // 变体悔棋：按变体快照历史回退（棋盘+covered 一并恢复）
    const vs = variantState(game.id);
    const hist = safeArr(vs.history);
    if (hist.length <= steps) return res.status(400).json({ msg: '步数不足，无法悔棋' });
    const target = safeObj(hist[hist.length - 1 - steps]);
    if (!target.f) return res.status(400).json({ msg: '悔棋历史数据损坏，无法回退' }); /* fix1299 */
    const st = E.parseFen(target.f);
    st.moves = lg.state.moves.slice(0, lg.state.moves.length - steps);
    lg.state = st;
    db.prepare('UPDATE chess_variant_state SET board_fen=?, covered=?, history=? WHERE game_id=?')
      .run(target.f, JSON.stringify(target.c), JSON.stringify(hist.slice(0, hist.length - steps)), game.id);
    saveMoves(game, lg);
    return res.json({ state: publicState(game, lg) });
  }
  let st = E.parseFen(game.fen_start);
  const keep = lg.state.moves.slice(0, lg.state.moves.length - steps);
  for (const m of keep) st = E.applyMove(st, m);
  lg.state = st;
  saveMoves(game, lg);
  res.json({ state: publicState(game, lg) });
});

/* 认输 */
router.post('/games/:id/resign', (req, res) => {
  const game = getGame(req.params.id, req.userId);
  if (!game) return res.status(404).json({ msg: '对局不存在' });
  if (game.result) return res.status(400).json({ msg: '对局已结束' });
  const myColor = userColor(game, req.userId);
  finishGame(game, myColor === 'r' ? 'black' : 'red', 'resign');
  const lg = getLive(game); saveMoves(game, lg);
  res.json({ state: publicState(game, lg) });
});

/* 求和：人机——先过限频与步数/时长门槛（防开局秒和刷分），再由 AI 按局势决定
   （AI 仅在不占优（评估 <= +80 对 AI 而言）或步数>=60 时接受）；残局不接受。
   即使接受，协商和 ELO delta 恒为 0（见 settleElo）。 */
router.post('/games/:id/draw', (req, res) => {
  if (chessCfg().chess_allow_draw === '0') return res.status(403).json({ msg: '站长已关闭求和' });
  const game = getGame(req.params.id, req.userId);
  if (!game) return res.status(404).json({ msg: '对局不存在' });
  if (game.result) return res.status(400).json({ msg: '对局已结束' });
  if (game.mode !== 'ai') return res.status(400).json({ msg: '该模式请通过联机通道协商求和' });
  const lg = getLive(game);
  const gateMsg = drawGateMsg(lg.state.moves.length, game.created_at);
  if (gateMsg) return res.json({ accepted: false, msg: gateMsg }); /* 5.0.5 门槛拒绝不记冷却，下满步数可立即再求和 */
  const rateMsg = drawOfferRateMsg(req.userId);
  if (rateMsg) return res.json({ accepted: false, msg: rateMsg });
  const aiColor = game.red_id === 0 ? 'r' : 'b';
  let ev = 0;
  try { ev = E.evaluate(lg.state.board) * (aiColor === 'r' ? 1 : -1); } catch { ev = lg.state.moves.length >= 40 ? -1 : 999; } // 5.0.5 评估异常不报错：长局接受、短局拒绝并明说
  if (ev <= 80 || lg.state.moves.length >= 60) {
    finishGame(game, 'draw', 'draw-agreed');
    saveMoves(game, lg);
    return res.json({ accepted: true, state: publicState(game, lg) });
  }
  res.json({ accepted: false, msg: 'AI 认为局势占优，拒绝求和' });
});

/* 超时声明（人机/残局）：按服务端时钟校验行棋方是否真的超时 */
router.post('/games/:id/timeout', (req, res) => {
  const game = getGame(req.params.id, req.userId);
  if (!game) return res.status(404).json({ msg: '对局不存在' });
  if (game.result) return res.status(400).json({ msg: '对局已结束' });
  const lg = getLive(game);
  if (!lg.clocks) return res.status(400).json({ msg: '本局未设计时' });
  const turn = lg.state.turn;
  const remain = lg.clocks[turn === 'r' ? 'red' : 'black'] - (Date.now() - (lg.clocks.lastAt || Date.now()));
  if (remain > 0) return res.status(400).json({ msg: '对方尚未超时' });
  finishGame(game, turn === 'r' ? 'black' : 'red', 'timeout');
  saveMoves(game, lg);
  res.json({ state: publicState(game, lg) });
});

/* 再来一局（换先）：人机直接按 side 交换新建；联机走房间 rematch（见 socket/rooms） */
router.post('/games/:id/rematch', async (req, res) => {
  const game = getGame(req.params.id, req.userId);
  if (!game) return res.status(404).json({ msg: '对局不存在' });
  if (game.mode !== 'ai') return res.status(400).json({ msg: '联机换先请在房间内点「再来一局」' });
  const wasRed = game.red_id === req.userId;
  try { res.json(await createAiGame(req.userId, { level: game.level, variant: game.variant, handicap: game.handicap, timeControl: game.time_control, side: wasRed ? 'black' : 'red', style: game.ai_style })); } catch (e) { res.status(500).json({ msg: '创建对局失败，请重试' }); }
});

/* 对局历史（回放数据在详情里） */
router.get('/games', (req, res) => {
  const uid = req.userId;
  const rows = db.prepare('SELECT g.*, (SELECT username FROM users WHERE id=g.red_id) red_name, (SELECT username FROM users WHERE id=g.black_id) black_name FROM chess_games g WHERE g.red_id=? OR g.black_id=? ORDER BY g.id DESC LIMIT 50').all(uid, uid);
  res.json({ games: rows.map(g => ({ ...g, moves: undefined, movesCount: (() => { try { return safeArr(g.moves).length; } catch { return 0; } })() })) });
});
router.get('/games/:id', (req, res) => {
  const game = getGame(req.params.id, req.userId);
  if (!game) return res.status(404).json({ msg: '对局不存在' });
  const lg = getLive(game);
  res.json({ game: { ...game, moves: safeArr(game.moves) }, state: publicState(game, lg) });
});

/* 战绩面板 */
router.get('/stats', (req, res) => {
  const uid = req.userId;
  const ai = getRating(uid, 'ai'), on = getRating(uid, 'online');
  const agg = db.prepare(`SELECT mode, COUNT(*) total,
    SUM(CASE WHEN result!='' THEN 1 ELSE 0 END) finished,
    SUM(CASE WHEN result='' THEN 1 ELSE 0 END) unfinished,
    SUM(CASE WHEN (red_id=? AND result='red') OR (black_id=? AND result='black') THEN 1 ELSE 0 END) wins,
    SUM(CASE WHEN result='draw' THEN 1 ELSE 0 END) draws,
    COALESCE(SUM(json_array_length(moves)),0) total_moves,
    COALESCE(SUM(duration_ms),0) total_ms
    FROM chess_games WHERE (red_id=? OR black_id=?) GROUP BY mode`).all(uid, uid, uid, uid); /* 5.0.5 未终局也计入总场次并单列进行中，退出未下完不再显示 0 局 */
  const capAgg = db.prepare('SELECT moves, red_id FROM chess_games WHERE red_id=? OR black_id=?').all(uid, uid)
    .reduce((acc, g) => {
      let arr = []; try { arr = safeArr(g.moves); } catch { return acc; }
      const iAmRed = g.red_id === uid;
      arr.forEach((m, i) => { if (m.captured && ((i % 2 === 0) === iAmRed)) acc[E.typeOf(m.captured)] = (acc[E.typeOf(m.captured)] || 0) + 1; });
      return acc;
    }, {});
  res.json({
    ratings: { ai: { ...ai, rank: eloRank(ai.elo) }, online: { ...on, rank: eloRank(on.elo) } },
    byMode: agg, capturedByMe: capAgg, ranks: RANKS,
  });
});

/* 残局闯关 */
router.get('/puzzles', (req, res) => {
  const prog = db.prepare('SELECT * FROM chess_puzzle_progress WHERE user_id=?').all(req.userId);
  const pm = {}; prog.forEach(p => { pm[p.puzzle_id] = p; });
  res.json({ puzzles: PUZZLES.map(p => ({ id: p.id, name: p.name, grade: p.grade, fen: p.fen, goal: p.goal, hint: p.hint, progress: pm[p.id] || null })) });
});
router.post('/puzzles/:id/start', (req, res) => {
  const pz = puzzleById(req.params.id);
  if (!pz) return res.status(404).json({ msg: '残局不存在' });
  const info = db.prepare('INSERT INTO chess_games(red_id, black_id, mode, level, fen_start, created_at) VALUES (?,0,?, ?,?,?)')
    .run(req.userId, 'puzzle', pz.id, pz.fen, Date.now());
  const game = getGame(Number(info.lastInsertRowid), req.userId);
  const lg = { state: E.parseFen(pz.fen), clocks: null, drawOfferBy: 0 };
  liveGames.set(game.id, lg);
  res.json({ game: { id: game.id, mode: 'puzzle', puzzle: { id: pz.id, name: pz.name, goal: pz.goal, hint: pz.hint } }, state: publicState(game, lg) });
});
router.post('/puzzles/:id/hint', (req, res) => {
  const pz = puzzleById(req.params.id);
  if (!pz) return res.status(404).json({ msg: '残局不存在' });
  res.json({ hint: pz.hint, firstMove: pz.solution[0] || null });
});

/* ================================================================
 * 联机房间（内存 Map；对局落库到 chess_games mode=online）
 * ================================================================ */
const rooms = new Map(); // code -> room
function roomCode() {
  let code;
  do { code = crypto.randomBytes(3).toString('hex').toUpperCase(); } while (rooms.has(code));
  return code;
}
const hashPw = pw => crypto.createHash('sha256').update('chess:' + pw).digest('hex');
function roomSnapshot(room) {
  const st = room.state;
  const gs = st ? E.gameStatus(st) : null;
  return {
    code: room.code, status: room.status, hasPassword: !!room.pwHash,
    hostId: room.hostId, guestId: room.guestId, spectators: room.spectators.size,
    hostColor: 'r', timeControl: room.timeControl, swapCount: room.swapCount || 0,
    fen: st ? E.toFen(st) : null, turn: st ? st.turn : 'r',
    inCheck: gs ? gs.inCheck : false, over: room.status === 'finished',
    result: room.result || null, reason: room.reason || null,
    moves: room.moves.map(m => ({ from: m.from, to: m.to, piece: m.piece, captured: m.captured })),
    clocks: room.clocks, gameId: room.gameId || null,
    legalMoves: st && room.status === 'playing' ? E.genMoves(st).map(m => ({ from: m.from, to: m.to, captured: m.captured })) : [],
  };
}
function startRoomGame(room) {
  const redId = room.swapCount % 2 === 0 ? room.hostId : room.guestId;
  const blackId = room.swapCount % 2 === 0 ? room.guestId : room.hostId;
  room.redId = redId; room.blackId = blackId;
  const info = db.prepare('INSERT INTO chess_games(red_id, black_id, mode, level, fen_start, time_control, created_at) VALUES (?,?,?,0,?,?,?)')
    .run(redId, blackId, 'online', E.START_FEN, room.timeControl || 0, Date.now());
  room.gameId = Number(info.lastInsertRowid);
  room.gameStartedAt = Date.now();
  room.state = E.parseFen(E.START_FEN);
  room.moves = [];
  room.clocks = newClocks(room.timeControl || 0);
  room.status = 'playing';
  room.result = null; room.reason = null; room.drawOfferBy = 0;
}
function finishRoom(room, result, reason) {
  if (room.status === 'finished') return;
  room.status = 'finished'; room.result = result; room.reason = reason;
  const game = db.prepare('SELECT * FROM chess_games WHERE id=?').get(room.gameId);
  if (game && !game.result) {
    db.prepare("UPDATE chess_games SET moves=? WHERE id=? AND (result='' OR result IS NULL)").run(JSON.stringify(room.moves), room.gameId);
    finishGame(game, result, reason);
  }
}

router.post('/rooms', (req, res) => {
  const b = req.body || {};
  const tc = [0, 300, 600, 900, 1800].includes(+b.timeControl) ? +b.timeControl : 0;
  const code = roomCode();
  rooms.set(code, {
    code, hostId: req.userId, guestId: 0, spectators: new Set(),
    pwHash: b.password ? hashPw(String(b.password).slice(0, 32)) : '',
    status: 'waiting', state: null, moves: [], clocks: null, timeControl: tc,
    createdAt: Date.now(), swapCount: 0, gameId: null, drawOfferBy: 0,
  });
  res.json({ code, room: roomSnapshot(rooms.get(code)) });
});
router.get('/rooms', (req, res) => {
  const list = [...rooms.values()].filter(r => r.status !== 'finished')
    .map(r => ({ code: r.pwHash && r.hostId !== req.userId && r.guestId !== req.userId ? null : r.code, hostId: r.hostId, status: r.status, hasPassword: !!r.pwHash, timeControl: r.timeControl, spectators: r.spectators.size, createdAt: r.createdAt })); /* fix1302 密码房码不公开 */
  res.json({ rooms: list });
});
router.post('/rooms/match', (req, res) => { /* fix1302 快速匹配：有等待公开房直接加入开局，没有就建房等 */
  const uid = req.userId;
  const wait = [...rooms.values()].find(r => r.status === 'waiting' && !r.guestId && !r.pwHash && r.hostId !== uid);
  if (wait) {
    wait.guestId = uid; startRoomGame(wait);
    emitRoom(wait, 'chess:opponent-joined', { uid });
    emitRoom(wait, 'chess:state', roomSnapshot(wait));
    return res.json({ code: wait.code, role: 'guest', matched: true, room: roomSnapshot(wait) });
  }
  const own = [...rooms.values()].find(r => r.status === 'waiting' && r.hostId === uid);
  if (own) return res.json({ code: own.code, role: 'host', matched: false, room: roomSnapshot(own) });
  const code = roomCode();
  rooms.set(code, { code, hostId: uid, guestId: 0, spectators: new Set(), pwHash: '', status: 'waiting', state: null, moves: [], clocks: null, timeControl: 0, createdAt: Date.now(), swapCount: 0, gameId: null, drawOfferBy: 0 });
  res.json({ code, role: 'host', matched: false, room: roomSnapshot(rooms.get(code)) });
});
router.get('/rooms/mine', (req, res) => {
  const mine = [...rooms.values()].filter(r => r.hostId === req.userId || r.guestId === req.userId || r.spectators.has(req.userId));
  res.json({ rooms: mine.map(roomSnapshot) });
});
router.post('/rooms/:code/join', (req, res) => {
  const room = rooms.get(String(req.params.code || '').toUpperCase());
  if (!room) return res.status(404).json({ msg: '房间不存在或已解散' });
  if (room.pwHash && hashPw(String((req.body || {}).password || '').slice(0, 32)) !== room.pwHash) return res.status(403).json({ msg: '房间密码不正确' });
  const uid = req.userId;
  const as = (req.body || {}).as === 'spectator' ? 'spectator' : 'player';
  if (uid === room.hostId) return res.json({ role: 'host', room: roomSnapshot(room) });
  if (uid === room.guestId) return res.json({ role: 'guest', room: roomSnapshot(room) });
  if (as === 'player' && !room.guestId && room.status === 'waiting') {
    room.guestId = uid;
    startRoomGame(room);
    emitRoom(room, 'chess:opponent-joined', { uid });
    emitRoom(room, 'chess:state', roomSnapshot(room));
    return res.json({ role: 'guest', room: roomSnapshot(room) });
  }
  room.spectators.add(uid);
  res.json({ role: 'spectator', room: roomSnapshot(room) });
});

/* ---------------- socket（自包含：懒挂载到全局 io） ---------------- */
let ioRef = null;
function emitRoom(room, ev, data) {
  if (ioRef) ioRef.to('chess:room:' + room.code).emit(ev, data);
}
function hookIo() {
  if (ioRef) return true;
  let io = null;
  try { io = require('../utils/io').getIo(); } catch {}
  if (!io) return false;
  ioRef = io;
  io.on('connection', socket => {
    if (!socket.uid) return; // 局域网访客连接不处理
    const uid = socket.uid;
    const myRoom = () => [...rooms.values()].find(r => r.hostId === uid || r.guestId === uid || r.spectators.has(uid));
    socket.on('chess:join', (data) => {
      const room = rooms.get(String((data && data.code) || '').toUpperCase());
      if (!room) return socket.emit('chess:error', { msg: '房间不存在' });
      if (room.hostId !== uid && room.guestId !== uid && !room.spectators.has(uid)) return socket.emit('chess:error', { msg: '请先通过接口加入房间' });
      socket.join('chess:room:' + room.code);
      socket.emit('chess:state', roomSnapshot(room)); // 断线重连：按房间+用户直接恢复局面
    });
    socket.on('chess:move', (data) => {
      const room = rooms.get(String((data && data.code) || '').toUpperCase());
      if (!room || room.status !== 'playing') return socket.emit('chess:error', { msg: '对局未在进行中' });
      const myColor = room.redId === uid ? 'r' : room.blackId === uid ? 'b' : null;
      if (!myColor) return socket.emit('chess:error', { msg: '观战者不能落子' });
      if (room.state.turn !== myColor) return socket.emit('chess:error', { msg: '还没轮到你' });
      const mv = (data && data.move) || E.parseCoord(data && data.coord) || E.parseMoveString(data && data.moveStr);
      if (!mv) return socket.emit('chess:error', { msg: '着法格式错误' });
      let ns;
      try { ns = E.applyMove(room.state, mv); } catch { return socket.emit('chess:error', { msg: '非法着法' }); }
      room.state = ns;
      const played = ns.moves[ns.moves.length - 1];
      room.moves.push(played);
      room.drawOfferBy = 0;
      if (room.clocks) {
        const lgLike = { clocks: room.clocks };
        if (tickClocks(lgLike, myColor)) {
          finishRoom(room, myColor === 'r' ? 'black' : 'red', 'timeout');
          emitRoom(room, 'chess:over', roomSnapshot(room));
          return;
        }
      }
      const gs = E.gameStatus(room.state);
      emitRoom(room, 'chess:move', { move: { from: played.from, to: played.to, piece: played.piece, captured: played.captured }, fen: E.toFen(room.state), turn: room.state.turn, inCheck: gs.inCheck, clocks: room.clocks, by: uid });
      if (gs.over) { finishRoom(room, normResult(gs.result), gs.reason); emitRoom(room, 'chess:over', roomSnapshot(room)); }
      else {
        const game = db.prepare('SELECT * FROM chess_games WHERE id=?').get(room.gameId);
        if (game) db.prepare('UPDATE chess_games SET moves=?, clocks=? WHERE id=?').run(JSON.stringify(room.moves), room.clocks ? JSON.stringify(room.clocks) : '', room.gameId);
      }
    });
    socket.on('chess:resign', (data) => {
      const room = rooms.get(String((data && data.code) || '').toUpperCase());
      if (!room || room.status !== 'playing') return;
      const myColor = room.redId === uid ? 'r' : room.blackId === uid ? 'b' : null;
      if (!myColor) return;
      finishRoom(room, myColor === 'r' ? 'black' : 'red', 'resign');
      emitRoom(room, 'chess:over', roomSnapshot(room));
    });
    socket.on('chess:draw-offer', (data) => {
      const room = rooms.get(String((data && data.code) || '').toUpperCase());
      if (!room || room.status !== 'playing') return;
      if (room.redId !== uid && room.blackId !== uid) return;
      const rateMsg = drawOfferRateMsg(uid);
      if (rateMsg) return socket.emit('chess:error', { msg: rateMsg });
      const gateMsg = drawGateMsg(room.moves.length, room.gameStartedAt || room.createdAt);
      if (gateMsg) return socket.emit('chess:error', { msg: gateMsg });
      room.drawOfferBy = uid;
      socket.to('chess:room:' + room.code).emit('chess:draw-offer', { from: uid });
    });
    socket.on('chess:draw-answer', (data) => {
      const room = rooms.get(String((data && data.code) || '').toUpperCase());
      if (!room || room.status !== 'playing' || !room.drawOfferBy || room.drawOfferBy === uid) return;
      if (room.redId !== uid && room.blackId !== uid) return; // 观战者不能决定和棋
      if (data && data.accept) {
        const gateMsg = drawGateMsg(room.moves.length, room.gameStartedAt || room.createdAt);
        if (gateMsg) { room.drawOfferBy = 0; return socket.emit('chess:error', { msg: gateMsg }); }
        finishRoom(room, 'draw', 'draw-agreed'); emitRoom(room, 'chess:over', roomSnapshot(room));
      }
      else { room.drawOfferBy = 0; socket.to('chess:room:' + room.code).emit('chess:draw-declined', { from: uid }); }
    });
    socket.on('chess:timeout', (data) => {
      const room = rooms.get(String((data && data.code) || '').toUpperCase());
      if (!room || room.status !== 'playing' || !room.clocks) return;
      if (room.redId !== uid && room.blackId !== uid) return; // 观战者不能触发超时终局
      const turn = room.state.turn;
      const remain = room.clocks[turn === 'r' ? 'red' : 'black'] - (Date.now() - (room.clocks.lastAt || Date.now()));
      if (remain > 0) return socket.emit('chess:error', { msg: '对方尚未超时' });
      finishRoom(room, turn === 'r' ? 'black' : 'red', 'timeout');
      emitRoom(room, 'chess:over', roomSnapshot(room));
    });
    /* 换先再来一局：对局结束后任一玩家发起，双方自动交换红黑重开（连局换先） */
    socket.on('chess:rematch', (data) => {
      const room = rooms.get(String((data && data.code) || '').toUpperCase());
      if (!room || room.status !== 'finished') return socket.emit('chess:error', { msg: '对局尚未结束' });
      if (room.hostId !== uid && room.guestId !== uid) return;
      room.swapCount = (room.swapCount || 0) + 1;
      startRoomGame(room);
      emitRoom(room, 'chess:state', roomSnapshot(room));
    });
    socket.on('disconnect', () => {
      const room = myRoom();
      if (room && room.status === 'playing') socket.to('chess:room:' + room.code).emit('chess:opponent-offline', { uid });
    });
  });
  return true;
}
/* server.js 先挂路由后 initSocket：轮询等 io 就绪后挂载（unref 不挡退出） */
const hookTimer = setInterval(() => { if (hookIo()) clearInterval(hookTimer); }, 500);
hookTimer.unref();
router.use((req, res, next) => { hookIo(); next(); });

/* ================================================================
 * (27) 古谱研习：内置经典古谱局例（坐标棋谱 + 逐步讲解），前端逐步推进/回退
 * ================================================================ */
const ANCIENT = [
  { id: 1, title: '橘中秘 · 顺炮开局', source: '《橘中秘》', intro: '明代朱晋祯所著《橘中秘》是象棋谱的里程碑。此局为顺炮布局的经典定式开端：双方同架中炮，红方横车直出，讲究先出大子、抢占要点。', moves: [
    { m: '7,7-7,4', t: '炮二平五：当头炮直指中卒，是最具攻击性的开局。' },
    { m: '0,7-2,6', t: '马八进七：跃马护中卒，黑方先稳住中路。' },
    { m: '9,7-7,6', t: '马二进三：红马盘河待发，与中炮遥相呼应。' },
    { m: '0,8-0,7', t: '车一平二：黑车直出，准备与红车在二路对峙。' },
    { m: '9,8-9,7', t: '车一平二：红车占二路，顺炮横车的骨架成形。' },
    { m: '2,1-2,4', t: '炮二平五：黑方同样架起中炮——顺炮局成立。' },
    { m: '7,1-7,2', t: '炮八平七：红左炮靠拢中路，蓄势压向黑方右翼。' },
    { m: '3,6-4,6', t: '卒七进一：黑方挺卒活马，疏通马路。' },
    { m: '6,6-5,6', t: '兵七进一：红方对挺七兵，马路与兵线同时打开。' },
    { m: '2,7-6,7', t: '炮八进四：黑炮过河压境，顺炮局进入中盘绞杀。' },
    { m: '7,4-3,4', t: '炮五进四：红中炮借兵作炮架打掉中卒，先手破局。' },
  ] },
  { id: 2, title: '梅花谱 · 屏风马破当头炮', source: '《梅花谱》', intro: '清代王再越《梅花谱》以屏风马抗当头炮著称，讲究后发制人。此局演示屏风马双马盘踞河口、双炮错位的基本阵形。', moves: [
    { m: '7,7-7,4', t: '炮二平五：红方仍以当头炮开局。' },
    { m: '0,1-2,2', t: '马二进三：黑马正起，屏风马的第一步。' },
    { m: '9,7-7,6', t: '马二进三：红马跃出，准备压向河口。' },
    { m: '0,7-2,6', t: '马八进七：双马连环如屏风，屏风马成形。' },
    { m: '6,4-5,4', t: '兵五进一：红挺中兵，欲强行冲破中路。' },
    { m: '3,4-4,4', t: '卒五进一：黑卒对冲中路——梅花谱名局正是在此变例上展开。' },
    { m: '9,8-9,7', t: '车一平二：红车直出抢二路。' },
    { m: '2,7-2,8', t: '炮八平九：黑炮边线展开，暗伏亮车打马之意。' },
    { m: '7,1-7,0', t: '炮八平九：红炮边线展开，准备亮车。' },
    { m: '0,0-1,0', t: '车九进一：黑车上提保炮兼守肋道，阵形稳固。' },
  ] },
  { id: 3, title: '橘中秘 · 过宫炮', source: '《橘中秘》', intro: '过宫炮是《橘中秘》推崇的稳健布局：炮过九宫侧翼展开，攻守兼备，与当头炮的锋芒毕露形成对照。', moves: [
    { m: '7,7-7,6', t: '炮二平六：过宫炮——炮越九宫，转向左翼。' },
    { m: '0,1-2,2', t: '马二进三：黑方起马应对。' },
    { m: '9,7-7,8', t: '马二进一：过宫炮同翼多走边马，红马绕道而行。' },
    { m: '3,2-4,2', t: '卒三进一：黑挺边卒，活通车路。' },
    { m: '9,0-7,0', t: '车九进二：红车直出巡河，接应左翼炮马。' },
    { m: '0,7-2,6', t: '马八进七：黑双马齐出，稳守中路。' },
    { m: '7,1-5,1', t: '炮八进二：红炮巡河，控制河界要点。' },
    { m: '2,1-4,1', t: '炮二进二：黑炮同样巡河对峙。' },
    { m: '6,2-5,2', t: '兵三进一：红兵开边路，准备活马通车。' },
    { m: '0,8-0,7', t: '车一平二：黑车直出，布局阶段结束。' },
  ] },
  { id: 4, title: '反梅花谱 · 五七炮', source: '《反梅花谱》', intro: '清代巴吉人《反梅花谱》针对屏风马创五七炮变例：双炮齐压、进车过河，攻势凌厉，是后发制人对先发制人的再回应。', moves: [
    { m: '7,7-7,4', t: '炮二平五：当头炮开局不变。' },
    { m: '0,1-2,2', t: '马二进三：黑方屏风马起势。' },
    { m: '9,7-7,6', t: '马二进三：红马跃出。' },
    { m: '0,7-2,6', t: '马八进七：屏风马双马成形。' },
    { m: '9,8-9,7', t: '车一平二：红车直出。' },
    { m: '0,0-0,1', t: '车九平八：黑车横出对抢二路。' },
    { m: '7,1-7,3', t: '炮八平七：五七炮的标志——左炮平七压马。' },
    { m: '3,6-4,6', t: '卒七进一：黑挺卒活马，缓解炮压。' },
    { m: '9,7-5,7', t: '车二进四：红车巡河，攻守两便。' },
    { m: '2,7-3,7', t: '炮八进一：黑炮逼近红车，交换主动权。' },
    { m: '5,7-5,4', t: '车二平五：红车占中，压住黑方中卒防线。' },
  ] },
  { id: 5, title: '自出洞来无敌手 · 仙人指路', source: '《自出洞来无敌手》', intro: '仙人指路（进兵局）投石问路、变化万千，清代《自出洞来无敌手》多有收录：先挺七兵试探对手，再决定主攻方向。', moves: [
    { m: '6,6-5,6', t: '兵七进一：仙人指路，先手试探。' },
    { m: '3,6-4,6', t: '卒七进一：黑方对挺七卒，最常见的应法。' },
    { m: '9,7-7,6', t: '马二进三：红马跃出，中路与右翼兼顾。' },
    { m: '0,7-2,6', t: '马八进七：黑马正起应对。' },
    { m: '9,8-9,7', t: '车一平二：红车直出抢位。' },
    { m: '0,1-2,0', t: '马二进一：黑马边路蓄势，避开炮口。' },
    { m: '7,1-7,3', t: '炮八平七：红左炮压向黑马，五七炮味道渐浓。' },
    { m: '0,0-0,1', t: '车九平八：黑车横出对位。' },
    { m: '7,3-5,3', t: '炮七进二：红炮巡河控制河界，静待黑方露出破绽。' },
    { m: '2,1-2,4', t: '炮二平五：黑方架起中炮还以颜色，局面对攻。' },
  ] },
  { id: 6, title: '适情雅趣 · 起马局', source: '《适情雅趣》', intro: '清代徐芝选编《适情雅趣》残局与全局并重。此为起马局示例：双马先行、缓架炮台，属柔性布局，讲究细水长流。', moves: [
    { m: '9,7-7,6', t: '马二进三：起马局——先马后炮，柔中带刚。' },
    { m: '0,1-2,2', t: '马二进三：黑马对起。' },
    { m: '9,1-7,2', t: '马八进七：红双马连环，阵形如雁。' },
    { m: '0,7-2,6', t: '马八进七：黑双马同样连环对峙。' },
    { m: '6,4-5,4', t: '兵五进一：红挺中兵，打开中路。' },
    { m: '3,4-4,4', t: '卒五进一：黑卒对冲，双方中路见血。' },
    { m: '7,1-5,1', t: '炮八进二：红炮巡河而起，马炮联攻蓄势。' },
    { m: '0,8-0,7', t: '车一平二：黑车直出，不与红炮纠缠。' },
    { m: '9,8-9,7', t: '车一平二：红车同步直出，柔性布局亮出獠牙。' },
    { m: '2,7-3,7', t: '炮八进一：黑炮逼近红车，布局收官进入中盘。' },
  ] },
];

/* v1.23.42 AI对AI：双边各选简单/普通/大师/棋圣，云端对打观战，战绩回放存云端 */
db.exec(`CREATE TABLE IF NOT EXISTS chess_aivsai(id INTEGER PRIMARY KEY AUTOINCREMENT,owner_id INTEGER,red_level INTEGER,black_level INTEGER,fen TEXT,moves TEXT DEFAULT '[]',result TEXT DEFAULT '',reason TEXT DEFAULT '',created_at INTEGER,finished_at INTEGER DEFAULT 0)`);
const aivsaiView=r=>r?{id:r.id,redLevel:r.red_level,blackLevel:r.black_level,redName:E.LEVEL_CN[r.red_level],blackName:E.LEVEL_CN[r.black_level],fen:r.fen,moves:safeArr(r.moves),result:r.result,reason:r.reason,plies:safeArr(r.moves).length,created_at:r.created_at,finished_at:r.finished_at,winner:r.result==='red'?E.LEVEL_CN[r.red_level]+'（红）获胜':r.result==='black'?E.LEVEL_CN[r.black_level]+'（黑）获胜':r.result==='draw'?'和棋':''}:null;
router.post('/aivsai', (req,res)=>{const rl=[1,2,3,4].includes(+req.body.redLevel)?+req.body.redLevel:4;const bl=[1,2,3,4].includes(+req.body.blackLevel)?+req.body.blackLevel:2;const info=db.prepare('INSERT INTO chess_aivsai(owner_id,red_level,black_level,fen,created_at) VALUES(?,?,?,?,?)').run(req.userId,rl,bl,E.START_FEN,Date.now());res.json({game:aivsaiView(db.prepare('SELECT * FROM chess_aivsai WHERE id=?').get(Number(info.lastInsertRowid)))});});
router.post('/aivsai/:id/step', async (req,res)=>{try{const r=db.prepare('SELECT * FROM chess_aivsai WHERE id=?').get(Number(req.params.id));if(!r)return res.status(404).json({msg:'对局不存在'});if(r.result)return res.json({game:aivsaiView(r)});let st=E.parseFen(r.fen);const moves=safeArr(r.moves);st.moves=moves.slice();const level=st.turn==='r'?r.red_level:r.black_level;const best=await humanAi(st,level,null);if(!best){db.prepare("UPDATE chess_aivsai SET result=?,reason=?,finished_at=? WHERE id=?").run(st.turn==='r'?'black':'red','无棋可走',Date.now(),r.id);}else{const ns=E.applyMove(st,best.move);moves.push({from:best.move.from,to:best.move.to,piece:best.move.piece,captured:best.move.captured,level,score:best.score,depth:best.depth});const gs=E.gameStatus(ns);let result='',reason='';if(gs.over){result=normResult(gs.result);reason=gs.reason;}else if(moves.length>=300){result='draw';reason='300步判和';}db.prepare('UPDATE chess_aivsai SET fen=?,moves=?,result=?,reason=?,finished_at=? WHERE id=?').run(E.toFen(ns),JSON.stringify(moves),result,reason,result?Date.now():0,r.id);if(result)evolveChess(result,Math.max(r.red_level,r.black_level),'AI对AI');}res.json({game:aivsaiView(db.prepare('SELECT * FROM chess_aivsai WHERE id=?').get(r.id))});}catch(e){res.status(400).json({msg:e.message});}});
router.get('/aivsai', (req,res)=>{const rows=db.prepare('SELECT * FROM chess_aivsai ORDER BY id DESC LIMIT 50').all();const stats=db.prepare("SELECT red_level,black_level,COUNT(*) total,SUM(result='red') red_wins,SUM(result='black') black_wins,SUM(result='draw') draws FROM chess_aivsai WHERE result!='' GROUP BY red_level,black_level").all().map(x=>({...x,redName:E.LEVEL_CN[x.red_level],blackName:E.LEVEL_CN[x.black_level],redWinRate:x.total?Math.round(x.red_wins/x.total*100):0}));res.json({games:rows.map(aivsaiView),stats,total:rows.length});});
router.get('/aivsai/:id', (req,res)=>{const r=db.prepare('SELECT * FROM chess_aivsai WHERE id=?').get(Number(req.params.id));if(!r)return res.status(404).json({msg:'对局不存在'});res.json({game:aivsaiView(r),replay:safeArr(r.moves)});});

router.get('/ancient', (req, res) => res.json(ANCIENT.map(a => ({ id: a.id, title: a.title, source: a.source, intro: a.intro, plies: a.moves.length }))));
router.get('/ancient/:id', (req, res) => { const a = ANCIENT.find(x => x.id === Number(req.params.id)); if (!a) return res.status(404).json({ msg: '古谱不存在' }); res.json(a); });

/* ================================================================
 * (27) 双人协作：两名玩家同执红方、按红方步数奇偶轮流落子，对 AI（普通档）。
 * 服务端校验轮次归属（第偶数步归房主、第奇数步归队友），房间内聊天随状态一并下发。
 * 终局写入 chess_games（mode=coop）进双方历史，协作局不结算 ELO。
 * ================================================================ */
const coopRooms = new Map();
function coopPublic(room, uid) {
  const gs = E.gameStatus(room.state);
  const redMoves = room.state.moves.filter((m, i) => i % 2 === 0).length;
  const nextMover = room.state.turn === 'r' ? (redMoves % 2 === 0 ? room.host_id : room.guest_id) : 0;
  return {
    id: room.id, code: room.code, host_id: room.host_id, guest_id: room.guest_id, status: room.status,
    fen: E.toFen(room.state), turn: room.state.turn, inCheck: gs.inCheck, over: !!room.result, result: room.result, reason: room.reason,
    moves: room.state.moves.map(m => ({ from: m.from, to: m.to, piece: m.piece, captured: m.captured })),
    legalMoves: room.result ? [] : E.genMoves(room.state).map(m => ({ from: m.from, to: m.to, captured: m.captured })),
    next_mover: nextMover, your_turn: uid === nextMover, chat: room.chat.slice(-50),
    host_name: room.host_name, guest_name: room.guest_name,
  };
}
function coopFinish(room, result, reason) {
  if (room.result) return;
  room.result = result; room.reason = reason; room.status = 'finished';
  const info = db.prepare('INSERT INTO chess_games(red_id, black_id, mode, level, fen_start, moves, result, reason, variant, created_at, finished_at, duration_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(room.host_id, room.guest_id || 0, 'coop', 2, E.START_FEN, JSON.stringify(room.state.moves.map(m => ({ from: m.from, to: m.to, piece: m.piece, captured: m.captured }))), result, reason, 'coop', room.created_at, Date.now(), Date.now() - room.created_at);
  room.game_id = Number(info.lastInsertRowid);
}
function userName(uid) { const u = db.prepare('SELECT username FROM users WHERE id=?').get(uid); return u ? u.username : '玩家'; }
router.post('/coop/rooms', (req, res) => {
  let code;
  do { code = String(Math.floor(100000 + Math.random() * 900000)); } while (coopRooms.has(code));
  const room = { id: code, code, host_id: req.userId, host_name: userName(req.userId), guest_id: 0, guest_name: '', status: 'waiting', state: E.parseFen(E.START_FEN), chat: [], result: '', reason: '', created_at: Date.now() };
  coopRooms.set(code, room);
  res.json(coopPublic(room, req.userId));
});
router.post('/coop/rooms/join', (req, res) => {
  const room = coopRooms.get(String(req.body.code || ''));
  if (!room) return res.status(404).json({ msg: '房间不存在' });
  if (room.host_id === req.userId) return res.json(coopPublic(room, req.userId));
  if (room.guest_id && room.guest_id !== req.userId) return res.status(400).json({ msg: '房间已满' });
  room.guest_id = req.userId; room.guest_name = userName(req.userId); room.status = 'playing';
  room.chat.push({ uid: 0, name: '系统', text: `${room.guest_name} 加入协作，本局由房主走红方第 1、3、5… 步，队友走第 2、4、6… 步。`, at: Date.now() });
  res.json(coopPublic(room, req.userId));
});
router.get('/coop/rooms/:code', (req, res) => {
  const room = coopRooms.get(String(req.params.code));
  if (!room || (room.host_id !== req.userId && room.guest_id !== req.userId)) return res.status(404).json({ msg: '房间不存在' });
  res.json(coopPublic(room, req.userId));
});
router.post('/coop/rooms/:code/move', async (req, res) => {
  const room = coopRooms.get(String(req.params.code));
  if (!room || (room.host_id !== req.userId && room.guest_id !== req.userId)) return res.status(404).json({ msg: '房间不存在' });
  if (room.status !== 'playing' || room.result) return res.status(400).json({ msg: '对局未开始或已结束' });
  const pub = coopPublic(room, req.userId);
  if (room.state.turn !== 'r' || pub.next_mover !== req.userId) return res.status(400).json({ msg: '还没轮到你落子（协作轮次由服务端校验）' });
  const mv = (req.body && req.body.move) || E.parseCoord(req.body && req.body.coord);
  if (!mv) return res.status(400).json({ msg: '着法格式错误' });
  try { room.state = E.applyMove(room.state, mv); } catch { return res.status(400).json({ msg: '非法着法' }); }
  let gs = E.gameStatus(room.state);
  if (gs.over) { coopFinish(room, normResult(gs.result), gs.reason); return res.json(coopPublic(room, req.userId)); }
  const best = await humanAi(room.state, 2, { id: 0, ai_style: room.ai_style || (room.ai_style = E.AI_STYLES[Math.floor(Math.random() * 4)]) });
  await sleepThink(best);
  if (room.result) return res.json(coopPublic(room, req.userId)); // 思考期已认输，不再落子
  if (best) room.state = E.applyMove(room.state, best.move);
  gs = E.gameStatus(room.state);
  if (gs.over) coopFinish(room, normResult(gs.result), gs.reason);
  res.json(coopPublic(room, req.userId));
});
router.post('/coop/rooms/:code/chat', (req, res) => {
  const room = coopRooms.get(String(req.params.code));
  if (!room || (room.host_id !== req.userId && room.guest_id !== req.userId)) return res.status(404).json({ msg: '房间不存在' });
  const text = String(req.body.text || '').trim().slice(0, 200);
  if (!text) return res.status(400).json({ msg: '消息为空' });
  room.chat.push({ uid: req.userId, name: userName(req.userId), text, at: Date.now() }); if (room.chat.length > 100) room.chat.splice(0, room.chat.length - 100);
  res.json({ ok: true, chat: room.chat.slice(-50) });
});
router.post('/coop/rooms/:code/resign', (req, res) => {
  const room = coopRooms.get(String(req.params.code));
  if (!room || (room.host_id !== req.userId && room.guest_id !== req.userId)) return res.status(404).json({ msg: '房间不存在' });
  if (room.result) return res.status(400).json({ msg: '对局已结束' });
  coopFinish(room, 'black', 'coop-resign');
  res.json(coopPublic(room, req.userId));
});

/* v1.19.0 后台「象棋 AI」：真人化配置/三档 ELO/决策日志/对局统计 */
const adminRouter = express.Router();
adminRouter.use(adminAuth);
adminRouter.use((req, res, next) => hasPerm(req.admin, 'system')
  ? next() : res.status(403).json({ code: 403, msg: '无系统管理权限' }));
adminRouter.get('/state', (req, res) => {
  const agg = db.prepare(`SELECT mode, COUNT(*) total, SUM(CASE WHEN result!='' THEN 1 ELSE 0 END) finished
    FROM chess_games GROUP BY mode`).all();
  res.json({ code: 0, data: { config: chessCfg(), defaults: CHESS_CFG_DEF,
    styles: E.AI_STYLES.map(k => ({ key: k, name: E.AI_STYLE_CN[k] })),
    elo: { 1: aiElo(1), 2: aiElo(2), 3: aiElo(3), 4: aiElo(4) }, levels: E.LEVEL_CN, computeMode: chessCfg().chess_compute_mode, evolveGen: Number(chessCfg().chess_evolve_gen)||0, games: agg, aiLog: aiLog.slice(0, 30),
    note: '自研引擎：简单/普通应用内本地（后台可切云端），大师/棋圣云端实时计算；可进化有界微调可回滚，不打包 GPL 引擎二进制。' } });
});
adminRouter.post('/config', (req, res) => {
  const b = req.body || {};
  const num = (v, lo, hi) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null; };
  const patch = {};
  for (const k of ['chess_humanize', 'chess_sound', 'chess_anim', 'chess_allow_undo', 'chess_allow_draw', 'chess_dark_blind'])
    if (b[k] !== undefined) patch[k] = (b[k] === '1' || b[k] === 1 || b[k] === true) ? '1' : '0';
  if (b.chess_disturbance !== undefined) patch.chess_disturbance = String(num(b.chess_disturbance, 0, 100) ?? 45);
  if (b.chess_default_style !== undefined)
    patch.chess_default_style = (b.chess_default_style === 'random' || E.AI_STYLES.includes(b.chess_default_style)) ? b.chess_default_style : 'random';
  if (b.chess_think_min_ms !== undefined) patch.chess_think_min_ms = String(num(b.chess_think_min_ms, 0, 5000) ?? 450);
  if (b.chess_think_max_ms !== undefined) patch.chess_think_max_ms = String(num(b.chess_think_max_ms, 0, 8000) ?? 2600);
  for (const lv of [1, 2, 3, 4]) if (b['chess_elo' + lv] !== undefined)
    patch['chess_elo' + lv] = String(num(b['chess_elo' + lv], 600, 3200) ?? AI_ELO[lv]);
  if(b.chess_compute_mode!==undefined)patch.chess_compute_mode=b.chess_compute_mode==='cloud'?'cloud':'local';
  if(b.chess_saint_ms!==undefined)patch.chess_saint_ms=String(num(b.chess_saint_ms,800,5000)??2200);
  if(b.chess_evolve!==undefined)patch.chess_evolve=(b.chess_evolve==='1'||b.chess_evolve===true)?'1':'0';
  if(b.chess_weights!==undefined){try{const w=typeof b.chess_weights==='string'?JSON.parse(b.chess_weights):b.chess_weights;const cl={};for(const k of ['attack','defense','mobility','king','endgame'])cl[k]=Math.max(0.5,Math.min(1.6,Number(w[k])||1));patch.chess_weights=JSON.stringify(cl);}catch{}}
  if(b.rollback_evolve){const last=db.prepare('SELECT * FROM chess_evolve_log ORDER BY id DESC LIMIT 1').get();if(last){patch.chess_weights=last.prev;patch.chess_evolve_gen=String(Math.max(0,(Number(chessCfg().chess_evolve_gen)||1)-1));db.prepare('DELETE FROM chess_evolve_log WHERE id=?').run(last.id);}}
  const up = db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  for (const [k, v] of Object.entries(patch)) up.run(k, v);
  try { writeLog(req.admin.id, 'chess_ai_config', 'chess', 0, { detail: JSON.stringify(patch) }, req.ip); } catch {}
  res.json({ code: 0, data: { config: chessCfg() } });
});

module.exports = router;
module.exports.adminRouter = adminRouter;
module.exports.PUZZLES = PUZZLES;
module.exports.ANCIENT = ANCIENT;
module.exports.coopRooms = coopRooms;
module.exports.rooms = rooms;
module.exports.eloRank = eloRank;
module.exports._test = { finishGame, saveMoves, refreshGameResult, getLive, liveGames, settleElo, drawGateMsg, drawOfferRateMsg, DRAW_MIN_PLIES, DRAW_MIN_MS, DRAW_OFFER_COOLDOWN_MS };
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
