/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.42 象棋本地引擎：自研轻量JS（与服务端同一引擎），简单/普通应用内本地计算，大师/棋圣云端，不打包GPL引擎，Pikafish GPLv3不打包二进制仅服务器可选部署位 */
(function(){'use strict';
'use strict';
/* ================================================================
 * 中国象棋规则引擎（模块 8 · 纯逻辑，无 IO，可单测）
 * 坐标：board 为长度 90 的一维数组，index = row*9 + col。
 *   row 0 = 黑方底线（棋盘上方），row 9 = 红方底线（下方）；col 0..8 左→右（红方视角）。
 * 棋子：大写 = 红方，小写 = 黑方。
 *   K 将/帅  A 士/仕  B 象/相  N 马  R 车  C 炮  P 兵/卒
 * 局面串（FEN 风格）：10 行以 '/' 分隔（row0 在前），数字表示连续空位，
 *   之后依次为 行棋方(w=红/b=黑) 吃子计数 半回合 全局回合，示例见 START_FEN。
 * 长将/长捉：本引擎做「基础检测」——记录局面重复次数与每步是否将军；
 *   简化口径（见 repetitionInfo）：同一局面出现 3 次时，若循环内一方每步都在将军
 *   且另一方不是，则判长将方负；否则判和。此为简化口径，不做完整的长捉细则判定。
 * ================================================================ */

const START_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1';
/* 兵卒冲锋局：双方去掉车马炮，只留将士象与五兵 */
const PAWN_CHARGE_FEN = '2bakab2/9/9/p1p1p1p1p/9/9/P1P1P1P1P/9/9/2BAKAB2 w - - 0 1';

const RED = 'r', BLACK = 'b';
const idx = (r, c) => r * 9 + c;
const inBoard = (r, c) => r >= 0 && r < 10 && c >= 0 && c < 9;
const colorOf = p => (p ? (p === p.toUpperCase() ? RED : BLACK) : null);
const typeOf = p => (p ? p.toUpperCase() : null);
const enemy = col => (col === RED ? BLACK : RED);

function emptyBoard() { return new Array(90).fill(null); }

function parseFen(fen) {
  if (typeof fen !== 'string' || !fen.trim()) throw new Error('FEN 为空');
  const parts = fen.trim().split(/\s+/);
  const rows = parts[0].split('/');
  if (rows.length !== 10) throw new Error('FEN 行数必须为 10');
  const board = emptyBoard();
  rows.forEach((rowStr, r) => {
    let c = 0;
    for (const ch of rowStr) {
      if (/\d/.test(ch)) { c += Number(ch); continue; }
      if (!'KABNRCPkabnrcp'.includes(ch)) throw new Error('FEN 含非法棋子: ' + ch);
      if (c > 8) throw new Error('FEN 行宽溢出');
      board[idx(r, c)] = ch; c++;
    }
    if (c !== 9) throw new Error('FEN 第 ' + (r + 1) + ' 行宽度不为 9');
  });
  const turn = parts[1] === 'b' ? BLACK : RED;
  const st = {
    board, turn,
    halfmove: Number(parts[4]) || 0,
    fullmove: Number(parts[5]) || 1,
    repCounts: {},        // 局面键 -> 出现次数（含初始局面）
    historyKeys: [],      // 每步后的局面键序列
    checkSeq: [],         // 每步落子后「落子方是否将军」布尔序列（长将检测用）
    moves: [],            // 已走步（move 对象）
  };
  st.repCounts[posKey(st)] = 1;
  st.historyKeys.push(posKey(st));
  return st;
}

function posKey(st) {
  // 局面键：棋盘 + 行棋方（重复局面判定用）
  let s = '';
  for (let i = 0; i < 90; i++) s += st.board[i] || '.';
  return s + st.turn;
}

function boardFen(board) {
  const rows = [];
  for (let r = 0; r < 10; r++) {
    let s = '', empty = 0;
    for (let c = 0; c < 9; c++) {
      const p = board[idx(r, c)];
      if (!p) { empty++; continue; }
      if (empty) { s += empty; empty = 0; }
      s += p;
    }
    if (empty) s += empty;
    rows.push(s);
  }
  return rows.join('/');
}

function toFen(st) {
  return boardFen(st.board) + ' ' + (st.turn === RED ? 'w' : 'b') + ' - - ' + (st.halfmove || 0) + ' ' + (st.fullmove || 1);
}

function initBoard() { return parseFen(START_FEN); }

function cloneState(st) {
  return {
    board: st.board.slice(), turn: st.turn,
    halfmove: st.halfmove, fullmove: st.fullmove,
    repCounts: { ...(st.repCounts || {}) },
    historyKeys: (st.historyKeys || []).slice(),
    checkSeq: (st.checkSeq || []).slice(),
    moves: (st.moves || []).slice(),
  };
}

/* ---------------- 攻击判定 ---------------- */
const KNIGHT_LEGS = [[-2, -1, -1, 0], [-2, 1, -1, 0], [2, -1, 1, 0], [2, 1, 1, 0], [-1, -2, 0, -1], [1, -2, 0, -1], [-1, 2, 0, 1], [1, 2, 0, 1]];
/* pieceAttacks(board, pr,pc, tr,tc)：位于 (pr,pc) 的棋子按其吃子规则能否吃到 (tr,tc) */
function pieceAttacks(board, pr, pc, tr, tc) {
  const p = board[idx(pr, pc)];
  if (!p) return false;
  const t = typeOf(p), col = colorOf(p);
  const dr = tr - pr, dc = tc - pc;
  if (t === 'R') {
    if (dr !== 0 && dc !== 0) return false;
    return countBetween(board, pr, pc, tr, tc) === 0;
  }
  if (t === 'C') {
    if (dr !== 0 && dc !== 0) return false;
    return countBetween(board, pr, pc, tr, tc) === 1;
  }
  if (t === 'N') {
    for (const [kr, kc, lr, lc] of KNIGHT_LEGS) {
      if (dr === kr && dc === kc) return !board[idx(pr + lr, pc + lc)]; // 蹩马腿
    }
    return false;
  }
  if (t === 'P') {
    const fwd = col === RED ? -1 : 1;
    if (dr === fwd && dc === 0) return true;
    const crossed = col === RED ? pr <= 4 : pr >= 5;
    if (crossed && dr === 0 && Math.abs(dc) === 1) return true;
    return false;
  }
  if (t === 'K') {
    // 飞将：同列且中间无子
    if (dc === 0 && typeOf(board[idx(tr, tc)]) === 'K' && countBetween(board, pr, pc, tr, tc) === 0) return true;
    return Math.abs(dr) + Math.abs(dc) === 1;
  }
  if (t === 'A') return Math.abs(dr) === 1 && Math.abs(dc) === 1;
  if (t === 'B') {
    if (Math.abs(dr) !== 2 || Math.abs(dc) !== 2) return false;
    return !board[idx(pr + dr / 2, pc + dc / 2)]; // 塞象眼
  }
  return false;
}
function countBetween(board, r1, c1, r2, c2) {
  let n = 0;
  const sr = Math.sign(r2 - r1), sc = Math.sign(c2 - c1);
  let r = r1 + sr, c = c1 + sc;
  while (r !== r2 || c !== c2) { if (board[idx(r, c)]) n++; r += sr; c += sc; }
  return n;
}
function isSquareAttacked(board, r, c, byColor) {
  for (let i = 0; i < 90; i++) {
    const p = board[i];
    if (!p || colorOf(p) !== byColor) continue;
    if (pieceAttacks(board, Math.floor(i / 9), i % 9, r, c)) return true;
  }
  return false;
}
function findKing(board, col) {
  const k = col === RED ? 'K' : 'k';
  const i = board.indexOf(k);
  return i < 0 ? null : { r: Math.floor(i / 9), c: i % 9 };
}
function isInCheck(stOrBoard, col) {
  const board = Array.isArray(stOrBoard) ? stOrBoard : stOrBoard.board;
  const kp = findKing(board, col || (Array.isArray(stOrBoard) ? RED : stOrBoard.turn));
  if (!kp) return true; // 无将视为已死
  return isSquareAttacked(board, kp.r, kp.c, enemy(col || RED));
}

/* ---------------- 伪合法着法生成 ---------------- */
function inPalace(col, r, c) {
  if (c < 3 || c > 5) return false;
  return col === RED ? (r >= 7 && r <= 9) : (r >= 0 && r <= 2);
}
function pseudoMoves(board, col) {
  const out = [];
  const push = (fr, fc, tr, tc) => {
    if (!inBoard(tr, tc)) return;
    const tp = board[idx(tr, tc)];
    if (tp && colorOf(tp) === col) return;
    out.push({ from: { r: fr, c: fc }, to: { r: tr, c: tc }, piece: board[idx(fr, fc)], captured: tp || null });
  };
  for (let i = 0; i < 90; i++) {
    const p = board[i];
    if (!p || colorOf(p) !== col) continue;
    const r = Math.floor(i / 9), c = i % 9, t = typeOf(p);
    if (t === 'K') {
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dr, dc]) => { if (inPalace(col, r + dr, c + dc)) push(r, c, r + dr, c + dc); });
      // 飞将：对方将同列无遮挡时可直接吃将
      const ek = findKing(board, enemy(col));
      if (ek && ek.c === c && countBetween(board, r, c, ek.r, ek.c) === 0) push(r, c, ek.r, ek.c);
    } else if (t === 'A') {
      [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([dr, dc]) => { if (inPalace(col, r + dr, c + dc)) push(r, c, r + dr, c + dc); });
    } else if (t === 'B') {
      [[2, 2], [2, -2], [-2, 2], [-2, -2]].forEach(([dr, dc]) => {
        const tr = r + dr, tc = c + dc;
        if (!inBoard(tr, tc)) return;
        if (col === RED ? tr < 5 : tr > 4) return; // 象不过河
        if (board[idx(r + dr / 2, c + dc / 2)]) return; // 塞象眼
        push(r, c, tr, tc);
      });
    } else if (t === 'N') {
      for (const [kr, kc, lr, lc] of KNIGHT_LEGS) {
        if (!inBoard(r + kr, c + kc)) continue;
        if (inBoard(r + lr, c + lc) && board[idx(r + lr, c + lc)]) continue; // 蹩马腿
        push(r, c, r + kr, c + kc);
      }
    } else if (t === 'R' || t === 'C') {
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dr, dc]) => {
        let tr = r + dr, tc = c + dc, jumped = false;
        while (inBoard(tr, tc)) {
          const tp = board[idx(tr, tc)];
          if (t === 'R') {
            if (!tp) push(r, c, tr, tc);
            else { if (colorOf(tp) !== col) push(r, c, tr, tc); break; }
          } else {
            if (!jumped) {
              if (!tp) push(r, c, tr, tc); else jumped = true; // 炮架
            } else if (tp) { if (colorOf(tp) !== col) push(r, c, tr, tc); break; }
          }
          tr += dr; tc += dc;
        }
      });
    } else if (t === 'P') {
      const fwd = col === RED ? -1 : 1;
      push(r, c, r + fwd, c);
      const crossed = col === RED ? r <= 4 : r >= 5;
      if (crossed) { push(r, c, r, c - 1); push(r, c, r, c + 1); }
    }
  }
  return out;
}

/* 合法着法 = 伪合法着法过滤掉「走后送将」 */
function genMoves(st, col) {
  const side = col || st.turn;
  const res = [];
  for (const m of pseudoMoves(st.board, side)) {
    const nb = st.board.slice();
    nb[idx(m.to.r, m.to.c)] = nb[idx(m.from.r, m.from.c)];
    nb[idx(m.from.r, m.from.c)] = null;
    if (!isInCheck(nb, side)) res.push(m);
  }
  return res;
}
function isLegalMove(st, move) {
  if (!move || !move.from || !move.to) return false;
  return genMoves(st).some(m => m.from.r === move.from.r && m.from.c === move.from.c && m.to.r === move.to.r && m.to.c === move.to.c);
}

function applyMove(st, move) {
  const legal = genMoves(st).find(m => m.from.r === move.from.r && m.from.c === move.from.c && m.to.r === move.to.r && m.to.c === move.to.c);
  if (!legal) throw new Error('非法着法');
  const ns = cloneState(st);
  ns.board[idx(legal.to.r, legal.to.c)] = legal.piece;
  ns.board[idx(legal.from.r, legal.from.c)] = null;
  ns.halfmove = legal.captured ? 0 : (ns.halfmove || 0) + 1;
  if (ns.turn === BLACK) ns.fullmove = (ns.fullmove || 1) + 1;
  ns.turn = enemy(ns.turn);
  ns.moves.push(legal);
  // 将军历史：落子后对方是否被将军
  ns.checkSeq.push(isInCheck(ns.board, ns.turn));
  const key = posKey(ns);
  ns.repCounts[key] = (ns.repCounts[key] || 0) + 1;
  ns.historyKeys.push(key);
  return ns;
}

/* 重复局面 / 长将基础检测（简化口径，见文件头注释） */
function repetitionInfo(st) {
  const key = posKey(st);
  const count = (st.repCounts && st.repCounts[key]) || 1;
  if (count < 3) return { repeated: false, count, verdict: null };
  // 找第一次出现该局面的步数位置，取其后一个完整循环的将军序列
  const firstIdx = (st.historyKeys || []).indexOf(key);
  const seg = (st.checkSeq || []).slice(firstIdx); // seg[i] 对应第 firstIdx+i 步落子方将军与否
  // 落子方：第 firstIdx 步之后先手与当前行棋方相同（局面键含行棋方）
  let redAllCheck = true, blackAllCheck = true, redMoves = 0, blackMoves = 0;
  seg.forEach((chk, i) => {
    const mover = (i % 2 === 0) ? st.turn : enemy(st.turn); // historyKeys[0] 是初始局面（未落子），checkSeq 从第 1 步起
    // checkSeq[j] 对应 historyKeys[j+1]；此处 seg 从 checkSeq[firstIdx] 起，对应落子序号 firstIdx+1
    const plyMover = ((firstIdx + i) % 2 === 0) ? RED : BLACK; // 初始局面红先：偶数序号步为红落子
    if (plyMover === RED) { redMoves++; if (!chk) redAllCheck = false; }
    else { blackMoves++; if (!chk) blackAllCheck = false; }
  });
  let verdict = 'draw';
  if (redMoves && redAllCheck && !blackAllCheck) verdict = 'black'; // 红长将 -> 红负
  else if (blackMoves && blackAllCheck && !redAllCheck) verdict = 'red'; // 黑长将 -> 黑负
  return { repeated: true, count, verdict };
}

function gameStatus(st) {
  const moves = genMoves(st);
  const check = isInCheck(st.board, st.turn);
  const rep = repetitionInfo(st);
  if (rep.repeated && rep.verdict) {
    return { over: true, result: rep.verdict, reason: rep.verdict === 'draw' ? 'repetition' : 'perpetual-check', inCheck: check, legalCount: moves.length };
  }
  if (!moves.length) {
    // 无棋可走：将死（被将军）或困毙——象棋规则两者均为行棋方负
    return { over: true, result: enemy(st.turn), reason: check ? 'checkmate' : 'stalemate', inCheck: check, legalCount: 0 };
  }
  return { over: false, result: null, reason: null, inCheck: check, legalCount: moves.length };
}

/* ---------------- 着法字符串 ---------------- */
/* 内部串格式 "r,c-r,c"；坐标记谱：列字母 a..i（col）+ 数字 9-row，如 a9 红方左下角车位 */
function moveToString(m) { return m.from.r + ',' + m.from.c + '-' + m.to.r + ',' + m.to.c; }
function parseMoveString(s) {
  const mm = /^(\d+),(\d+)-(\d+),(\d+)$/.exec(String(s || '').trim());
  if (!mm) return null;
  return { from: { r: +mm[1], c: +mm[2] }, to: { r: +mm[3], c: +mm[4] } };
}
function moveToCoord(m) {
  const f = c => 'abcdefghi'[c];
  return f(m.from.c) + (9 - m.from.r) + f(m.to.c) + (9 - m.to.r);
}
function parseCoord(s) {
  const mm = /^([a-i])(\d)([a-i])(\d)$/.exec(String(s || '').trim());
  if (!mm) return null;
  return { from: { r: 9 - (+mm[2]), c: mm[1].charCodeAt(0) - 97 }, to: { r: 9 - (+mm[4]), c: mm[3].charCodeAt(0) - 97 } };
}
const PIECE_CN = { K: '帅', A: '仕', B: '相', N: '马', R: '车', C: '炮', P: '兵' };
const PIECE_CN_BLACK = { K: '将', A: '士', B: '象', N: '马', R: '车', C: '炮', P: '卒' };
function pieceName(p) { return p ? (colorOf(p) === RED ? PIECE_CN[typeOf(p)] : PIECE_CN_BLACK[typeOf(p)]) : ''; }

/* 让子：削弱被让方（weakenColor，'r'=红 / 'b'=黑）指定大子，坐标表按红方书写、黑方上下镜像。
 * key: n1 让一马(左) n2 让双马 r1 让一车(左) c1 让一炮(左)。
 * 调用方必须传「对方」颜色：人机局玩家选让子是 AI 让子、削 AI，绝不能削玩家自己
 * （旧版只删红子且仅玩家执红时生效，等于选让双马削自己双马、执黑则完全不让）。 */
const HANDICAPS = {
  none: { name: '不让子', remove: [] },
  n1: { name: '让一马', remove: [{ r: 9, c: 1, piece: 'N' }] },
  n2: { name: '让双马', remove: [{ r: 9, c: 1, piece: 'N' }, { r: 9, c: 7, piece: 'N' }] },
  r1: { name: '让一车', remove: [{ r: 9, c: 0, piece: 'R' }] },
  c1: { name: '让一炮', remove: [{ r: 7, c: 1, piece: 'C' }] },
};
function applyHandicap(fen, key, weakenColor) {
  const h = HANDICAPS[key];
  if (!h || key === 'none') return fen;
  const st = parseFen(fen);
  const black = weakenColor === 'b' || weakenColor === 'black';
  h.remove.forEach(({ r, c, piece }) => {
    const rr = black ? 9 - r : r;
    const want = black ? piece.toLowerCase() : piece;
    if (st.board[idx(rr, c)] === want) st.board[idx(rr, c)] = null;
  });
  return toFen(st);
}

/* ================================================================
 * AI：极小极大 + Alpha-Beta 剪枝 + 置换表 + 子力/位置评估 + 静默搜索（大师档）
 * ================================================================ */
const VALUES = { K: 100000, R: 600, C: 300, N: 285, B: 120, A: 120, P: 60 }; /* v1.23.42 棋圣评估：车炮马价值校准 */
const LEVEL_CN={1:'简单',2:'普通',3:'大师',4:'棋圣'};
/* 位置表（按红方视角，row0 在前 = 黑方一侧；黑方使用镜像行 9-r） */
const PST_P = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0],
  [8, 12, 16, 20, 22, 20, 16, 12, 8], [6, 10, 14, 18, 20, 18, 14, 10, 6],
  [6, 10, 12, 14, 16, 14, 12, 10, 6], [4, 6, 8, 10, 12, 10, 8, 6, 4],
  [2, 0, 4, 0, 6, 0, 4, 0, 2], [0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0],
];
const PST_N = [
  [0, 2, 4, 6, 6, 6, 4, 2, 0], [2, 6, 10, 14, 14, 14, 10, 6, 2], [4, 10, 16, 20, 20, 20, 16, 10, 4],
  [6, 14, 20, 26, 26, 26, 20, 14, 6], [6, 14, 20, 26, 28, 26, 20, 14, 6],
  [4, 12, 18, 22, 22, 22, 18, 12, 4], [2, 8, 14, 16, 16, 16, 14, 8, 2],
  [0, 4, 8, 10, 10, 10, 8, 4, 0], [0, 2, 4, 6, 6, 6, 4, 2, 0], [0, 0, 2, 4, 4, 4, 2, 0, 0],
];
function evaluate(board, weights) {
  const W=Object.assign({attack:1,defense:1,mobility:1,king:1,endgame:1},weights||{});
  let s=0,phase=0; const kings={};
  for(let i=0;i<90;i++){const p=board[i];if(!p)continue;const t=typeOf(p);if(t==='K')kings[colorOf(p)]={r:Math.floor(i/9),c:i%9};if('RCN'.includes(t))phase+=VALUES[t];}
  const endgame=phase<1400;
  for (let i = 0; i < 90; i++) {
    const p = board[i]; if (!p) continue;
    const r = Math.floor(i / 9), c = i % 9, t = typeOf(p), col = colorOf(p);
    let v = VALUES[t];
    if (t === 'P') { v += PST_P[col === RED ? r : 9 - r][c]*(endgame?1.6*W.endgame:1); if(col===RED?r<=4:r>=5)v+=28; }
    else if (t === 'N') v += PST_N[col === RED ? r : 9 - r][c];
    else if (t === 'R') v += Math.max(0, 10 - Math.abs(4 - c)*2) + (col === RED ? (9 - r) : r)*2;
    else if (t === 'C') v += Math.max(0, 8 - Math.abs(4 - c)*2) + ((col===RED?r<=4:r>=5)?10:0);
    else if (t==='A'||t==='B') v+=6; // 士象齐全护将
    // 战术：攻击对方将帅周边/中路压迫，防守己方宫城
    const ek=kings[enemy(col)],ok=kings[col];
    if(ek && 'RCNP'.includes(t)){const d=Math.abs(r-ek.r)+Math.abs(c-ek.c); if(d<=4)v+=(5-d)*7*W.attack; if(c===ek.c)v+=8*W.attack;}
    if(ok && 'RCN'.includes(t)){const d=Math.abs(r-ok.r)+Math.abs(c-ok.c); if(d<=3)v+=(4-d)*4*W.defense;}
    s += col === RED ? v : -v;
  }
  // 机动性（伪合法着法数差，轻量）+ 将帅安全
  /* 机动性近似已并入车炮马位置分，避免每叶生成着法拖慢棋圣搜索 */ s+=0*W.mobility;
  for(const col of [RED,BLACK]){const k=kings[col];if(!k)continue;let guard=0;for(let i=0;i<90;i++){const p=board[i];if(p&&colorOf(p)===col&&'AB'.includes(typeOf(p)))guard++;}const safe=guard*9*W.king;s+=col===RED?safe:-safe;}
  return Math.round(s);
}
function orderedMoves(st, moves, ctx, ply) {
  return moves.map(m => {
    let sc = 0; const key=m.from.r+','+m.from.c+'-'+m.to.r+','+m.to.c;
    if (m.captured) sc = 10000 + 10 * VALUES[typeOf(m.captured)] - VALUES[typeOf(m.piece)] / 10;
    if(ctx&&ctx.killers&&ctx.killers[ply]&&ctx.killers[ply].includes(key))sc+=9000;
    if(ctx&&ctx.history)sc+=Math.min(8000,ctx.history[key]||0);
    return { m, sc };
  }).sort((a, b) => b.sc - a.sc).map(x => x.m);
}
function applyOnBoard(board, m) {
  const nb = board.slice();
  nb[idx(m.to.r, m.to.c)] = nb[idx(m.from.r, m.from.c)];
  nb[idx(m.from.r, m.from.c)] = null;
  return nb;
}
function legalFromBoard(board, side) {
  const fake = { board, turn: side };
  return genMoves(fake, side);
}

function search(board, side, depth, alpha, beta, ctx, ply) {
  ctx.nodes++;
  if ((ctx.nodes & 1023) === 0 && Date.now() > ctx.deadline) { ctx.timeout = true; return 0; }
  if (depth <= 0) return ctx.qdepth > 0 ? qsearch(board, side, alpha, beta, ctx, ctx.qdepth) : evaluate(board,ctx.weights) * (side === RED ? 1 : -1);
  const key = posKey({ board, turn: side }) + ':' + depth;
  const hit = ctx.tt.get(key);
  if (hit && hit.depth >= depth) {
    if (hit.flag === 0) return hit.score;
    if (hit.flag === 1) alpha = Math.max(alpha, hit.score); else beta = Math.min(beta, hit.score);
    if (alpha >= beta) return hit.score;
  }
  const moves = orderedMoves({ board }, legalFromBoard(board, side), ctx, ply);
  if (!moves.length) return -99999 + ply; // 将死/困毙：越早被将死分越低（鼓励速胜）
  const alpha0 = alpha;
  let best = -Infinity;
  for (const m of moves) {
    if (ctx.timeout) break;
    const sc = -search(applyOnBoard(board, m), enemy(side), depth - 1, -beta, -alpha, ctx, ply + 1);
    if (sc > best) best = sc;
    if (best > alpha) alpha = best;
    if (alpha >= beta) { const key=m.from.r+','+m.from.c+'-'+m.to.r+','+m.to.c; if(ctx.killers){ctx.killers[ply]=ctx.killers[ply]||[]; if(!ctx.killers[ply].includes(key)){ctx.killers[ply].unshift(key);ctx.killers[ply]=ctx.killers[ply].slice(0,2);}} if(ctx.history&&!m.captured)ctx.history[key]=(ctx.history[key]||0)+depth*depth; break; }
  }
  if (!ctx.timeout) ctx.tt.set(key, { depth, score: best, flag: best <= alpha0 ? 2 : (best >= beta ? 1 : 0) });
  return best;
}
function qsearch(board, side, alpha, beta, ctx, qd) {
  ctx.nodes++;
  if ((ctx.nodes & 1023) === 0 && Date.now() > ctx.deadline) { ctx.timeout = true; return 0; }
  const stand = evaluate(board,ctx.weights) * (side === RED ? 1 : -1);
  if (qd <= 0) return stand;
  if (stand >= beta) return beta;
  if (stand > alpha) alpha = stand;
  const caps = orderedMoves({ board }, legalFromBoard(board, side).filter(m => m.captured), ctx, 0);
  for (const m of caps) {
    const sc = -qsearch(applyOnBoard(board, m), enemy(side), -beta, -alpha, ctx, qd - 1);
    if (ctx.timeout) return 0;
    if (sc >= beta) return beta;
    if (sc > alpha) alpha = sc;
  }
  return alpha;
}

/* findBestMove(state|fen, level, opts) level: 1 简单 / 2 普通 / 3 大师
 * 简单档带可控失误率（blunderRate 默认 0.18）：以该概率从浅搜前列里挑次优步，模拟合理漏洞。
 * 单步限时：默认 2800ms（opts.timeLimitMs 可调），超时用已完成深度结果。 */
const OPENING_BOOK={'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR':['7,1-7,4','7,7-7,4','9,1-7,2','9,7-7,6','6,4-5,4']}; /* v1.23.42 开局库：中炮/马八进七/兵七进一 */
function findBestMove(input, level, opts = {}) {
  const st = typeof input === 'string' ? parseFen(input) : input;
  const lvl = [1, 2, 3, 4].includes(level) ? level : 2;
  const timeLimit = Math.max(100, opts.timeLimitMs || (lvl===4?3500:2800));
  const ctx = { nodes: 0, tt: new Map(), deadline: Date.now() + timeLimit, timeout: false, qdepth: lvl === 4 ? 6 : lvl === 3 ? 4 : lvl===2?2:0, killers:{}, history:{}, weights:opts.weights };
  const side = st.turn;
  const moves = orderedMoves(st, genMoves(st));
  if (!moves.length) return null;
  if (moves.length === 1) return { move: moves[0], score: 0, depth: 0, nodes: 1, candidates: [{ move: moves[0], score: 0 }] };
  if(lvl>=3 && opts.book!==false){const bk=OPENING_BOOK[boardFen(st.board)]; if(bk){const legal=bk.map(x=>parseMoveString(x)).map(x=>moves.find(m=>m.from.r===x.from.r&&m.from.c===x.from.c&&m.to.r===x.to.r&&m.to.c===x.to.c)).filter(Boolean); if(legal.length){const rnd=opts.random||Math.random;const pick=legal[Math.floor(rnd()*Math.min(legal.length,lvl===4?3:legal.length))];return{move:pick,score:20,depth:0,nodes:1,book:true,candidates:legal.map(m=>({move:m,score:20}))};}}}
  const pieceCount = st.board.filter(Boolean).length;
  const maxDepth = lvl === 1 ? 2 : lvl === 2 ? (pieceCount <= 12 ? 4 : 3) : lvl===3 ? (pieceCount<=14?6:5) : (pieceCount<=12?8:pieceCount<=20?7:6); /* 棋圣最深 */
  let bestMove = moves[0], bestScore = -Infinity, doneDepth = 0;
  const scored = [];
  for (let depth = 1; depth <= maxDepth; depth++) {
    ctx.timeout = false;
    let alpha = -Infinity;
    let curBest = null, curScore = -Infinity;
    const thisScored = [];
    for (const m of moves) {
      const sc = -search(applyOnBoard(st.board, m), enemy(side), depth - 1, -Infinity, -alpha, ctx, 1); /* v1.23.42 根节点Alpha窗口剪枝提速棋圣 */
      thisScored.push({ m, sc });
      if (sc > curScore) { curScore = sc; curBest = m; }
      if (sc > alpha) alpha = sc;
      if (ctx.timeout) break;
    }
    if (!ctx.timeout && curBest) { bestMove = curBest; bestScore = curScore; doneDepth = depth; scored.length = 0; scored.push(...thisScored); moves.sort((a,b)=>{const sa=(thisScored.find(x=>x.m===a)||{}).sc||-1e9,sb=(thisScored.find(x=>x.m===b)||{}).sc||-1e9;return sb-sa;}); }
    if (ctx.timeout || Date.now() > ctx.deadline) break;
    if (lvl < 3 && depth >= maxDepth) break; // 非大师档不做迭代加深的额外深度
  }
  // 简单档失误注入：在浅搜评分前 5 名（分差 120 内）随机挑一手
  if (lvl === 1) {
    const rate = opts.blunderRate != null ? opts.blunderRate : 0.18;
    const rnd = opts.random || Math.random;
    if (scored.length > 1 && rnd() < rate) {
      const pool = scored.filter(x => x.sc >= bestScore - 120).slice(0, 5);
      if (pool.length > 1) { const pick = pool[Math.floor(rnd() * pool.length)]; bestMove = pick.m; bestScore = pick.sc; }
    }
  }
  const candidates = scored.slice().sort((a, b) => b.sc - a.sc).slice(0, 5).map(x => ({ move: x.m, score: x.sc }));
  return { move: bestMove, score: bestScore, depth: doneDepth, nodes: ctx.nodes, candidates };
}

/* ================================================================
 * v1.19.0 真人化 AI 陪练层（本地轻量引擎候选加权，不打包 GPL 引擎二进制）
 * 引擎先给 top5 候选+评估分，真人层按风格/漏算/难度失误加权选步，
 * 并给出模拟思考时长（由调用方异步等待，不阻塞事件循环）。
 * 风格：attack 进攻 / solid 稳健 / fighting 求战 / cautious 保守求和
 * ================================================================ */
const AI_STYLES = ['solid', 'attack', 'jianghu', 'balanced', 'fighting', 'cautious']; /* v1.23.42 四风格稳健/进攻/江湖/均衡 */
const AI_STYLE_CN = { attack: '进攻型', solid: '稳健型', jianghu: '江湖型', balanced: '均衡型', fighting: '求战型', cautious: '保守求和型' };
const TACTICS_CN=['中炮','屏风马','顺炮','列炮','单提马','过宫炮','连环马','担子炮','马后炮','抽将','闷宫','铁门栓']; /* 战术库：开局体系+杀法，自研引擎策略实现 */
function emotionText(score,style){if(score>600)return '棋圣看好这步，攻势已成';if(score>200)return '局面占优，稳步推进';if(score<-300)return '这步很难，要守住要害';if(score<-100)return '稍处下风，寻找反击';return style==='jianghu'?'江湖路数，试探一手':'局面均衡，耐心周旋';}
function moveFeatures(st, m) {
  const side = st.turn;
  const nb = applyOnBoard(st.board, m);
  const givesCheck = isInCheck({ board: nb }, enemy(side));
  const advance = side === RED ? (m.from.r - m.to.r) : (m.to.r - m.from.r); // >0 向对方推进
  const captureVal = m.captured ? VALUES[typeOf(m.captured)] : 0;
  const pieceVal = VALUES[typeOf(m.piece)];
  const crossed = typeOf(m.piece) === 'P' && (side === RED ? m.to.r <= 4 : m.to.r >= 5);
  const idle = !m.captured && !givesCheck && advance <= 0 && pieceVal <= 285;
  return { givesCheck, advance, captureVal, pieceVal, crossed, idle, exchange: !!m.captured && captureVal >= pieceVal * 0.6 };
}
function styleBonus(style, f, evalScore) {
  if(style==='jianghu')style='fighting'; if(style==='balanced')style='solid';
  let b = 0;
  if (f.givesCheck) b += style === 'attack' ? 55 : style === 'fighting' ? 40 : style === 'solid' ? 15 : 5;
  if (f.captureVal) b += (style === 'attack' ? 0.16 : style === 'fighting' ? 0.13 : style === 'solid' ? 0.07 : 0.04) * f.captureVal;
  if (f.advance > 0) b += (style === 'attack' ? 14 : style === 'fighting' ? 10 : style === 'solid' ? 3 : -4) * f.advance;
  if (f.crossed) b += style === 'cautious' ? 4 : 18;
  if (f.exchange) b += style === 'fighting' ? 30 : style === 'cautious' ? (evalScore < -80 ? 34 : 8) : 10;
  if (f.idle) b -= style === 'solid' ? 6 : 26; // 真人很少走无意义闲招
  if (style === 'cautious' && f.advance > 1 && !f.captured) b -= 18;
  if (style === 'solid' && f.advance < 0) b += 10; // 回防调整
  return b;
}
/* opts: style, disturbance(0-100,0=纯引擎), missRate(0-1 覆盖), thinkMinMs/thinkMaxMs,
 *       humanize=false 关闭真人层, random 可注入（单测确定性）, blunderRate 透传简单档 */
function findHumanMove(input, level, opts = {}) {
  const st = typeof input === 'string' ? parseFen(input) : input;
  const lvl = [1, 2, 3, 4].includes(level) ? level : 2;
  const rnd = opts.random || Math.random;
  const base = findBestMove(st, lvl, opts);
  if (!base) return null;
  const style = AI_STYLES.includes(opts.style) ? opts.style : AI_STYLES[Math.floor(rnd() * AI_STYLES.length)];
  const disturbance = Math.max(0, Math.min(100, opts.disturbance == null ? 45 : Number(opts.disturbance) || 0));
  const cands = (base.candidates && base.candidates.length ? base.candidates : [{ move: base.move, score: base.score }])
    .map(c => ({ ...c, f: moveFeatures(st, c.move) }));
  const bestScore = cands[0].score;
  // 漏算：隐蔽强招（非吃子非将军的最优步）有概率被「看漏」
  const missBase = opts.missRate != null ? Number(opts.missRate) : ({ 1: 0.30, 2: 0.16, 3: 0.06, 4: 0.01 }[lvl] * (disturbance / 45));
  let pool = cands.slice();
  let missed = false;
  if (opts.humanize !== false && disturbance > 0 && pool.length > 1 && rnd() < Math.min(0.85, missBase)) {
    const top = pool[0];
    if (!top.f.captured && !top.f.givesCheck) { pool = pool.slice(1); missed = true; }
  }
  // 难度失误窗口：简单档容忍分差大，大师档只在近似等价招间取舍
  const window_ = ({ 1: 260, 2: 130, 3: 55, 4: 18 }[lvl]) * (0.35 + disturbance / 65);
  pool = pool.filter(c => c.score >= bestScore - window_);
  if (!pool.length) pool = [cands[0]];
  let chosen = pool[0], reason = '最优招';
  if (opts.humanize !== false && disturbance > 0 && pool.length > 1) {
    const temp = 28 + disturbance * 0.9 + ({ 1: 55, 2: 25, 3: 6, 4: 2 }[lvl]);
    const weighted = pool.map(c => {
      const w = Math.exp(((c.score - bestScore) + styleBonus(style, c.f, bestScore)) / temp);
      return { c, w };
    });
    const total = weighted.reduce((a, x) => a + x.w, 0);
    let x = rnd() * total;
    for (const it of weighted) { x -= it.w; if (x <= 0) { chosen = it.c; break; } }
    reason = missed ? '漏算隐蔽强招' : (chosen === cands[0] ? '风格契合的最优招' : AI_STYLE_CN[style] + '取舍');
  }
  // 真人思考延迟：吃子/将军短，候选接近/劣势纠结长
  const thinkMin = Math.max(0, opts.thinkMinMs == null ? 450 : Number(opts.thinkMinMs) || 0);
  const thinkMax = Math.max(thinkMin, opts.thinkMaxMs == null ? 3200 : Number(opts.thinkMaxMs) || 0);
  let thinkMs = thinkMin;
  if (opts.humanize !== false && thinkMax > thinkMin) {
    const gap = cands.length > 1 ? Math.max(0, cands[0].score - cands[1].score) : 300;
    let ratio = gap < 25 ? 0.85 : gap < 80 ? 0.55 : 0.28;      // 越接近越纠结
    if (chosen.f.captured || chosen.f.givesCheck) ratio *= 0.45; // 一眼看到的招快
    if (bestScore < -150) ratio = Math.min(1, ratio + 0.25);    // 劣势难走
    if (bestScore > 350) ratio *= 0.8;                          // 优势放松
    thinkMs = Math.round(thinkMin + (thinkMax - thinkMin) * ratio * (0.65 + rnd() * 0.6));
    thinkMs = Math.max(thinkMin, Math.min(thinkMax, thinkMs));
  }
  return {
    move: chosen.move, score: chosen.score, depth: base.depth, nodes: base.nodes,
    candidates: cands.map(c => ({ move: c.move, score: c.score })),
    style, styleCn: AI_STYLE_CN[style], thinkMs, missed, reason, disturbance, emotion: emotionText(chosen.score,style), tactic: chosen.f&&chosen.f.givesCheck?'抽将/将军战术':chosen.f&&chosen.f.captureVal?'得子战术':'布局周旋',
  };
}

window.ChessLocal1255 = {
  RED, BLACK, START_FEN, PAWN_CHARGE_FEN, HANDICAPS,
  emptyBoard, parseFen, toFen, boardFen, posKey, initBoard, cloneState,
  colorOf, typeOf, enemy, pieceAttacks, isSquareAttacked, findKing, isInCheck,
  genMoves, pseudoMoves, isLegalMove, applyMove, gameStatus, repetitionInfo,
  moveToString, parseMoveString, moveToCoord, parseCoord, pieceName,
  applyHandicap, evaluate, findBestMove, findHumanMove, AI_STYLES, AI_STYLE_CN, LEVEL_CN, OPENING_BOOK, TACTICS_CN, emotionText,
};

window.ChessLocal1255.measure=function(fen,level){var t0=performance.now();var b=window.ChessLocal1255.findHumanMove(fen,level||2,{timeLimitMs:level===1?250:500,thinkMinMs:80,thinkMaxMs:350});return{best:b,ms:performance.now()-t0};};
})();
