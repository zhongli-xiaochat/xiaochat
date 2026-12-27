/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 模块 8 · 中国象棋前端（features45）
* 入口：window.openChess45()（发现页宫格接入）。全屏覆盖层自包含，不依赖 index.html 静态页。
* 对局走 /api/chess REST（人机/残局）与 chess:* socket 事件（联机），着法合法性一律服务端权威。
* 摆棋/回放为本地模式：局面串本地维护，每步用 /api/chess/legal-moves 向服务端校验。
* 「发到聊天」：现有消息系统没有象棋卡片消息类型，降级为复制棋谱文本到剪贴板后粘贴发送（见 shareGame45）。 */
(function () {
if (window.__chess45Loaded) return;
window.__chess45Loaded = true;
const escH = s => String(s == null? '': s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const RED_CN = { K: '帅', A: '仕', B: '相', N: '马', R: '车', C: '炮', P: '兵'};
const BLK_CN = { K: '将', A: '士', B: '象', N: '马', R: '车', C: '炮', P: '卒'};
const pName = p => p? (p === p.toUpperCase()? RED_CN[p]: BLK_CN[p.toUpperCase()]): '';
const pColor = p => p? (p === p.toUpperCase()? 'r': 'b'): null;

const settings = Object.assign({ sound: true, dots: true, undo: true, notation: 'cn' }, (() => { try { const v = JSON.parse(localStorage.getItem('chess45_settings') || '{}'); return v && typeof v === 'object' ? v : {}; } catch { try { localStorage.removeItem('chess45_settings'); } catch {} return {}; } })());
const saveSettings = () => localStorage.setItem('chess45_settings', JSON.stringify(settings));

/* ---------- 音效：WebAudio 合成短落子声 ---------- */
let AC = null;
function clickSound(capture) {
if (!settings.sound) return;
try {
AC = AC || new (window.AudioContext || window.webkitAudioContext)();
const t = AC.currentTime;
const o = AC.createOscillator(), g = AC.createGain();
o.type = 'sine'; o.frequency.setValueAtTime(capture? 320: 210, t);
o.frequency.exponentialRampToValueAtTime(90, t + 0.07);
g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
o.connect(g).connect(AC.destination); o.start(t); o.stop(t + 0.1);
} catch {}
}

/* ---------- 本地局面工具（仅摆棋/回放/渲染用，规则校验在服务端） ---------- */
function parseFen(fen) {
const parts = String(fen).trim().split(/\s+/);
const board = new Array(90).fill(null);
parts[0].split('/').forEach((row, r) => {
let c = 0;
for (const ch of row) { if (/\d/.test(ch)) c += +ch; else { board[r * 9 + c] = ch; c++;}}
});
return { board, turn: parts[1] === 'b'? 'b': 'r'};
}
function boardToFen(board, turn) {
const rows = [];
for (let r = 0; r < 10; r++) {
let s = '', e = 0;
for (let c = 0; c < 9; c++) { const p = board[r * 9 + c]; if (!p) { e++; continue;} if (e) { s += e; e = 0;} s += p;}
if (e) s += e;
rows.push(s);
}
return rows.join('/') + ' ' + (turn === 'b'? 'b': 'w') + ' - - 0 1';
}
function applyLocal(board, m) {
const nb = board.slice();
nb[m.to.r * 9 + m.to.c] = nb[m.from.r * 9 + m.from.c];
nb[m.from.r * 9 + m.from.c] = null;
return nb;
}
const START_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1';

/* ---------- 全局对局状态 ---------- */
const G = {
view: 'home', mode: null, gameId: null, roomCode: null, role: null,
board: null, turn: 'r', legal: [], selected: null, lastMove: null,
myColor: 'r', flip: false, over: false, result: null, reason: null, inCheck: false,
moves: [], clocks: null, startedAt: 0, puzzle: null, busy: false,
replay: null, setup: null, home: null, timer: null,
};
const myTurn = () =>!G.over && G.board && G.turn === G.myColor && (G.mode === 'ai' || G.mode === 'puzzle' || G.mode === 'online' || (G.mode === 'coop' && G.coopYourTurn));

/* ---------- 样式 ---------- */
const CSS = `
#chessPage45{position:fixed;inset:0;z-index:1500;background:linear-gradient(165deg,#f7f2e4,#ece5d3 55%,#e3ddcb);overflow-y:auto;-webkit-overflow-scrolling:touch;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1c2733}
.cx-wrap{max-width:560px;margin:0 auto;padding:14px 14px calc(48px + env(safe-area-inset-bottom,0px));box-sizing:border-box}
.cx-head{display:flex;align-items:center;gap:10px;padding:6px 0 12px}
.cx-back{width:36px;height:36px;border-radius:50%;border:1px solid rgba(255,255,255,.7);background:rgba(255,255,255,.65);backdrop-filter:blur(12px);box-shadow:0 4px 14px rgba(31,52,84,.10);cursor:pointer;display:flex;align-items:center;justify-content:center;color:#33465c;flex:none}
.cx-title{font-size:21px;font-weight:800;letter-spacing:2px;font-family:"STKaiti","KaiTi",serif;color:#3d2c1e}
.cx-sub{font-size:12px;color:#7b8a99;margin-top:1px}
.cx-card{background:rgba(255,255,255,.72);backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,.8);border-radius:16px;box-shadow:0 6px 20px rgba(31,52,84,.07);padding:14px;margin-bottom:12px}
.cx-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.cx-mode{border-radius:14px;padding:14px 12px;background:rgba(255,255,255,.75);border:1px solid rgba(255,255,255,.85);box-shadow:0 4px 14px rgba(31,52,84,.06);cursor:pointer}
.cx-mode:active{transform:scale(.98)}
.cx-mode h4{margin:0 0 4px;font-size:15px}
.cx-mode p{margin:0;font-size:12px;color:#7b8a99;line-height:1.5}
.cx-mode.off{opacity:.45;cursor:default;position:relative}
.cx-soon{display:inline-block;font-size:10px;color:#8a97a5;border:1px solid #ccd5dd;border-radius:8px;padding:1px 6px;margin-left:6px;vertical-align:2px}
.cx-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;background:#3A5A40;color:#fff;border:none;border-radius:11px;padding:9px 16px;font-size:14px;cursor:pointer}
.cx-btn.ghost{background:rgba(255,255,255,.72);color:#3A5A40;border:1px solid rgba(92,61,46,.28)}
.cx-btn.warn{background:#f3ddd3;color:#9c3418;border:1px solid rgba(184,38,1,.25)}
.cx-btn:disabled{opacity:.45;cursor:default}
.cx-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.cx-optrow{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px}.cx-optlab{width:76px;flex:none;font-size:13px;color:#5a6c7d}.cx-opt{border:1px solid #d3dde6;background:rgba(255,255,255,.9);color:#1c2733;border-radius:999px;padding:7px 13px;font-size:13.5px;cursor:pointer}.cx-opt.on{background:#3A5A40;color:#fff;border-color:#3A5A40;font-weight:700}
.cx-sel,.cx-inp{border:1px solid #d3dde6;border-radius:10px;padding:8px 10px;font-size:14px;background:rgba(255,255,255,.9);color:#1c2733}
.cx-inp{flex:1;min-width:110px}
.cx-boardbox{position:relative;width:100%;max-width:520px;margin:0 auto;user-select:none;-webkit-user-select:none;touch-action:none}
.cx-board{position:relative;width:100%;padding-top:111.11%}
.cx-board svg{position:absolute;inset:0;width:100%;height:100%}
.cx-palace-glow{position:absolute;border-radius:10px;box-shadow:inset 0 0 0 2px rgba(214,120,60,.55),inset 0 0 26px rgba(230,140,70,.35);animation:cxPulse 1.1s ease-in-out infinite;pointer-events:none}
@keyframes cxPulse{0%,100%{opacity:.45}50%{opacity:1}}
.cx-piece{position:absolute;width:11.11%;height:10%;display:flex;align-items:center;justify-content:center;transform:translate(-50%,-50%);transition:left.18s cubic-bezier(.22,1.2,.36,1),top.18s cubic-bezier(.22,1.2,.36,1),opacity.25s;z-index:3;cursor:pointer}
.cx-piece .in{width:86%;height:86%;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:clamp(15px,4.6vw,24px);font-family:"STKaiti","KaiTi",serif;position:relative}
.cx-piece .in:after{content:'';position:absolute;inset:7%;border-radius:50%;border:1px solid currentColor;opacity:.38;pointer-events:none}
.cx-piece.red .in{background:radial-gradient(circle at 32% 28%,#fffdf6,#FFF7E8 55%,#f0dfc2);color:#B82601;border:2px solid #D4AF37;box-shadow:0 3px 8px rgba(120,80,30,.32),inset 0 1px 2px rgba(255,255,255,.95),inset 0 -3px 5px rgba(180,140,70,.28)}
.cx-piece.blk .in{background:radial-gradient(circle at 32% 28%,#46554f,#2D3B3A 58%,#1f2a29);color:#F4F4F0;border:2px solid #8A9292;box-shadow:0 3px 8px rgba(20,35,32,.38),inset 0 1px 2px rgba(255,255,255,.35),inset 0 -3px 5px rgba(0,0,0,.35)}
.cx-piece.sel{z-index:5}
.cx-piece.sel .in{transform:scale(1.07);box-shadow:0 0 0 3px rgba(212,175,55,.85),0 0 20px rgba(212,175,55,.65),0 6px 14px rgba(90,60,20,.35);animation:cxBreathe 1.2s ease-in-out infinite}
@keyframes cxBreathe{0%,100%{filter:brightness(1)}50%{filter:brightness(1.09)}}
.cx-piece.last .in{box-shadow:0 0 0 2px rgba(230,160,60,.65),0 3px 8px rgba(30,45,65,.25)}
.cx-piece.drag{z-index:9;transition:none;pointer-events:none}
.cx-piece.fadeout{opacity:0;transform:translate(-50%,-50%) scale(.6)}
.cx-dot{position:absolute;width:11.11%;height:10%;transform:translate(-50%,-50%);z-index:2;display:flex;align-items:center;justify-content:center;pointer-events:none}
.cx-dot i{width:30%;height:30%;border-radius:50%;background:rgba(58,90,64,.42);box-shadow:0 0 0 3px rgba(58,90,64,.16);display:block}
.cx-dot.cap i{width:92%;height:92%;background:transparent;border:3px solid rgba(184,38,1,.55);border-radius:50%;box-shadow:0 0 12px rgba(184,38,1,.30)}
.cx-bar{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:8px 2px}
.cx-player{display:flex;align-items:center;gap:8px;font-size:14px}
.cx-clock{font-variant-numeric:tabular-nums;background:rgba(255,255,255,.8);border:1px solid #d8e0e8;border-radius:9px;padding:4px 10px;font-size:14px;min-width:64px;text-align:center}
.cx-clock.low{background:#f7e3da;border-color:#dfa58c;color:#9c3d22}
.cx-moves{max-height:220px;overflow-y:auto;font-size:13px;line-height:1.9;color:#3c4f63}
.cx-moves b{color:#12283f}
.cx-tag{display:inline-block;font-size:11px;background:rgba(0,113,227,.10);color:#005bb5;border-radius:8px;padding:2px 8px;margin-right:6px}
.cx-list-item{display:flex;justify-content:space-between;align-items:center;padding:10px 2px;border-bottom:1px solid rgba(160,175,190,.25);font-size:14px}
.cx-list-item:last-child{border-bottom:none}
.cx-result{position:absolute;inset:0;background:rgba(240,244,248,.55);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;z-index:20;border-radius:12px}
.cx-result.box{background:rgba(255,255,255,.9);border-radius:16px;padding:20px 22px;box-shadow:0 12px 32px rgba(31,52,84,.18);text-align:center;max-width:86%}
.cx-pal{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}
.cx-pal button{width:40px;height:40px;border-radius:50%;border:2px solid #b3563f;background:radial-gradient(circle at 32% 28%,#fdf3ec,#eecdb6);color:#a03d2d;font-weight:700;font-family:"STKaiti","KaiTi",serif;font-size:16px;cursor:pointer}
.cx-pal button.b{border-color:#54687c;background:radial-gradient(circle at 32% 28%,#f2f4f6,#c3ccd4);color:#2e3d4d}
.cx-pal button.on{outline:3px solid rgba(0,113,227,.5)}
.cx-switch{position:relative;width:46px;height:27px;flex:none;cursor:pointer}
.cx-switch input{display:none}
.cx-switch i{position:absolute;inset:0;background:#cfd8e0;border-radius:20px;transition:.2s;display:block}
.cx-switch i:after{content:'';position:absolute;left:3px;top:3px;width:21px;height:21px;border-radius:50%;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.25);transition:.2s}
.cx-switch input:checked + i{background:#34c759}
.cx-switch input:checked + i:after{left:22px}
.cx-setrow{display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-bottom:1px solid rgba(160,175,190,.22);font-size:14px}
.cx-setrow:last-child{border-bottom:none}
/* (27) 微信式列表主页 */
.cx-strip{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;background:rgba(255,255,255,.65);border:1px solid rgba(255,255,255,.8);border-radius:12px;padding:8px 12px;font-size:12.5px;color:#5a6c7d;margin-bottom:14px}
.cx-group{margin-bottom:14px}
.cx-group-t{font-size:12.5px;color:#8496a7;margin:0 2px 6px;letter-spacing:.5px}
.cx-list{background:rgba(255,255,255,.78);border:1px solid rgba(255,255,255,.85);border-radius:14px;box-shadow:0 3px 10px rgba(31,52,84,.05);overflow:hidden}
.cx-cell{display:flex;align-items:center;gap:10px;padding:0 14px;min-height:52px;cursor:pointer;border-bottom:1px solid rgba(160,175,190,.18)}
.cx-cell:last-child{border-bottom:none}
.cx-cell:active{background:rgba(0,113,227,.06)}
.cx-cell-tx{flex:1;display:flex;flex-direction:column;gap:1px;padding:8px 0}
.cx-cell-name{font-size:15px;color:#1c2733}
.cx-cell-desc{font-size:12px;color:#8496a7}
.cx-arrow{color:#b7c3cf;font-size:20px;line-height:1}
.cx-mini{width:26px;height:26px;border-radius:8px;border:1px solid #d3dde6;background:#fff;cursor:pointer;font-size:15px;line-height:1}

/* v1.19.0 游戏大厅：状态条/模式卡片/仪表盘/规则页/对战信息栏 */
.cx-statusbar{display:flex;justify-content:space-between;align-items:center;gap:10px;background:linear-gradient(135deg,rgba(45,59,58,.92),rgba(58,90,64,.88));color:#f5f0e1;border-radius:16px;padding:13px 15px;margin-bottom:12px;box-shadow:0 8px 22px rgba(45,59,58,.28)}
.cx-statusbar .big{font-size:16px;font-weight:700;letter-spacing:1px}
.cx-statusbar .small{font-size:12px;opacity:.82;margin-top:2px}
.cx-statusbar .elo{text-align:right;font-size:12px;line-height:1.65;white-space:nowrap}
.cx-statusbar .elo b{font-size:15px;color:#e8cf8f}
.cx-modes{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px;align-items:stretch}
.cx-modecard{display:flex;flex-direction:column;align-items:center;height:100%;box-sizing:border-box;background:rgba(255,252,244,.82);border:1px solid rgba(92,61,46,.16);border-radius:18px;padding:14px 10px 12px;text-align:center;box-shadow:0 6px 18px rgba(92,61,46,.10);cursor:pointer;transition:transform .15s}
.cx-modecard:active{transform:scale(.97)}
.cx-modecard .ic{width:46px;height:46px;margin:0 auto 8px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 32% 28%,#fffdf6,#f3e5c8);border:1.5px solid #D4AF37;color:#8a6a1f}
.cx-modecard h4{margin:0 0 3px;font-size:15.5px;color:#3d2c1e}
.cx-modecard p{margin:0 0 10px;font-size:11.5px;color:#8a7a63;line-height:1.45;min-height:33px}
.cx-modecard .go{display:inline-block;margin-top:auto;background:#3A5A40;color:#fff;border-radius:999px;padding:6px 14px;font-size:13px;white-space:nowrap}
.cx-modecard.hot .go{background:#B82601}
.cx-dash{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px}
.cx-dashcard{background:rgba(255,252,244,.78);border:1px solid rgba(92,61,46,.14);border-radius:16px;padding:13px;box-shadow:0 5px 16px rgba(92,61,46,.08)}
.cx-dashcard h5{margin:0 0 9px;font-size:13px;color:#6b5636;letter-spacing:1px}
.cx-recent{font-size:13px;line-height:2;color:#4c4033}
.cx-recent b.win{color:#3A5A40}.cx-recent b.lose{color:#B82601}
.cx-ring{width:74px;height:74px;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:2px auto 6px}
.cx-ring i{width:56px;height:56px;border-radius:50%;background:#fffaf0;display:flex;flex-direction:column;align-items:center;justify-content:center;font-style:normal}
.cx-ring b{font-size:16px;color:#3d2c1e}.cx-ring span{font-size:10px;color:#8a7a63}
.cx-nums{display:grid;grid-template-columns:repeat(4,1fr);text-align:center;font-size:11px;color:#8a7a63}
.cx-nums b{display:block;font-size:15px;color:#3d2c1e}
.cx-chips{display:flex;gap:9px;flex-wrap:wrap;margin-bottom:12px}
.cx-chip{flex:1;min-width:100px;border:1.5px solid rgba(92,61,46,.25);background:rgba(255,252,244,.7);color:#5c4a33;border-radius:14px;padding:11px 8px;text-align:center;cursor:pointer;font-size:14.5px;font-weight:600}
.cx-chip small{display:block;font-weight:400;font-size:11px;color:#97866c;margin-top:2px}
.cx-chip:active{transform:scale(.97)}
.cx-vsbar{display:flex;align-items:center;justify-content:space-between;gap:6px;background:rgba(45,59,58,.90);color:#f5f0e1;border-radius:14px;padding:8px 10px;margin:4px 0 10px;box-shadow:0 6px 18px rgba(45,59,58,.25);box-sizing:border-box;max-width:100%}
.cx-vsbar .side{display:flex;align-items:center;gap:5px;font-size:12.5px;min-width:0;flex:1 1 0;white-space:nowrap}.cx-vsbar .side:last-child{justify-content:flex-end}
.cx-vsbar .side b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cx-vsbar .turn{font-size:11.5px;color:#e8cf8f;white-space:nowrap;text-align:center;flex:none}
.cx-turndot{width:9px;height:9px;border-radius:50%;background:#5c6b68;flex:none}
.cx-turndot.on{background:#e8cf8f;box-shadow:0 0 0 0 rgba(232,207,143,.7);animation:cxTurnPulse 1.1s ease-out infinite}
@keyframes cxTurnPulse{0%{box-shadow:0 0 0 0 rgba(232,207,143,.65)}100%{box-shadow:0 0 0 9px rgba(232,207,143,0)}}
.cx-vsbar .cx-clock{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.25);color:#f5f0e1;min-width:52px;padding:3px 6px;font-size:12.5px;white-space:nowrap;box-sizing:border-box}
.cx-vsbar .cx-clock.low{background:rgba(184,38,1,.35);color:#ffd9cc}
.cx-thinking{display:none;align-items:center;gap:8px;font-size:13px;color:#6b5636;margin:0 2px 8px}
.cx-thinking.on{display:flex}
.cx-thinking i{width:8px;height:8px;border-radius:50%;background:#B82601;animation:cxThink 1s ease-in-out infinite}
.cx-thinking i:nth-child(2){animation-delay:.18s}.cx-thinking i:nth-child(3){animation-delay:.36s}
@keyframes cxThink{0%,100%{opacity:.25;transform:translateY(0)}50%{opacity:1;transform:translateY(-3px)}}
.cx-act-main{display:flex;gap:9px}
.cx-act-main .cx-btn{flex:1;padding:12px 6px;font-size:15px;border-radius:13px}
.cx-act-sub{display:flex;gap:9px;margin-top:9px}
.cx-act-sub .cx-btn{flex:1;padding:8px 6px;font-size:13px;opacity:.92}
.cx-rules-mask{position:fixed;inset:0;z-index:1600;background:rgba(45,40,30,.45);display:flex;align-items:flex-end;justify-content:center}
.cx-rules{background:#fffaf0;border-radius:20px 20px 0 0;max-width:560px;width:100%;max-height:82vh;overflow-y:auto;padding:18px 18px 28px;color:#4c4033}
.cx-rules h3{margin:0 0 4px;font-family:"STKaiti","KaiTi",serif;letter-spacing:2px;color:#3d2c1e}
.cx-rules h4{margin:15px 0 5px;color:#3A5A40;font-size:14.5px}
.cx-rules p{margin:0;font-size:13.5px;line-height:1.85}
.cx-boardbox{border-radius:14px;box-shadow:0 12px 30px rgba(92,61,46,.28),inset 0 0 0 1px rgba(92,61,46,.25)}
@media (max-width:430px){.cx-vsbar{gap:4px;padding:7px 8px}.cx-vsbar .side{font-size:12px;gap:4px}.cx-vsbar .cx-clock{min-width:46px;font-size:12px;padding:2px 4px}.cx-vsbar .turn{font-size:11px}#cxOppDot,#cxMyDot{display:none}}
@media (max-width:380px){.cx-modecard p{display:none}.cx-modecard h4{font-size:14px}}
/* 对局页屏蔽全局推广/浮盈条：象棋打开时 body.chess-open45，底部条不得盖棋谱；关闭恢复 */
body.chess-open45 #pnlBar1245,body.chess-open45 #virtBadge1246,body.chess-open45 .virt-badge1246,body.chess-open45 #xcConn1242,body.chess-open45 .ticker1247,body.chess-open45 #foodCartFloat,body.chess-open45 .dm-svip-bar{display:none!important}
/* 盲棋未瞥：棋子真隐藏（只留可点占位，选中/上一步给光圈提示） */
.cx-piece.blind-hidden .in{background:transparent!important;border:2px solid transparent!important;box-shadow:none!important;color:transparent!important}
.cx-piece.blind-hidden .in:after{display:none}
.cx-piece.blind-hidden.sel .in{border-color:rgba(212,175,55,.9)!important;box-shadow:0 0 0 3px rgba(212,175,55,.45)!important;animation:none}
.cx-piece.blind-hidden.last .in{border-color:rgba(230,160,60,.65)!important}
/* (27) 扣置子背面 */
.cx-piece .in.back{background:radial-gradient(circle at 35% 30%,#8a97a5,#5d6f80 60%,#43536a);border:2px solid #3a4a5c;color:rgba(255,255,255,.55);font-size:clamp(11px,3.4vw,17px)}
.cx-piece.red .in.back{background:radial-gradient(circle at 35% 30%,#b98a76,#8d5a44 60%,#6e4230);border-color:#5f3a29}
`;
if (!document.getElementById('chess45Css')) {
const st = document.createElement('style');
st.id = 'chess45Css'; st.textContent = CSS;
document.head.appendChild(st);
}

/* ---------- 棋盘 SVG（细线低饱和 + 九宫斜线 + 炮兵位点 + 楚河汉界） ---------- */
function boardSvg() {
const X = c => (c + 0.5) * 10, Y = r => (r + 0.5) * 10;
const L = '#5C3D2E';
let s = '<defs><pattern id="cxPaper" width="7" height="7" patternUnits="userSpaceOnUse"><path d="M0 3.5H7M3.5 0V7" stroke="#d9cba6" stroke-width="0.22" opacity="0.5"/></pattern></defs>';
s += '<rect x="0" y="0" width="90" height="100" fill="#F5F0E1"/><rect x="0" y="0" width="90" height="100" fill="url(#cxPaper)"/>';
s += `<rect x="${X(0)}" y="${Y(4)}" width="80" height="10" fill="#EAE2CF"/>`; // 楚河汉界分隔带
s += `<rect x="${X(3)}" y="${Y(0)}" width="20" height="20" fill="rgba(216,167,113,.16)"/>`;
s += `<rect x="${X(3)}" y="${Y(7)}" width="20" height="20" fill="rgba(216,167,113,.16)"/>`;
s += `<rect x="${X(0)}" y="${Y(0)}" width="80" height="90" fill="none" stroke="${L}" stroke-width="0.85"/>`;
for (let r = 0; r < 10; r++) s += `<line x1="${X(0)}" y1="${Y(r)}" x2="${X(8)}" y2="${Y(r)}" stroke="${L}" stroke-width="0.34"/>`;
for (let c = 0; c < 9; c++) {
if (c === 0 || c === 8) s += `<line x1="${X(c)}" y1="${Y(0)}" x2="${X(c)}" y2="${Y(9)}" stroke="${L}" stroke-width="0.34"/>`;
else {
s += `<line x1="${X(c)}" y1="${Y(0)}" x2="${X(c)}" y2="${Y(4)}" stroke="${L}" stroke-width="0.34"/>`;
s += `<line x1="${X(c)}" y1="${Y(5)}" x2="${X(c)}" y2="${Y(9)}" stroke="${L}" stroke-width="0.34"/>`;
}
}
s += `<line x1="${X(3)}" y1="${Y(0)}" x2="${X(5)}" y2="${Y(2)}" stroke="#D8A771" stroke-width="0.4" stroke-dasharray="1.4 1"/><line x1="${X(5)}" y1="${Y(0)}" x2="${X(3)}" y2="${Y(2)}" stroke="#D8A771" stroke-width="0.4" stroke-dasharray="1.4 1"/>`;
s += `<line x1="${X(3)}" y1="${Y(7)}" x2="${X(5)}" y2="${Y(9)}" stroke="#D8A771" stroke-width="0.4" stroke-dasharray="1.4 1"/><line x1="${X(5)}" y1="${Y(7)}" x2="${X(3)}" y2="${Y(9)}" stroke="#D8A771" stroke-width="0.4" stroke-dasharray="1.4 1"/>`;
const marks = [[2, 1], [2, 7], [3, 0], [3, 2], [3, 4], [3, 6], [3, 8], [6, 0], [6, 2], [6, 4], [6, 6], [6, 8], [7, 1], [7, 7]];
marks.forEach(([r, c]) => {
const x = X(c), y = Y(r), g = 1.1, l = 2.6;
const seg = (x1, y1, x2, y2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${L}" stroke-width="0.34"/>`;
if (c > 0) { s += seg(x - g - l, y - g, x - g, y - g) + seg(x - g, y - g - l, x - g, y - g) + seg(x - g - l, y + g, x - g, y + g) + seg(x - g, y + g, x - g, y + g + l);}
if (c < 8) { s += seg(x + g, y - g, x + g + l, y - g) + seg(x + g, y - g - l, x + g, y - g) + seg(x + g, y + g, x + g + l, y + g) + seg(x + g, y + g, x + g, y + g + l);}
});
s += `<text x="25" y="52.6" font-size="5.6" fill="#7a5c3e" text-anchor="middle" font-family="STKaiti,KaiTi,serif" letter-spacing="3">楚 河</text>`;
s += `<text x="65" y="52.6" font-size="5.6" fill="#7a5c3e" text-anchor="middle" font-family="STKaiti,KaiTi,serif" letter-spacing="3">漢 界</text>`;
s += '<rect x="41.2" y="46.6" width="7.6" height="6.8" rx="1" fill="none" stroke="#B82601" stroke-width="0.4" opacity="0.55"/><text x="45" y="51.4" font-size="4.4" fill="#B82601" text-anchor="middle" font-family="STKaiti,KaiTi,serif" opacity="0.75">弈</text>';
return `<svg viewBox="0 0 90 100" preserveAspectRatio="none">${s}</svg>`;
}
const dispR = r => (G.flip? 9 - r: r);
const dispC = c => (G.flip? 8 - c: c);
const posStyle = (r, c) => `left:${(dispC(c) + 0.5) * 100 / 9}%;top:${(dispR(r) + 0.5) * 10}%;`;

/* ---------- 页面骨架 ---------- */
let page = null;
function ensurePage() {
if (page) return page;
page = document.createElement('div');
page.id = 'chessPage45';
page.className = 'hidden';
page.innerHTML = `<div class="cx-wrap">
<div class="cx-head">
<button class="cx-back" id="cxBack45" aria-label="返回"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M15 5l-7 7 7 7"/></svg></button>
<div style="flex:1"><div class="cx-title">中国象棋</div><div class="cx-sub" id="cxSub45">对弈 · 残局 · 联机</div></div>
<button class="cx-back" id="cxRulesBtn" aria-label="规则" style="font-size:15px;font-weight:700">?</button>
</div>
<div id="cxBody45"></div>
</div>`;
document.body.appendChild(page);
page.querySelector('#cxRulesBtn').addEventListener('click', showRules45);
page.querySelector('#cxBack45').addEventListener('click', () => {
if (G.view!== 'home') { showHome();} else { closeChess45();}
});
return page;
}
window.closeChess45 = function () { stopClock(); stopCoopPoll(); replayStopTimer(); G._nav = (G._nav || 0) + 1; try { document.body.classList.remove('chess-open45'); } catch {} if (page) page.classList.add('hidden'); if (window.__obDeferred1293) { window.__obDeferred1293 = false; setTimeout(() => { try { if (window.__showOnboarding1293) window.__showOnboarding1293(); } catch {} }, 300); } };
window.openChess45 = function () {
/* (27) 打开前清扫残留浮层：上一轮版本的 bug 之一是其它模块的菜单/弹层盖在象棋页上吃掉点击 */
try { document.querySelectorAll('.msg-menu48').forEach(el => el.remove()); } catch {}
try { if (typeof window.closeModal === 'function') { const mb = document.getElementById('modalBox'); if (mb && !mb.classList.contains('hidden')) { if (document.getElementById('obSave')) window.__obDeferred1293 = true; window.closeModal(); } } } catch {}
try { if (typeof window.closeSheet51 === 'function') window.closeSheet51(); } catch {}
ensurePage();
page.style.display = ''; // 清掉层栈兜底可能留下的 inline display:none，否则重开仍是消息页
page.classList.remove('hidden');
try { document.body.classList.add('chess-open45'); } catch {}
showHome();
};
const body = () => page.querySelector('#cxBody45');
const sub = t => { page.querySelector('#cxSub45').textContent = t;};


/* ---------- 规则页（主界面只留一句话，细则收这里） ---------- */
function showRules45() {
const old = document.getElementById('cxRulesMask'); if (old) old.remove();
const mask = document.createElement('div');
mask.className = 'cx-rules-mask'; mask.id = 'cxRulesMask';
mask.innerHTML = `<div class="cx-rules">
<h3>象棋规则</h3><p style="color:#97866c;font-size:12px">娱乐模拟对弈 · 胜负由服务端引擎判定</p>
<h4>胜负</h4><p>将死或困毙对方获胜；认输、超时判负；重复局面判和，长将一方判负；将帅不能照面。</p>
<h4>走子</h4><p>车直行、马走日（蹩腿受限）、炮隔子吃、象走田不过河、士走斜线不出九宫、将帅九宫内直行、兵卒过河前只能向前、过河后可横走。</p>
<h4>人机与真人化 AI</h4><p>三档难度对应 ELO 1300 / 1800 / 2300。AI 有进攻、稳健、求战、保守四种性格，整局保持一种；它会像真人一样取舍、偶尔漏看隐蔽杀招，思考时间随局面变化。开局前可自选性格。</p>
<h4>悔棋与求和</h4><p>人机/残局可悔棋（主页设置可关）；人机求和由 AI 按局势决定，联机需对方同意。</p>
<h4>暗棋 / 盲棋 / 揭棋</h4><p>暗棋扣子翻开定身份，翻子消耗一回合；盲棋棋子隐藏凭棋谱记忆，可瞥一眼；揭棋扣子按原位走法行棋，首次移动后翻开。</p>
<h4>残局与回放</h4><p>12 个经典残局通关评星；对局历史可逐手回放，棋谱可发到聊天。</p>
<button class="cx-btn" id="cxRulesClose" style="width:100%;padding:12px;margin-top:16px">知道了</button>
</div>`;
document.body.appendChild(mask);
mask.addEventListener('click', e => { if (e.target === mask) mask.remove(); });
mask.querySelector('#cxRulesClose').addEventListener('click', () => mask.remove());
}

/* ================= 主页 ================= */
async function showHome() {
const nav45 = G._nav = (G._nav || 0) + 1;
G.view = 'home'; G.mode = null; stopClock(); stopCoopPoll();
sub('对弈 · 残局 · 联机 · 趣味玩法');
body().innerHTML = `<div class="cx-card"><div style="font-size:14px;color:#7b8a99">加载中…</div></div>`;
let home = null;
try { home = await api('/api/chess/home'); } catch (e) { if (nav45 === G._nav) toast(uiErrText38(e)); }
G.home = home;
/* 竞态根治：home 接口慢时用户已点进揭棋/盲棋设置或对局，迟到的 showHome 不得把人拽回大厅 */
if (nav45 !== G._nav) return;
const aiR = home ? home.ratings.ai : { elo: 1200, rank: { name: '棋师' }, wins: 0, draws: 0, losses: 0 };
const onR = home ? home.ratings.online : { elo: 1200, rank: { name: '棋师' }, wins: 0, draws: 0, losses: 0 };
const tot = aiR.wins + aiR.draws + aiR.losses + onR.wins + onR.draws + onR.losses;
const wins = aiR.wins + onR.wins, draws = aiR.draws + onR.draws, losses = aiR.losses + onR.losses;
const winRate = tot ? Math.round(wins / tot * 100) : 0;
const modeCn = { ai: '人机', online: '联机', puzzle: '残局', coop: '协作' };
const recentHtml = home && home.recent && home.recent.length
  ? home.recent.slice(0, 3).map(g => `<div>${modeCn[g.mode] || g.mode}对局 · <b class="${g.result === 'draw' ? '' : 'win'}">${!g.result ? '进行中' : g.result === 'draw' ? '和棋' : '已结束'}</b> <span style="color:#97866c;font-size:12px">${new Date(g.created_at).toLocaleDateString('zh-CN')}</span></div>`).join('')
  : '<div style="color:#97866c">暂无对局，先来一盘人机热身</div>';
const icon = path => `<span class="ic"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${path}</svg></span>`;
body().innerHTML = `
<div class="cx-statusbar">
  <div><div class="big">国风雅弈</div><div class="small">${home ? `残局 ${home.puzzleDone}/${home.puzzleTotal} · ${home.puzzleStars} 星${home.openRooms ? ' · ' + home.openRooms + ' 个房间等人' : ''}` : '数据加载失败，点任意入口重试'}</div></div>
  <div class="elo">人机 <b>${aiR.elo}</b> ${escH(aiR.rank.name)}<br>联机 <b>${onR.elo}</b> ${escH(onR.rank.name)}</div>
</div>
<div class="cx-modes">
  <div class="cx-modecard hot" id="cxM_Ai">${icon('<rect x="5" y="8" width="14" height="10" rx="3"/><path d="M12 8V4M8.5 13h.01M15.5 13h.01M9.5 16.5h5"/>')}<h4>人机对战</h4><p>真人化 AI 陪练<br>四种性格 · 简单到棋圣</p><span class="go">开始对局</span></div>
  <div class="cx-modecard" id="cxM_Online">${icon('<circle cx="8.5" cy="8" r="3.2"/><circle cx="16" cy="16.5" r="3.2"/><path d="M3 20c.6-3 2.8-4.5 5.5-4.5M21 11c-.6-3-2.8-4.5-5.5-4.5"/>')}<h4>联机对战</h4><p>房间对弈 · 密码房<br>可观战</p><span class="go">快速匹配</span></div>
  <div class="cx-modecard" id="cxM_Puzzle">${icon('<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 5H4a3 3 0 0 0 3 4M17 5h3a3 3 0 0 1-3 4M12 14v3M8.5 20h7M12 17v3"/>')}<h4>残局闯关</h4><p>12 个经典残局<br>通关评星</p><span class="go">进入闯关</span></div>
</div>
<div class="cx-dash">
  <div class="cx-dashcard"><h5>最近对局</h5><div class="cx-recent">${recentHtml}</div><button class="cx-btn ghost" id="cxM_Hist" style="margin-top:8px;padding:6px 13px;font-size:13px">全部历史 · 回放</button></div>
  <div class="cx-dashcard"><h5>我的战绩</h5>
    <div class="cx-ring" style="background:conic-gradient(#3A5A40 ${winRate * 3.6}deg,#e7dcc0 0)"><i><b>${winRate}%</b><span>胜率</span></i></div>
    <div class="cx-nums"><span><b>${tot}</b>总对局</span><span><b>${wins}</b>胜</span><span><b>${losses}</b>负</span><span><b>${draws}</b>和</span></div>
    <button class="cx-btn ghost" id="cxM_Stats" style="margin-top:9px;padding:6px 13px;font-size:13px">战绩面板</button></div>
</div>
<div class="cx-chips">
  <button class="cx-chip" id="cxM_Dark">暗棋<small>翻子定身份</small></button>
  <button class="cx-chip" id="cxM_Blind">盲棋<small>凭记忆对弈</small></button>
  <button class="cx-chip" id="cxM_Jieqi">揭棋<small>移动时翻开</small></button>
</div>
<div class="cx-chips">
  <button class="cx-chip" id="cxM_Setup">摆棋推演<small>自由摆子 · 对 AI</small></button>
  <button class="cx-chip" id="cxM_Ancient">古谱研习<small>橘中秘 · 梅花谱</small></button>
  <button class="cx-chip" id="cxM_Coop">双人协作<small>同执红方战 AI</small></button>
  <button class="cx-chip" id="cxM_AiVsAi">AI 对 AI<small>双棋盘对打观战 · 云端战绩</small></button>
</div>
<div class="cx-group"><div class="cx-group-t">设置</div><div class="cx-list" style="padding:2px 14px">
<div class="cx-setrow"><span>落子音效</span><label class="cx-switch"><input type="checkbox" id="cxSetSound" ${settings.sound ? 'checked' : ''}><i></i></label></div>
<div class="cx-setrow"><span>合法落点提示</span><label class="cx-switch"><input type="checkbox" id="cxSetDots" ${settings.dots ? 'checked' : ''}><i></i></label></div>
<div class="cx-setrow"><span>允许悔棋（人机/残局）</span><label class="cx-switch"><input type="checkbox" id="cxSetUndo" ${settings.undo ? 'checked' : ''}><i></i></label></div>
<div class="cx-setrow"><span>棋谱记法</span><span style="display:flex;gap:6px"><button class="cx-mini" id="cxNotCn" style="${settings.notation !== 'coord' ? 'background:#8a6d3b;color:#fff' : ''}">中式（炮二平五）</button><button class="cx-mini" id="cxNotCoord" style="${settings.notation === 'coord' ? 'background:#8a6d3b;color:#fff' : ''}">坐标</button></span></div>
<div class="cx-setrow"><span>盲棋可瞥次数</span><span style="display:flex;gap:6px;align-items:center"><button class="cx-mini" id="cxPeekMinus">－</button><b id="cxPeekN">${settings.blindPeeks ?? 3}</b><button class="cx-mini" id="cxPeekPlus">＋</button></span></div>
</div></div>
<div style="font-size:12px;color:#97866c;text-align:center;margin-top:4px">娱乐模拟象棋 · 点右上角 ? 看规则</div>`;
const go = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
go('cxM_Ai', () => showAiSetup('standard'));
go('cxM_Online', showOnlineSetup);
go('cxM_Puzzle', showPuzzles);
go('cxM_Setup', showSetup);
go('cxM_Hist', showHistory);
go('cxM_Stats', showStats);
go('cxM_Dark', () => showAiSetup('dark'));
go('cxM_Blind', () => showAiSetup('blind'));
go('cxM_Jieqi', () => showAiSetup('jieqi'));
go('cxM_Ancient', showAncient);
go('cxM_Coop', showCoopLobby);
go('cxM_AiVsAi', showAiVsAi1273);
const bindSet = (id, key) => { const el = document.getElementById(id); if (el) el.addEventListener('change', () => { settings[key] = el.checked; saveSettings(); }); };
bindSet('cxSetSound', 'sound'); bindSet('cxSetDots', 'dots'); bindSet('cxSetUndo', 'undo');
const notBind=(id,v)=>{const el=document.getElementById(id);if(el)el.addEventListener('click',()=>{settings.notation=v;saveSettings();showHome();toast(v==='cn'?'已切换中式记谱（炮二平五）':'已切换坐标记谱');});};
notBind('cxNotCn','cn');notBind('cxNotCoord','coord');
const peekBind = (d) => { const el = document.getElementById(d > 0 ? 'cxPeekPlus' : 'cxPeekMinus'); if (el) el.addEventListener('click', () => { settings.blindPeeks = Math.max(0, Math.min(9, (settings.blindPeeks ?? 3) + d)); saveSettings(); document.getElementById('cxPeekN').textContent = settings.blindPeeks; }); };
peekBind(1); peekBind(-1);
}


/* v1.23.42 AI对AI观战：两边各选难度，云端自动对打，胜负战绩回放存云端 */
async function showAiVsAi1273(){
G.view='aivsai';sub('AI 对 AI');
const names=['','简单','普通','大师','棋圣'];
body().innerHTML=`<div class="cx-group"><div class="cx-list" style="padding:14px">
<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><b>红方</b><select id="cxVsRed" class="cx-sel">${[1,2,3,4].map(i=>`<option value="${i}"${i===4?' selected':''}>${names[i]}</option>`).join('')}</select><b>黑方</b><select id="cxVsBlack" class="cx-sel">${[1,2,3,4].map(i=>`<option value="${i}"${i===2?' selected':''}>${names[i]}</option>`).join('')}</select>
<button class="cx-btn" id="cxVsGo">开始对打</button><button class="cx-btn ghost" id="cxVsStop">暂停</button></div>
<div id="cxVsInfo" style="margin:10px 0;font-size:14px">选好两边难度点开始，棋圣云端计算，战绩自动存云端。</div>
<div id="cxVsBoard" style="font-family:serif;font-size:22px;line-height:1.5;text-align:center;background:#f3e2b8;border-radius:12px;padding:12px;white-space:pre"></div>
<div id="cxVsStats" style="margin-top:12px;font-size:13px;line-height:1.8"></div></div></div>`;
let timer=null,gameId=null;
const draw=g=>{try{const E=window.ChessLocal1255;const st=E.parseFen(g.fen);let txt='';for(let r=0;r<10;r++){for(let c=0;c<9;c++){const pc=st.board[r*9+c];txt+=pc?E.pieceName(pc):'·';txt+=' ';}txt+='\n';if(r===4)txt+='楚 河 汉 界\n';}document.getElementById('cxVsBoard').textContent=txt;}catch(e){}
document.getElementById('cxVsInfo').innerHTML=`<b>${g.redName}（红） vs ${g.blackName}（黑）</b> · 第 ${g.plies} 步 ${g.winner?'· <b style="color:#b91c1c">'+g.winner+'</b>':''}`;};
const loadStats=async()=>{try{const d=await api('/api/chess/aivsai');document.getElementById('cxVsStats').innerHTML='<b>云端战绩</b><br>'+((d.stats||[]).map(x=>`${x.redName} vs ${x.blackName}：${x.total}局 红胜${x.red_wins} 黑胜${x.black_wins} 和${x.draws} 红胜率${x.redWinRate}%`).join('<br>')||'暂无对局记录')+'<br><b>最近对局（可回看）</b><br>'+(d.games||[]).slice(0,8).map(g=>`#${g.id} ${g.redName} vs ${g.blackName} ${g.plies}步 ${g.winner||'进行中'}`).join('<br>');}catch(e){}};
loadStats();
document.getElementById('cxVsStop').onclick=()=>{if(timer)clearTimeout(timer);timer=null;};
document.getElementById('cxVsGo').onclick=async()=>{try{const d=await api('/api/chess/aivsai',{method:'POST',body:{redLevel:+document.getElementById('cxVsRed').value,blackLevel:+document.getElementById('cxVsBlack').value}});gameId=d.game.id;draw(d.game);
const step=async()=>{if(!gameId)return;try{const r=await api('/api/chess/aivsai/'+gameId+'/step',{method:'POST',body:{}});draw(r.game);if(r.game.result){loadStats();return;}timer=setTimeout(step,350);}catch(e){toast(uiErrText38(e)||'对打中断');}};step();}catch(e){toast(uiErrText38(e)||'开局失败');}};
}

/* ---------- 人机设置页（标准/兵卒冲锋/暗棋/盲棋/揭棋 共用） ---------- */
const VARIANT_INFO45 = {
standard: { name: '人机对战', rule: '' },
pawncharge: { name: '兵卒冲锋局', rule: '衍生玩法：双方只余车马炮与五兵卒，短兵相接。' },
dark: { name: '暗棋', rule: '规则：除将帅外全部扣置，真实身份由服务端随机分配。你不能移动扣置子——点自己的一枚扣置子可「翻开」定身份（消耗一回合）；翻开后按该子走法行棋、可吃子。扣置子可被对方吃掉；判定中扣置子按同色象（相）占位。吃掉对方将/帅或对方无路可走获胜。' },
blind: { name: '盲棋', rule: '规则：棋盘棋子全部隐藏（将帅亦隐藏），凭记忆与下方棋谱列表行棋；点选/落点校验与正常对局完全一致。每局可「瞥一眼」查看棋盘数秒，次数见主页设置（默认 3 次）。' },
jieqi: { name: '揭棋 · 翻翻棋', rule: '规则：除将帅外全部扣置。扣置子按它所在原始位置的棋子走法行棋（如车位上的扣子按车走）；第一次移动后立即翻开，此后按翻出的真实身份行棋。吃掉对方将/帅获胜。' },
};
async function showAiSetup(variant) {
const nav45 = G._nav = (G._nav || 0) + 1; // 失效迟到的 showHome，揭棋/盲棋不再被拽回大厅/消息页
G.view = 'ai-setup'; G.variant = variant || 'standard'; stopClock(); stopCoopPoll();
const info = VARIANT_INFO45[variant] || VARIANT_INFO45.standard;
sub(info.name);
const optRow = (lab, id, opts, def) => `<div class="cx-optrow" data-opt="${id}" data-val="${def}"><span class="cx-optlab">${lab}</span>${opts.map(o => `<button type="button" class="cx-opt${String(o[0]) === String(def) ? ' on' : ''}" data-v="${o[0]}">${o[1]}</button>`).join('')}</div>`;
body().innerHTML = `
<div class="cx-group"><div class="cx-list" style="padding:14px">
${optRow('难度', 'cxAiLevel', [[1, '简单·本地'], [2, '普通·本地'], [3, '大师·云端'], [4, '棋圣·云端最强']], 2)}
${optRow('执子', 'cxAiSide', [['red', '我执红'], ['black', '我执黑（换先）']], 'red')}
${optRow('让子（AI让）', 'cxAiHandicap', [['none', '不让子'], ['n1', 'AI让一马'], ['n2', 'AI让双马'], ['r1', 'AI让一车'], ['c1', 'AI让一炮']], 'none')}
${optRow('AI 性格', 'cxAiStyle', [['random', '随机'], ['solid', '稳健型'], ['attack', '进攻型'], ['jianghu', '江湖型'], ['balanced', '均衡型']], 'random')}
${optRow('限时', 'cxAiTc', [[0, '不限时'], [300, '快棋 5 分钟'], [600, '快棋 10 分钟'], [900, '15 分钟'], [1800, '30 分钟']], 0)}
${variant === 'standard' ? optRow('开局', 'cxAiVariant', [['standard', '标准开局'], ['pawncharge', '兵卒冲锋局']], 'standard') : ''}
${info.rule ? `<div style="font-size:13px;line-height:1.75;color:#5a6c7d;background:rgba(0,113,227,.05);border:1px solid rgba(0,113,227,.12);border-radius:10px;padding:10px 12px;margin-bottom:12px">${info.rule}</div>` : ''}
<button class="cx-btn" id="cxAiGo" style="width:100%;padding:12px">开始对局</button>
</div></div>`;
document.querySelectorAll('[data-opt]').forEach(row => row.querySelectorAll('.cx-opt').forEach(b => b.addEventListener('click', () => {
  row.dataset.val = b.dataset.v;
  row.querySelectorAll('.cx-opt').forEach(x => x.classList.toggle('on', x === b));
})));
const optVal = id => { const el = document.querySelector(`[data-opt="${id}"]`); return el ? el.dataset.val : ''; };
document.getElementById('cxAiGo').addEventListener('click', async (ev) => {
const goBtn = ev.currentTarget;
if (goBtn.disabled) return;
if ((variant === 'dark' || variant === 'blind') && G.home && G.home.ai && G.home.ai.darkBlind === false) { toast('站长已关闭暗棋/盲棋，暂时不能开局'); return; }
goBtn.disabled = true; goBtn.textContent = '开局中…';
const payload = {
level: +optVal('cxAiLevel'),
side: optVal('cxAiSide'),
handicap: optVal('cxAiHandicap'),
variant: variant === 'standard' ? optVal('cxAiVariant') : variant,
timeControl: +optVal('cxAiTc'),
style: optVal('cxAiStyle'),
};
try {
const d = await api('/api/chess/games', { method: 'POST', body: payload });
if (!d || !d.game || !d.state) throw new Error('开局失败，请重试');
if ((variant === 'dark' || variant === 'blind') && d.state.variant !== variant) { toast('站长已关闭暗棋/盲棋，本局已按标准对局开始'); }
enterGame({ mode: 'ai', level: payload.level, gameId: d.game.id, state: d.state, myColor: payload.side === 'black' ? 'b' : 'r', variant: (d.state && d.state.variant) || payload.variant, title: info.name + ' · ' + ['简单', '普通', '大师', '棋圣'][payload.level - 1] + (d.game.styleCn ? ' · ' + d.game.styleCn : ''), _nav: nav45 });
} catch (e) { if(payload.level<=2 && window.ChessLocal1255 && ['standard','blind','pawncharge'].includes(payload.variant)){ const E=window.ChessLocal1255; const fen0=payload.variant==='pawncharge'?E.PAWN_CHARGE_FEN:E.START_FEN; const st=E.parseFen(fen0); let moves=[]; if(payload.side==='black'){const b=E.findHumanMove(st,payload.level,{timeLimitMs:500,thinkMinMs:80,thinkMaxMs:350}); if(b){const ns=E.applyMove(st,b.move); moves=[b.move]; enterGame({mode:'ai',level:payload.level,offline:true,gameId:null,state:{fen:E.toFen(ns),legalMoves:E.genMoves(ns),moves,covered:[],variant:payload.variant},myColor:'b',variant:payload.variant,title:info.name+' · 离线本地引擎',_nav:nav45}); return;}} enterGame({mode:'ai',level:payload.level,offline:true,gameId:null,state:{fen:fen0,legalMoves:E.genMoves(st),moves,covered:[],variant:payload.variant},myColor:payload.side==='black'?'b':'r',variant:payload.variant,title:info.name+' · 离线本地引擎',_nav:nav45}); toast('网络不可用，已离线本地对弈'); } else toast(uiErrText38(e) || '开局失败，请重试'); }
finally { if (goBtn.isConnected) { goBtn.disabled = false; goBtn.textContent = '开始对局'; } }
});
}

/* ---------- 联机设置页 ---------- */
async function showOnlineSetup() {
G.view = 'online-setup'; stopClock(); stopCoopPoll();
sub('联机对战');
body().innerHTML = `
<div class="cx-group"><div class="cx-list" style="padding:14px">
<div class="cx-row" style="margin-bottom:10px">
<input class="cx-inp" id="cxRoomPw" type="text" placeholder="房间密码（可空）" maxlength="32">
<select class="cx-sel" id="cxRoomTc"><option value="0">不限时</option><option value="600">快棋 10 分钟</option><option value="900">15 分钟</option></select>
<button class="cx-btn" id="cxRoomCreate">创建房间</button>
</div>
<div class="cx-row">
<input class="cx-inp" id="cxRoomCode" type="text" placeholder="房间码（如 A1B2C3）" maxlength="8" style="text-transform:uppercase">
<input class="cx-inp" id="cxRoomPw2" type="text" placeholder="密码（如有）" maxlength="32">
<button class="cx-btn ghost" id="cxRoomJoin">加入对战</button>
<button class="cx-btn ghost" id="cxRoomWatch">观战</button>
</div>
<div class="cx-row" style="margin-top:10px"><button class="cx-btn" id="cxRoomMatch" style="flex:1">快速匹配（有等待房间直接开局，没有自动建房等对手）</button></div>
<div id="cxRoomList" style="margin-top:8px"></div>
</div></div>`;
loadRoomList();
document.getElementById('cxRoomMatch').addEventListener('click', async () => {
try {
const d = await api('/api/chess/rooms/match', { method: 'POST', body: {} });
enterRoom(d.code, d.role);
toast(d.matched ? '匹配成功，对局开始！' : '暂无等待对手，已建房 ' + d.code + ' 等人加入');
} catch (e) { toast(uiErrText38(e)); }
});
document.getElementById('cxRoomCreate').addEventListener('click', async () => {
try {
const d = await api('/api/chess/rooms', { method: 'POST', body: { password: document.getElementById('cxRoomPw').value.trim(), timeControl: +document.getElementById('cxRoomTc').value } });
enterRoom(d.code, 'host');
toast('房间已创建，房间码 ' + d.code + '，把码发给好友加入');
} catch (e) { toast(uiErrText38(e)); }
});
const joinAs = async as => {
const code = document.getElementById('cxRoomCode').value.trim().toUpperCase();
if (!code) return toast('先输入房间码');
try {
const d = await api('/api/chess/rooms/' + code + '/join', { method: 'POST', body: { password: document.getElementById('cxRoomPw2').value, as } });
enterRoom(code, d.role, d.room);
} catch (e) { toast(uiErrText38(e)); }
};
document.getElementById('cxRoomJoin').addEventListener('click', () => joinAs('player'));
document.getElementById('cxRoomWatch').addEventListener('click', () => joinAs('spectator'));
}

function setThinking45(on, text) {
const el = document.getElementById('cxThinking');
if (el) el.classList.toggle('on', !!on);
const t = document.getElementById('cxThinkingText');
if (t && text) t.textContent = text;
}
/* ---------- 暗棋翻子 ---------- */
async function doFlip45(sq) {
if (G.busy || !G.gameId) return;
G.busy = true; setThinking45(true, 'AI 思考中…');
try {
const d = await api(`/api/chess/games/${G.gameId}/flip`, { method: 'POST', body: { r: sq.r, c: sq.c } });
applyState(d.state);
renderPieces(); renderMoveList(); renderPlayers();
if (G.over) showResult();
} catch (e) { toast(uiErrText38(e)); }
finally { G.busy = false; setThinking45(false); renderPlayers(); /*162*/ }
}

/* ---------- 盲棋瞥一眼 ---------- */
function doPeek45() {
if (G.variant !== 'blind' || G.over) return toast('盲棋对局中才能瞥一眼');
if (G.peeking) return;
if ((G.peeksLeft || 0) <= 0) return toast('本局瞥一眼次数已用完');
G.peeksLeft--;
G.peeking = true; renderPieces(); renderActions();
const gid = G.gameId, nav45 = G._nav;
clearTimeout(G._peekTimer);
G._peekTimer = setTimeout(() => { if (G.gameId !== gid || G._nav !== nav45) return; G.peeking = false; renderPieces(); renderActions(); }, 3000);
}

/* ---------- 古谱研习 ---------- */
async function showAncient() {
G.view = 'ancient'; stopClock(); stopCoopPoll();
sub('古谱研习');
body().innerHTML = `<div class="cx-card"><div style="font-size:14px;color:#7b8a99">加载中…</div></div>`;
let list = [];
try { list = await api('/api/chess/ancient'); } catch (e) { toast(uiErrText38(e)); }
body().innerHTML = `<div class="cx-group"><div class="cx-list">${list.map(a => `<div class="cx-cell" data-anc="${a.id}"><span class="cx-cell-tx"><span class="cx-cell-name">${escH(a.title)}</span><span class="cx-cell-desc">${escH(a.source)} · 共 ${a.plies} 步 · 逐步讲解</span></span><span class="cx-arrow">›</span></div>`).join('')}</div></div>`;
body().querySelectorAll('[data-anc]').forEach(el => el.addEventListener('click', () => showAncientStudy(+el.dataset.anc)));
}
async function showAncientStudy(id) {
let a = null;
try { a = await api('/api/chess/ancient/' + id); } catch (e) { toast(uiErrText38(e)); return; }
G.view = 'ancient-study'; G.mode = 'replay';
G.ancient = { data: a, ply: 0 };
sub(a.title);
const st0 = parseFen('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1');
G.board = st0.board; G.turn = 'r'; G.flip = false; G.myColor = 'r'; G.over = false; G.moves = []; G.legal = []; G.selected = null; G.lastMove = null;
body().innerHTML = `
<div style="font-size:13px;line-height:1.7;color:#5a6c7d;margin-bottom:10px">${escH(a.intro)}</div>
<div class="cx-boardbox" id="cxBoardBox"><div class="cx-board" id="cxBoard">${boardSvg()}<div id="cxFx"></div><div id="cxPieces"></div><div id="cxDots"></div></div></div>
<div class="cx-card" style="margin-top:12px">
<div id="cxAncText" style="font-size:14px;line-height:1.8;min-height:52px"></div>
<div class="cx-row" style="margin-top:8px">
<button class="cx-btn ghost" id="cxAncPrev">上一步</button>
<button class="cx-btn" id="cxAncPlay">播放</button>
<button class="cx-btn ghost" id="cxAncNext">下一步</button>
<span style="font-size:13px;color:#7b8a99" id="cxAncInfo"></span>
<button class="cx-btn ghost" id="cxAncHome">返回列表</button>
</div></div>`;
renderPieces();
const applyPly = () => {
const st = parseFen('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1');
let board = st.board;
for (let i = 0; i < G.ancient.ply; i++) {
const mv = parseCoordStr(a.moves[i].m);
board = applyLocal(board, mv);
G.lastMove = mv;
}
G.board = board;
renderPieces();
document.getElementById('cxAncText').innerHTML = G.ancient.ply === 0 ? '<b>开局</b>　' + escH(a.intro) : `<b>第 ${G.ancient.ply} 步</b>　${escH(a.moves[G.ancient.ply - 1].t)}`;
document.getElementById('cxAncInfo').textContent = G.ancient.ply + ' / ' + a.moves.length;
};
const step = d => { G.ancient.ply = Math.max(0, Math.min(a.moves.length, G.ancient.ply + d)); applyPly(); };
document.getElementById('cxAncPrev').addEventListener('click', () => step(-1));
document.getElementById('cxAncNext').addEventListener('click', () => step(1));
document.getElementById('cxAncHome').addEventListener('click', showAncient);
let timer = null;
document.getElementById('cxAncPlay').addEventListener('click', (e) => {
if (timer) { clearInterval(timer); timer = null; e.target.textContent = '播放'; return; }
e.target.textContent = '暂停';
timer = setInterval(() => { if (G.ancient.ply >= a.moves.length) { clearInterval(timer); timer = null; const b = document.getElementById('cxAncPlay'); if (b) b.textContent = '播放'; return; } step(1); }, 1400);
});
applyPly();
}
function parseCoordStr(s) {
const m = /^(\d),(\d)-(\d),(\d)$/.exec(String(s || ''));
return m ? { from: { r: +m[1], c: +m[2] }, to: { r: +m[3], c: +m[4] } } : null;
}

/* ---------- 双人协作 ---------- */
let coopTimer45 = null, coopBusy45 = false;
function stopCoopPoll() { if (coopTimer45) { clearInterval(coopTimer45); coopTimer45 = null; } }
async function showCoopLobby() {
G.view = 'coop-lobby'; stopClock(); stopCoopPoll();
sub('双人协作');
body().innerHTML = `
<div class="cx-group"><div class="cx-list" style="padding:14px">
<div style="font-size:13px;line-height:1.75;color:#5a6c7d;margin-bottom:12px">与一位好友同执红方：房主走红方的第 1、3、5… 步，队友走第 2、4、6… 步，共同对战 AI（普通档）。轮到谁由服务端校验，房间里可以打字商量。协作局计入对局历史（不结算 ELO）。</div>
<div class="cx-row" style="margin-bottom:10px"><button class="cx-btn" id="cxCoopCreate">创建协作房间</button></div>
<div class="cx-row"><input class="cx-inp" id="cxCoopCode" type="text" placeholder="输入 6 位房间码加入" maxlength="6" inputmode="numeric"><button class="cx-btn ghost" id="cxCoopJoin">加入协作</button></div>
</div></div>`;
document.getElementById('cxCoopCreate').addEventListener('click', async () => {
try { const d = await api('/api/chess/coop/rooms', { method: 'POST', body: {} }); enterCoop(d); toast('协作房间码 ' + d.code + '，发给好友加入'); }
catch (e) { toast(uiErrText38(e)); }
});
document.getElementById('cxCoopJoin').addEventListener('click', async () => {
const code = document.getElementById('cxCoopCode').value.trim();
if (!code) return toast('先输入房间码');
try { const d = await api('/api/chess/coop/rooms/join', { method: 'POST', body: { code } }); enterCoop(d); }
catch (e) { toast(uiErrText38(e)); }
});
}
function enterCoop(state) {
G._nav = (G._nav || 0) + 1;
G.view = 'game'; G.mode = 'coop'; G.gameId = null; G.roomCode = state.code; G.myColor = 'r'; G.flip = false; G.variant = 'coop';
G.coop = state; G.coopYourTurn = !!state.your_turn;
applyState(state);
sub('双人协作 · 房间 ' + state.code);
renderGamePage();
stopCoopPoll();
coopTimer45 = setInterval(async () => {
if (G.mode !== 'coop' || !G.roomCode) return stopCoopPoll();
if (coopBusy45 || document.hidden) return; /* in-flight 守卫：慢网下 1.5s 轮询不叠发、回包不乱序覆盖 */
coopBusy45 = true;
try {
const d = await api('/api/chess/coop/rooms/' + G.roomCode);
const sig = (d.moves || []).length + '|' + (d.chat || []).length + '|' + d.turn + '|' + (d.result || '');
if (sig === G.coopSig) return; // 无变化不重绘，保选中与聊天输入
G.coopSig = sig;
const chatInput = document.getElementById('cxCoopInput');
const draft = chatInput ? chatInput.value : '';
const keepSel = G.selected;
G.coop = d; G.coopYourTurn = !!d.your_turn;
const before = G.moves.length;
applyState(d);
if (keepSel && G.turn === G.myColor && !G.over) G.selected = keepSel;
renderPieces(); renderPlayers(); renderActions();
if (G.moves.length !== before) renderMoveList();
renderCoopChat();
const ni = document.getElementById('cxCoopInput');
if (ni && draft) ni.value = draft;
if (G.over) { stopCoopPoll(); showResult(); }
} catch {} finally { coopBusy45 = false; }
}, 1500);
}
function renderCoopChat() {
const el = document.getElementById('cxCoopChat');
if (!el || !G.coop) return;
el.innerHTML = (G.coop.chat || []).map(m => `<div style="margin:3px 0"><b>${escH(m.name)}：</b>${escH(m.text)}</div>`).join('') || '<span style="color:#93a3b1">暂无消息，商量一下战术吧</span>';
el.scrollTop = el.scrollHeight;
}

async function loadRoomList() {
const box = document.getElementById('cxRoomList');
if (!box) return;
try {
const d = await api('/api/chess/rooms');
box.innerHTML = (d.rooms || []).length? d.rooms.map(r => `<div class="cx-list-item"><span>房间 <b>${r.code ? escH(r.code) : '密码房'}</b> · ${r.status === 'waiting'? '等待对手': '对局中'}${r.hasPassword? ' · 有密码（码不公开，凭码加入）': ''}${r.timeControl? ' · ' + (r.timeControl / 60) + ' 分钟': ''}</span>${r.code ? `<button class="cx-btn ghost" data-joinroom="${escH(r.code)}">进入</button>` : ''}</div>`).join(''): '<div style="font-size:13px;color:#7b8a99">暂无公开房间，可创建房间把码发给好友</div>';
box.querySelectorAll('[data-joinroom]').forEach(b => b.addEventListener('click', () => { document.getElementById('cxRoomCode').value = b.dataset.joinroom; toast('已填入房间码，有密码请在右侧填写后点加入/观战');}));
} catch {}
}

/* ================= 对局页 ================= */
function enterGame(o) {
if (o && o._nav != null && o._nav !== G._nav) return; // 用户已离开设置页：不把人 yank 回对局
G._nav = (G._nav || 0) + 1;
G.view = 'game'; G.mode = o.mode; G.gameId = o.gameId; G.roomCode = null; G.puzzle = o.puzzle || null;
G.myColor = o.myColor || 'r'; G.flip = G.myColor === 'b';
G.variant = o.variant || (o.state && o.state.variant) || 'standard'; G.level=o.level||G.level||2; G.offline=!!o.offline;
G.peeksLeft = settings.blindPeeks == null ? 3 : settings.blindPeeks; G.peeking = false;
G.startedAt = Date.now();
G.startFen45 = (o.state && o.state.fen) || START_FEN;
applyState(o.state);
sub(o.title || '对局');
renderGamePage();
}
function applyState(state) {
if (!state) return;
const parsed = parseFen(state.fen);
G.board = parsed.board; G.turn = parsed.turn;
if (state.variant) G.variant = state.variant;
G.covered = new Set(state.covered || []);
G.legal = state.legalMoves || [];
G.moves = state.moves || [];
G.over =!!state.over; G.result = state.result; G.reason = state.reason; G.inCheck =!!state.inCheck;
G.clocks = state.clocks || null;
G.selected = null;
G.lastMove = G.moves.length? G.moves[G.moves.length - 1]: null;
}
function renderGamePage() {
const modeName = { ai: '人机对战', online: '联机对战', puzzle: '残局闯关', setup: '摆棋推演', replay: '对局回放'}[G.mode] || '对局';
body().innerHTML = `
<div class="cx-vsbar">
  <span class="side"><span class="cx-turndot" id="cxOppTurn"></span><span id="cxOppDot"></span><b id="cxOppName">对方</b><span class="cx-clock" id="cxClockTop">--:--</span></span>
  <span class="turn" id="cxTurnText">对局</span>
  <span class="side"><span class="cx-clock" id="cxClockBot">--:--</span><b id="cxMyName">我</b><span id="cxMyDot"></span><span class="cx-turndot" id="cxMyTurn"></span></span>
</div>
<div class="cx-thinking" id="cxThinking"><i></i><i></i><i></i><span id="cxThinkingText">AI 思考中…</span></div>
<div class="cx-boardbox" id="cxBoardBox">
<div class="cx-board" id="cxBoard">${boardSvg()}<div id="cxFx"></div><div id="cxPieces"></div><div id="cxDots"></div></div>
<div id="cxResultSlot"></div>
</div>
<div class="cx-card" style="margin-top:12px">
<div id="cxActions"></div>
<div class="cx-row" id="cxExtra45" style="margin-top:8px"></div>
</div>
<div class="cx-card"><div style="font-weight:600;margin-bottom:6px">棋谱</div><div class="cx-moves" id="cxMoveList"></div></div>`;
renderPlayers(); renderPieces(); renderActions(); renderMoveList(); startClock();
bindBoard();
if (G.over) showResult();
}
function playerNames() {
if (G.mode === 'ai') return { me: '我', opp: 'AI'};
if (G.mode === 'puzzle') return { me: '我（红）', opp: '残局黑方'};
if (G.mode === 'online') return { me: '我', opp: G.role === 'spectator'? '对局双方': '对手'};
if (G.mode === 'coop') return { me: '我与队友', opp: 'AI'};
return { me: '红方', opp: '黑方'};
}
function renderPlayers() {
if (!G.busy) setThinking45(false); /* 5.0.5 AI 走完后思考条残留兜底清理 */
const n = playerNames();
const meEl = document.getElementById('cxMyName'), oppEl = document.getElementById('cxOppName');
if (meEl) meEl.textContent = n.me + (G.myColor === 'r'? ' · 红': ' · 黑');
if (oppEl) oppEl.textContent = n.opp + (G.myColor === 'r'? ' · 黑': ' · 红');
const dot = c => `<span style="width:11px;height:11px;border-radius:50%;display:inline-block;background:${c === 'r'? '#c0563f': '#41576d'}"></span>`;
const md = document.getElementById('cxMyDot'), od = document.getElementById('cxOppDot');
if (md) md.innerHTML = dot(G.myColor);
if (od) od.innerHTML = dot(G.myColor === 'r'? 'b': 'r');
const myTurnNow = !G.over && G.turn === G.myColor;
const mt = document.getElementById('cxMyTurn'), ot = document.getElementById('cxOppTurn');
if (mt) mt.classList.toggle('on', myTurnNow);
if (ot) ot.classList.toggle('on', !G.over && !myTurnNow);
const tt = document.getElementById('cxTurnText');
if (tt) tt.textContent = G.over ? '已结束' : (myTurnNow ? (G.inCheck ? '将军！' : (G.turn === 'r' ? '红方走' : '黑方走')) : (G.mode === 'ai' || G.mode === 'coop' ? 'AI思考' : '对方走')); /*162 AI回招后立即切红方走,不等服务端同步*/
if (meEl) meEl.style.color = myTurnNow ? '#e8cf8f' : '';
if (oppEl) oppEl.style.color = (!G.over && !myTurnNow) ? '#e8cf8f' : '';
}
function renderPieces(anim) {
const box = document.getElementById('cxPieces');
if (!box ||!G.board) return;
const fx = document.getElementById('cxFx');
// 将军九宫柔光
if (fx) {
fx.innerHTML = '';
if (G.inCheck &&!G.over) {
const kIdx = G.board.indexOf(G.turn === 'r'? 'K': 'k');
if (kIdx >= 0) {
const topR = G.turn === 'r'? 7: 0;
const glow = document.createElement('div');
glow.className = 'cx-palace-glow';
glow.style.left = `${(Math.min(dispC(3), dispC(5))) * 100 / 9 + 100 / 18}%;`;
glow.style.top = `${(Math.min(dispR(topR), dispR(topR + 2))) * 10 + 5}%;`;
glow.style.width = `${3 * 100 / 9 - 100 / 9}%;`;
glow.style.height = '20%';
fx.appendChild(glow);
}
}
}
let html = '';
for (let i = 0; i < 90; i++) {
const p = G.board[i];
if (!p) continue;
const r = Math.floor(i / 9), c = i % 9;
const isSel = G.selected && G.selected.r === r && G.selected.c === c;
const isLast = G.lastMove && ((G.lastMove.to.r === r && G.lastMove.to.c === c) || (G.lastMove.from.r === r && G.lastMove.from.c === c));
/* (27) 暗棋/揭棋扣置子画背面；盲棋未瞥时全部隐藏 */
const isCovered = G.covered && G.covered.has(r + ',' + c);
const isBlindHidden = G.variant === 'blind' && !G.peeking && G.mode !== 'replay';
if (isBlindHidden) {
html += `<div class="cx-piece blind-hidden ${pColor(p) === 'r'? 'red': 'blk'}${isSel? ' sel': ''}${isLast? ' last': ''}" data-r="${r}" data-c="${c}" style="${posStyle(r, c)}"><div class="in"></div></div>`;
continue;
}
if (isCovered) {
html += `<div class="cx-piece ${pColor(p) === 'r'? 'red': 'blk'}${isSel? ' sel': ''}${isLast? ' last': ''}" data-r="${r}" data-c="${c}" style="${posStyle(r, c)}"><div class="in back">棋</div></div>`;
continue;
}
html += `<div class="cx-piece ${pColor(p) === 'r'? 'red': 'blk'}${isSel? ' sel': ''}${isLast? ' last': ''}" data-r="${r}" data-c="${c}" style="${posStyle(r, c)}"><div class="in">${pName(p)}</div></div>`;
}
box.innerHTML = html;
if (anim && anim.move) {
const el = box.querySelector(`.cx-piece[data-r="${anim.move.to.r}"][data-c="${anim.move.to.c}"]`);
if (el) {
const fromStyle = posStyle(anim.move.from.r, anim.move.from.c);
const target = { left: el.style.left, top: el.style.top};
el.style.transition = 'none'; el.style.left = /left:([^;]+)/.exec(fromStyle)[1]; el.style.top = /top:([^;]+)/.exec(fromStyle)[1];
requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transition = ''; el.style.left = target.left; el.style.top = target.top;}));
}
clickSound(!!anim.move.captured);
}
renderDots();
}
let cxHintAt45 = 0;
function cxTapHint45(msg) { const now = Date.now(); if (now - cxHintAt45 < 1500) return; cxHintAt45 = now; toast(msg); }
function renderDots() {
const box = document.getElementById('cxDots');
if (!box) return;
box.innerHTML = '';
if (!settings.dots || !G.selected) return;
if (G.mode !== 'setup' && !myTurn()) return;
G.legal.filter(m => m.from.r === G.selected.r && m.from.c === G.selected.c).forEach(m => {
const d = document.createElement('div');
d.className = 'cx-dot' + (m.captured? ' cap': ''); d.innerHTML = '<i></i>';
d.style.cssText = posStyle(m.to.r, m.to.c);
box.appendChild(d);
});
}
function renderMoveList() {
const el = document.getElementById('cxMoveList');
if (!el) return;
if (!G.moves.length) { el.textContent = '暂无棋谱'; return;}
let html = '';
for (let i = 0; i < G.moves.length; i += 2) {
const a = G.moves[i], b = G.moves[i + 1];
html += `<div><b>${i / 2 + 1}.</b> ${moveLabel(a)}${b? '　' + moveLabel(b): ''}</div>`;
}
el.innerHTML = html;
el.scrollTop = el.scrollHeight;
}
function moveLabel(m) {
if (!m) return '';
if (settings.notation === 'coord') {
const colL = 'abcdefghi';
return `${pName(m.piece)} ${colL[m.from.c]}${9 - m.from.r} → ${colL[m.to.c]}${9 - m.to.r}${m.captured? ' 吃' + pName(m.captured): ''}`;
}
/* v1.23.60 中式记谱：红方汉字数字、黑方阿拉伯数字；路数从本方右侧数起（红 9-c、黑 c+1）；
 * 直线子（车炮兵将）进退记步数，斜线子（马象士）进退记落点路数，平记落点路数；
 * 同路同子加前/后（按当前棋盘同列同子位置判，前=更靠近对方）。 */
const red = pColor(m.piece) === 'r';
const num = n => red ? '一二三四五六七八九'[n - 1] : String(n);
const fileOf = c => red ? 9 - c : c + 1;
const dr = m.to.r - m.from.r;
const dir = dr === 0 ? '平' : ((red ? dr < 0 : dr > 0) ? '进' : '退');
const diag = 'NBA'.includes(m.piece.toUpperCase());
const tail = dir === '平' || diag ? num(fileOf(m.to.c)) : num(Math.abs(dr));
let prefix = '';
try {
  if (G.board) {
    const others = [];
    for (let r = 0; r < 10; r++) { const q = G.board[r * 9 + m.from.c]; if (q === m.piece && r !== m.to.r) others.push(r); }
    if (others.length && m.from.c === m.to.c) prefix = (red ? m.to.r < Math.min(...others) : m.to.r > Math.max(...others)) ? '前' : '后';
  }
} catch {}
return `${prefix}${pName(m.piece)}${prefix ? '' : num(fileOf(m.from.c))}${dir}${tail}${m.captured ? ' 吃' + pName(m.captured) : ''}`;
}
function renderActions() {
const box = document.getElementById('cxActions');
if (!box) return;
/* v1.23.60 对局结束隐藏悔棋/求和/认输操作栏，只留分享棋谱与返回主页 */
if (G.over && G.mode !== 'replay' && G.mode !== 'setup') {
box.innerHTML = `<div class="cx-act-sub"><button class="cx-btn ghost" id="cxShare">${ic20('chat', 15)}分享棋谱</button><button class="cx-btn ghost" id="cxHomeBtn">${ic20('home', 15)}返回主页</button></div>`;
const extra0 = document.getElementById('cxExtra45'); if (extra0) extra0.innerHTML = '';
const sh = document.getElementById('cxShare'); if (sh) sh.addEventListener('click', shareGame45);
const hm = document.getElementById('cxHomeBtn'); if (hm) hm.addEventListener('click', showHome);
return;
}
const extra = document.getElementById('cxExtra45');
let html = '';
if (G.mode === 'ai' || G.mode === 'puzzle') {
if (settings.undo) html += `<button class="cx-btn ghost" id="cxUndo">${ic20('undo', 15)}悔棋</button>`;
html += `<button class="cx-btn ghost" id="cxDrawBtn">${ic20('balance', 15)}求和</button>`;
html += `<button class="cx-btn warn" id="cxResign">${ic20('flag', 15)}认输</button>`;
if (G.mode === 'puzzle') html += `<button class="cx-btn ghost" id="cxHint">提示</button>`;
if (G.variant === 'blind') html += `<button class="cx-btn ghost" id="cxPeek">瞥一眼（余 ${G.peeksLeft || 0}）</button>`;
if (G.variant === 'dark') html += `<span style="font-size:12.5px;color:#7b8a99">点自己扣置的棋子即可翻开（消耗一回合）</span>`;
} else if (G.mode === 'coop') {
html += `<button class="cx-btn warn" id="cxResign">${ic20('flag', 15)}认输</button>`;
html += `<span style="font-size:13px;color:${G.coopYourTurn ? '#0071e3' : '#7b8a99'}">${G.over ? '对局结束' : G.coopYourTurn ? '轮到你落子' : '等队友落子…'}</span>`;
} else if (G.mode === 'online' && G.role!== 'spectator') {
html += `<button class="cx-btn ghost" id="cxDrawBtn">${ic20('balance', 15)}求和</button>`;
html += `<button class="cx-btn warn" id="cxResign">${ic20('flag', 15)}认输</button>`;
} else if (G.mode === 'setup') {
html += `<button class="cx-btn ghost" id="cxSetupUndo">撤一步</button>`;
html += `<button class="cx-btn" id="cxSetupAi">从此局面与 AI 对弈</button>`;
} else if (G.mode === 'replay') {
html = `<button class="cx-btn ghost" id="cxRpPrev">上一步</button>
<button class="cx-btn" id="cxRpPlay">播放</button>
<button class="cx-btn ghost" id="cxRpNext">下一步</button>
<select class="cx-sel" id="cxRpSpeed"><option value="0.5">0.5x</option><option value="1" selected>1x</option><option value="1.5">1.5x</option></select>
<span style="font-size:13px;color:#7b8a99" id="cxRpInfo"></span>`;
}
const subHtml = `<div class="cx-act-sub"><button class="cx-btn ghost" id="cxShare">${ic20('chat', 15)}聊天</button><button class="cx-btn ghost" id="cxHomeBtn">${ic20('home', 15)}返回主页</button></div>`;
box.innerHTML = `<div class="cx-act-main">${html}</div>` + subHtml;
if (extra) extra.innerHTML = G.mode === 'online'? `<span style="font-size:13px;color:#7b8a99">房间码 <b>${escH(G.roomCode || '')}</b>${G.role === 'spectator'? ' · 观战中': ''} · 把房间码发给好友即可加入/观战</span>`: G.mode === 'coop'? `<div style="width:100%"><div style="font-size:13px;color:#7b8a99;margin-bottom:6px">协作房间 <b>${escH(G.roomCode || '')}</b> · ${escH((G.coop && G.coop.host_name) || '')} 与 ${escH((G.coop && G.coop.guest_name) || '队友（待加入）')} 同执红方</div><div id="cxCoopChat" style="max-height:130px;overflow-y:auto;font-size:13px;line-height:1.6;background:rgba(255,255,255,.6);border:1px solid rgba(160,175,190,.3);border-radius:10px;padding:8px 10px"></div><div style="display:flex;gap:6px;margin-top:6px"><input class="cx-inp" id="cxCoopInput" placeholder="和队友商量…" maxlength="200"><button class="cx-btn" id="cxCoopSend">发送</button></div></div>`: (G.puzzle? `<span style="font-size:13px;color:#7b8a99">${escH(G.puzzle.goal || '')}</span>`: '');
if (G.mode === 'coop') {
renderCoopChat();
const sendBtn = document.getElementById('cxCoopSend');
if (sendBtn) sendBtn.addEventListener('click', async () => {
const inp = document.getElementById('cxCoopInput');
const text = inp.value.trim(); if (!text) return;
try { const d = await api(`/api/chess/coop/rooms/${G.roomCode}/chat`, { method: 'POST', body: { text } }); if (G.coop) G.coop.chat = d.chat; inp.value = ''; renderCoopChat(); } catch (e) { toast(uiErrText38(e)); }
});
}
const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn);};
on('cxUndo', doUndo); on('cxResign', async () => { if (!G.over && await window.confirm('确定认输？本局将判负。')) doResign(); }); on('cxDrawBtn', doDraw); on('cxHint', doHint); on('cxPeek', doPeek45);
on('cxShare', shareGame45); on('cxHomeBtn', showHome);
on('cxSetupUndo', setupUndo); on('cxSetupAi', setupVsAi);
on('cxRpPrev', () => replayStep(-1)); on('cxRpNext', () => replayStep(1)); on('cxRpPlay', replayToggle);
const spd = document.getElementById('cxRpSpeed');
if (spd) spd.addEventListener('change', () => { if (G.replay) { G.replay.speed = +spd.value; if (G.replay.playing) { replayStopTimer(); replayStartTimer();}}});
}
function showResult() {
renderActions();
const slot = document.getElementById('cxResultSlot');
if (!slot ||!G.over) return;
const iWin = (G.result === 'red' && G.myColor === 'r') || (G.result === 'black' && G.myColor === 'b');
const title = G.result === 'draw'? '和棋': (G.mode === 'online' && G.role === 'spectator'? (G.result === 'red'? '红方胜': '黑方胜'): iWin? '你赢了': '你输了');
const reasonCn = { checkmate: '将死', stalemate: '困毙', resign: '认输', timeout: '超时', 'draw-agreed': '协商和棋', repetition: '重复局面判和', 'perpetual-check': '长将判负', 'puzzle-done': '目标达成'}[G.reason] || G.reason || '';
const myCaps = {}, opCaps = {};
G.moves.forEach((m, i) => {
if (!m.captured) return;
const mine = (i % 2 === 0) === (G.myColor === 'r');
const t = m.captured.toUpperCase();
(mine? myCaps: opCaps)[t] = ((mine? myCaps: opCaps)[t] || 0) + 1;
});
const capText = o => Object.keys(o).length? Object.entries(o).map(([t, n]) => `${({ R: '车', N: '马', C: '炮', P: '兵', B: '象', A: '士'})[t] || t}×${n}`).join(' '): '无';
const durS = Math.max(0, Math.round((Date.now() - G.startedAt) / 1000));
slot.innerHTML = `<div class="cx-result"><div class="box">
<div style="font-size:21px;font-weight:700;margin-bottom:6px">${title}</div>
<div style="font-size:13px;color:#7b8a99;line-height:1.8">${reasonCn? '结束方式：' + reasonCn + '<br>': ''}总步数 ${G.moves.length} · 本页用时 ${Math.floor(durS / 60)}分${durS % 60}秒<br>我吃子：${capText(myCaps)}<br>对方吃子：${capText(opCaps)}</div>
<div class="cx-row" style="justify-content:center;margin-top:12px">
${G.mode === 'ai'? '<button class="cx-btn" id="cxRematch">再来一局（换先）</button>': ''}
${G.mode === 'online' && G.role!== 'spectator'? '<button class="cx-btn" id="cxRematch">再来一局（换先）</button>': ''}
<button class="cx-btn ghost" id="cxResultHome">${ic20('home', 15)}返回主页</button>
</div></div></div>`;
const rm = document.getElementById('cxRematch');
if (rm) rm.addEventListener('click', doRematch);
document.getElementById('cxResultHome').addEventListener('click', showHome);
}

/* ---------- 计时 ---------- */
function fmtClock(ms) {
ms = Math.max(0, ms);
const s = Math.ceil(ms / 1000);
return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function clockPair() {
if (!G.clocks) return null;
const now = Date.now();
const elapsed = now - (G.clocks.lastAt || now);
const red = G.clocks.red - (G.turn === 'r' &&!G.over? elapsed: 0);
const black = G.clocks.black - (G.turn === 'b' &&!G.over? elapsed: 0);
return { red, black};
}
function startClock() {
stopClock();
const tick = () => {
const top = document.getElementById('cxClockTop'), bot = document.getElementById('cxClockBot');
if (!top ||!bot) return;
const cp = clockPair();
if (!cp) { top.textContent = bot.textContent = '不限时'; return;}
const mine = G.myColor === 'r'? cp.red: cp.black;
const theirs = G.myColor === 'r'? cp.black: cp.red;
bot.textContent = fmtClock(mine); top.textContent = fmtClock(theirs);
bot.classList.toggle('low', mine < 30000); top.classList.toggle('low', theirs < 30000);
// 对方（行棋方）超时 -> 声明超时（服务端二次校验）
if (!G.over && G.mode!== 'setup' && G.mode!== 'replay') {
const turnLeft = G.turn === 'r'? cp.red: cp.black;
if (turnLeft <= 0 && G.turn!== G.myColor) claimTimeout();
}
};
tick();
G.timer = setInterval(tick, 300);
}
function stopClock() { if (G.timer) { clearInterval(G.timer); G.timer = null;}}
let claiming = false;
async function claimTimeout() {
if (claiming) return; claiming = true;
try {
if (G.mode === 'online') { const s = sock(); if (s) s.emit('chess:timeout', { code: G.roomCode});}
else if (G.gameId) { const d = await api(`/api/chess/games/${G.gameId}/timeout`, { method: 'POST', body: {}}); applyState(d.state); renderPieces(); renderMoveList(); if (G.over) showResult();}
} catch {} finally { setTimeout(() => { claiming = false;}, 3000);}
}

/* ---------- 棋盘交互：点选 + 拖拽 ---------- */
function squareFromEvent(e) {
const boardEl = document.getElementById('cxBoard');
if (!boardEl) return null;
const rect = boardEl.getBoundingClientRect();
const x = (e.clientX - rect.left) / rect.width, y = (e.clientY - rect.top) / rect.height;
let dc = Math.floor(x * 9), dr = Math.floor(y * 10);
if (dc < 0 || dc > 8 || dr < 0 || dr > 9) return null;
return { r: G.flip? 9 - dr: dr, c: G.flip? 8 - dc: dc};
}
function bindBoard() {
const box = document.getElementById('cxBoardBox');
if (!box || box._bound45) return;
box._bound45 = true;
let drag = null;
box.addEventListener('pointerdown', e => {
const sq = squareFromEvent(e);
if (!sq ||!G.board) return;
if (G.mode === 'setup') { setupTap(sq); return;}
if (!myTurn()) return;
if (G.variant === 'dark' && G.covered && G.covered.has(sq.r + ',' + sq.c)) return; // 暗棋扣置子不可拖动，点击走翻子
const p = G.board[sq.r * 9 + sq.c];
if (p && pColor(p) === G.myColor && G.turn === G.myColor) {
G.selected = sq; renderPieces();
const el = document.getElementById('cxPieces').querySelector(`.cx-piece[data-r="${sq.r}"][data-c="${sq.c}"]`);
if (el) { drag = { el, from: sq, moved: false}; el.classList.add('drag');}
}
});
box.addEventListener('pointermove', e => {
if (!drag) return;
const boardEl = document.getElementById('cxBoard');
const rect = boardEl.getBoundingClientRect();
drag.el.style.left = ((e.clientX - rect.left) / rect.width * 100) + '%';
drag.el.style.top = ((e.clientY - rect.top) / rect.height * 100) + '%';
drag.moved = true;
});
let suppressClick156 = 0;
const endDrag = e => {
if (!drag) {
  /* (156) 点选落子不等 click 事件：pointerup 立即落子，抑制随后 click 防重复 */
  if (G.mode !== 'setup' && myTurn() && G.selected) {
    const sq0 = squareFromEvent(e);
    if (sq0 && (sq0.r !== G.selected.r || sq0.c !== G.selected.c)) {
      const p0 = G.board[sq0.r * 9 + sq0.c];
      if (!(p0 && pColor(p0) === G.myColor)) { suppressClick156 = Date.now(); tryMove(G.selected, sq0); }
    }
  }
  return;
}
const el = drag.el, from = drag.from;
drag = null;
el.classList.remove('drag');
const sq = squareFromEvent(e);
if (sq && (sq.r!== from.r || sq.c!== from.c)) { tryMove(from, sq);}
else renderPieces();
};
box.addEventListener('pointerup', endDrag);
box.addEventListener('pointercancel', () => { drag = null; renderPieces();});
box.addEventListener('click', e => {
if (Date.now() - suppressClick156 < 400) return;
if (G.mode === 'setup') return;
if (!myTurn()) { cxTapHint45(G.over ? '对局已结束' : '还没轮到你，等对方落子'); return; }
const sq = squareFromEvent(e);
if (!sq) { cxTapHint45('点棋盘上的交叉点落子'); return; }
if (!G.selected) {
  const p0 = G.board && G.board[sq.r * 9 + sq.c];
  if (!p0) { cxTapHint45('先点自己的棋子，再点要去的位置'); return; }
  if (pColor(p0) !== G.myColor) { cxTapHint45('那是对方的棋子，先点自己的棋子'); return; }
}
if (G.variant === 'dark' && G.covered && G.covered.has(sq.r + ',' + sq.c)) {
const p2 = G.board[sq.r * 9 + sq.c];
if (p2 && pColor(p2) === G.myColor) { doFlip45(sq); return; }
}
if (G.selected && (sq.r!== G.selected.r || sq.c!== G.selected.c)) {
const p = G.board[sq.r * 9 + sq.c];
if (p && pColor(p) === G.myColor) { G.selected = sq; renderPieces(); return;}
tryMove(G.selected, sq);
}
});
}
/* ---------- 本地乐观落子 ----------
 * 旧版自己落子也要等服务端回包（实测 229ms，AI 思考时整步 1.5-3.6s 棋子不动）。
 * 现先本地 applyLocal+渲染+音效，服务端回来 applyState 校正（含 AI 回步/揭棋翻开身份）；
 * 失败回滚到落子前局面并 toast。 */
function snapState45() {
return { board: G.board ? G.board.slice() : G.board, turn: G.turn, legal: G.legal, moves: G.moves.slice(),
covered: G.covered ? new Set(G.covered) : G.covered, over: G.over, result: G.result, reason: G.reason,
inCheck: G.inCheck, clocks: G.clocks, lastMove: G.lastMove, coopYourTurn: G.coopYourTurn };
}
function restoreState45(snap) {
if (!snap) return;
G.board = snap.board; G.turn = snap.turn; G.legal = snap.legal; G.moves = snap.moves;
G.covered = snap.covered; G.over = snap.over; G.result = snap.result; G.reason = snap.reason;
G.inCheck = snap.inCheck; G.clocks = snap.clocks; G.lastMove = snap.lastMove; G.coopYourTurn = snap.coopYourTurn;
G.selected = null;
renderPieces(); renderMoveList(); renderPlayers(); renderActions();
}
function applyOptimistic45(mv) {
const piece = G.board[mv.from.r * 9 + mv.from.c];
const captured = G.board[mv.to.r * 9 + mv.to.c] || mv.captured || null;
const played = { from: { r: mv.from.r, c: mv.from.c }, to: { r: mv.to.r, c: mv.to.c }, piece, captured };
G.board = applyLocal(G.board, played);
if (G.covered) { // 揭棋：扣置子本地仍扣着（身份服务端定），扣置标记随子移动；被吃的扣置子移除
const fromKey = mv.from.r + ',' + mv.from.c, toKey = mv.to.r + ',' + mv.to.c;
const wasCovered = G.covered.has(fromKey);
G.covered.delete(toKey); G.covered.delete(fromKey);
if (wasCovered) G.covered.add(toKey);
}
G.moves = G.moves.concat([played]);
G.turn = G.turn === 'r' ? 'b' : 'r';
G.legal = []; G.selected = null; G.lastMove = played; G.inCheck = false;
if (G.mode === 'coop') G.coopYourTurn = false;
renderPieces({ move: played }); renderMoveList(); renderPlayers(); renderActions(); if (G.mode === 'coop') renderCoopChat();
return played;
}
async function tryMove(from, to) {
const mv = G.legal.find(m => m.from.r === from.r && m.from.c === from.c && m.to.r === to.r && m.to.c === to.c);
if (!mv) { toast('这步不合规则'); G.selected = null; renderPieces(); return;}
if (G.mode === 'setup') { G.selected = null; setupApplyMove(mv); return; }
if (G.busy) return;
const snap = snapState45();
G.selected = null;
if (G.mode === 'ai' || G.mode === 'puzzle') {
G.busy = true; applyOptimistic45(mv); setThinking45(true, 'AI 思考中…');
let clientAiMove=null;
const localOk1255 = window.ChessLocal1255 && (G.mode==='puzzle' || (G.level||2)<=2) && !['dark','jieqi'].includes(G.variant);
if(localOk1255){ try{ const E=window.ChessLocal1255; const fen=E.boardFen(G.board)+' '+(G.turn==='r'?'w':'b')+' - - 0 1'; const t0=performance.now(); const best=E.findHumanMove(fen,G.mode==='puzzle'?2:(G.level||2),{timeLimitMs:(G.level===1?250:500),thinkMinMs:80,thinkMaxMs:350}); G._localAiMs1255=performance.now()-t0; if(best&&best.move){ await new Promise(r=>setTimeout(r,Math.min(best.thinkMs||60,150))); clientAiMove={from:best.move.from,to:best.move.to}; applyOptimistic45(best.move); const st2=E.parseFen(E.boardFen(G.board)+' '+(G.turn==='r'?'w':'b')+' - - 0 1'); G.legal=E.genMoves(st2); const gs=E.gameStatus(st2); G.over=!!gs.over; G.result=gs.result; G.reason=gs.reason; setThinking45(false); renderPieces({move:best.move}); renderMoveList(); renderPlayers(); renderActions(); if(G.over)showResult(); /*162*/ } }catch(e){} }
if(G.offline || !G.gameId){ G.busy=false; setThinking45(false); return; }
try {
const d = await api(`/api/chess/games/${G.gameId}/move`, { method: 'POST', body: { move: { from, to}, clientAiMove }});
applyState(d.state); // 服务端校正：AI 回步才播动画/音效，自己那步已乐观播过不重播
const lm = G.lastMove;
const mineEcho = lm && lm.from.r === from.r && lm.from.c === from.c && lm.to.r === to.r && lm.to.c === to.c;
renderPieces(mineEcho ? undefined : { move: lm }); renderMoveList(); renderPlayers(); renderActions();
if (G.over) showResult();
} catch (e) { if(clientAiMove){ G.offline=true; toast('网络中断，已切换本地引擎继续'); } else { restoreState45(snap); toast(uiErrText38(e) || '落子失败，已恢复局面'); } }
finally { G.busy = false; setThinking45(false); renderPlayers(); /*161*/ }
} else if (G.mode === 'coop') {
G.busy = true; coopBusy45 = true; applyOptimistic45(mv); // coopBusy45 挡轮询覆盖乐观局面
try {
const d = await api(`/api/chess/coop/rooms/${G.roomCode}/move`, { method: 'POST', body: { move: { from, to } } });
G.coop = d; G.coopYourTurn = !!d.your_turn;
applyState(d);
const lm2 = G.lastMove;
const mineEcho2 = lm2 && lm2.from.r === from.r && lm2.from.c === from.c && lm2.to.r === to.r && lm2.to.c === to.c;
renderPieces(mineEcho2 ? undefined : { move: lm2 }); renderMoveList(); renderPlayers(); renderActions(); renderCoopChat();
if (G.over) { stopCoopPoll(); showResult(); }
} catch (e) { restoreState45(snap); toast(uiErrText38(e) || '落子失败，已恢复局面'); }
finally { G.busy = false; coopBusy45 = false; setThinking45(false); renderPlayers(); /*162*/ }
} else if (G.mode === 'online') {
const s = sock();
if (!s) return toast('连接未就绪，请稍后重试');
G._optSnap45 = snap; // chess:error 时回滚；chess:state/move 校正时清除
applyOptimistic45(mv);
s.emit('chess:move', { code: G.roomCode, move: { from, to}});
clearTimeout(G._optTimer45);
G._optTimer45 = setTimeout(() => { if (G._optSnap45) refreshRoom(); }, 8000); // 长时间无校正先拉权威局面
}
}

/* ---------- 对局动作 ---------- */
async function doUndo() {
if (G.over) return toast('对局已结束，不能悔棋');
if (G.busy) return toast('AI 思考中，稍后再悔');
const before = G.moves.length;
if (before < 2) return toast('步数不足，无法悔棋');
/* v1.23.60 悔棋后棋谱必须同步截断：服务端 state 为准，若返回棋谱没变短（本地引擎乐观步
 * 服务端未收录等）本地按退一整轮 2 步截断并重演局面，绝不留被撤销的那一手 */
const localUndo = () => {
  const keep = G.moves.slice(0, Math.max(0, before - 2));
  let board = parseFen(G.startFen45 || START_FEN).board;
  keep.forEach(mv => { board = applyLocal(board, mv); });
  G.board = board; G.moves = keep; G.turn = keep.length % 2 === 0 ? 'r' : 'b';
  G.selected = null; G.lastMove = keep[keep.length - 1] || null; G.over = false; G.result = null;
  try { const E = window.ChessLocal1255; if (E) G.legal = E.genMoves(E.parseFen(E.boardFen(G.board) + ' ' + (G.turn === 'r' ? 'w' : 'b') + ' - - 0 1')); } catch {}
};
if (!G.gameId || G.offline) { localUndo(); renderPieces(); renderMoveList(); renderPlayers(); renderActions(); toast('已悔棋'); return; }
try {
const d = await api(`/api/chess/games/${G.gameId}/undo`, { method: 'POST', body: {}});
applyState(d.state);
if (G.moves.length >= before) localUndo();
renderPieces(); renderMoveList(); renderPlayers(); renderActions();
toast('已悔棋');
} catch (e) { toast(uiErrText38(e));}
}
async function doResign() {
if (G.mode === 'coop') {
try { const d = await api(`/api/chess/coop/rooms/${G.roomCode}/resign`, { method: 'POST', body: {} }); G.coop = d; applyState(d); renderPieces(); renderMoveList(); stopCoopPoll(); showResult(); } catch (e) { toast(uiErrText38(e)); }
return;
}
if (G.mode === 'online') { const s = sock(); if (s) s.emit('chess:resign', { code: G.roomCode}); return;}
if (!G.gameId) return;
try {
const d = await api(`/api/chess/games/${G.gameId}/resign`, { method: 'POST', body: {}});
applyState(d.state); renderPieces(); renderMoveList(); showResult();
} catch (e) { toast(uiErrText38(e));}
}
async function doDraw() {
if (G.mode === 'online') {
const s = sock(); if (s) { s.emit('chess:draw-offer', { code: G.roomCode}); toast('已向对方提出求和');}
return;
}
if (G.mode === 'puzzle') return toast('残局闯关不能求和');
if (!G.gameId) return;
try {
const d = await api(`/api/chess/games/${G.gameId}/draw`, { method: 'POST', body: {}});
if (d.accepted) { applyState(d.state); renderPieces(); renderMoveList(); showResult();}
else toast(d.msg || '对方拒绝求和');
} catch (e) { toast(uiErrText38(e));}
}
async function doHint() {
if (!G.puzzle) return;
try {
const d = await api(`/api/chess/puzzles/${G.puzzle.id}/hint`, { method: 'POST', body: {}});
toast('提示：' + d.hint + (d.firstMove? '（关键第一步 ' + d.firstMove + '）': ''));
} catch (e) { toast(uiErrText38(e));}
}
async function doRematch() {
if (G.mode === 'online') { const s = sock(); if (s) s.emit('chess:rematch', { code: G.roomCode}); toast('已发起换先重赛'); return;}
try {
const d = await api(`/api/chess/games/${G.gameId}/rematch`, { method: 'POST', body: {}});
enterGame({ mode: 'ai', level: G.level || 2, gameId: d.game.id, state: d.state, myColor: d.game.side === 'black'? 'b': 'r', title: '人机对战 · 换先'});
} catch (e) { toast(uiErrText38(e));}
}
/* 发到聊天：无象棋卡片消息类型，降级为复制棋谱文本 */
function shareGame45() {
const lines = G.moves.map((m, i) => `${i + 1}. ${moveLabel(m)}`);
const head = `${({ ai: '人机', online: '联机', puzzle: '残局', setup: '摆棋推演', replay: '回放'})[G.mode] || ''} 共 ${G.moves.length} 步${G.over? '，结果：' + (G.result === 'draw'? '和棋': G.result === 'red'? '红胜': '黑胜'): ''}`;
const text = head + '\n' + lines.join('\n');
const done = () => toast('棋谱已复制，去聊天里粘贴发送即可');
if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(() => toast('复制失败，请在棋谱区手动复制'));
else toast('当前浏览器不支持自动复制');
}
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */

/* ================= 联机房间 ================= */
function sock() { return (typeof socket!== 'undefined' && socket)? socket: null;}
let sockBound = false;
let boundSock45 = null;
function bindSock() {
const s = sock();
if (!s || boundSock45 === s) return;
boundSock45 = s; sockBound = true;
s.on('connect', () => {
if (G.mode === 'online' && G.roomCode) { s.emit('chess:join', { code: G.roomCode }); refreshRoom(); }
});
s.on('chess:state', st => {
if (G.mode!== 'online' ||!st || st.code!== G.roomCode) return;
applyRoomState(st); renderPieces(); renderMoveList(); renderPlayers();
if (G.over) showResult();
});
s.on('chess:move', d => {
if (G.mode!== 'online' ||!d) return;
// 以广播为准刷新局面（服务端 chess:state 紧随 over 时另行处理）
refreshRoom();
});
s.on('chess:over', st => {
if (G.mode!== 'online' ||!st || st.code!== G.roomCode) return;
applyRoomState(st); renderPieces(); renderMoveList(); showResult();
});
s.on('chess:draw-offer', () => {
if (G.mode!== 'online') return;
const extra = document.getElementById('cxExtra45');
if (!extra) return;
extra.innerHTML = '<span style="font-size:14px">对方提出求和</span> <button class="cx-btn" id="cxDrawYes">同意和棋</button> <button class="cx-btn ghost" id="cxDrawNo">拒绝</button>';
const ans = accept => { const s2 = sock(); if (s2) s2.emit('chess:draw-answer', { code: G.roomCode, accept }); extra.innerHTML = ''; };
document.getElementById('cxDrawYes').addEventListener('click', () => ans(true));
document.getElementById('cxDrawNo').addEventListener('click', () => ans(false));
});
s.on('chess:draw-declined', () => { if (G.mode === 'online') toast('对方拒绝求和');});
s.on('chess:error', d => { if (G._optSnap45) { const snap = G._optSnap45; G._optSnap45 = null; restoreState45(snap); } if (d && d.msg) toast(d.msg);});
s.on('chess:opponent-joined', () => { if (G.mode === 'online') { toast('对手已加入'); refreshRoom();}});
s.on('chess:opponent-offline', () => { if (G.mode === 'online') toast('对手暂时离线，可等待其重连恢复局面');});
}
function applyRoomState(st) {
G._optSnap45 = null; // 服务端权威局面到达，乐观落子已被校正
G.gameId = st.gameId || G.gameId;
const parsed = parseFen(st.fen || START_FEN);
G.board = parsed.board; G.turn = parsed.turn;
G.moves = st.moves || [];
G.over =!!st.over; G.result = st.result; G.reason = st.reason; G.inCheck =!!st.inCheck;
G.clocks = st.clocks || null;
// 只把发给「当前行棋方且是我」的合法步作为可走步；观战/对方回合不给本地合法步
G.legal = (st.legalMoves || []);
G.selected = null;
G.lastMove = G.moves.length? G.moves[G.moves.length - 1]: null;
if (st.hostId && typeof me!== 'undefined' && me) {
if (G.role!== 'spectator') G.myColor = (st.swapCount % 2 === 0) === (me.id === st.hostId)? 'r': 'b';
G.flip = G.myColor === 'b';
}
}
async function refreshRoom() {
try {
const d = await api('/api/chess/rooms/mine');
const room = (d.rooms || []).find(r => r.code === G.roomCode);
if (room) { applyRoomState(room); renderPieces({ move: G.lastMove}); renderMoveList(); renderPlayers(); if (G.over) showResult();}
} catch {}
}
function enterRoom(code, role, snapshot) {
G._nav = (G._nav || 0) + 1;
bindSock();
const s = sock();
G.view = 'game'; G.mode = 'online'; G.roomCode = code; G.role = role;
G.myColor = role === 'guest'? 'b': 'r'; G.flip = G.myColor === 'b';
G.startedAt = Date.now(); G.puzzle = null;
if (snapshot) applyRoomState(snapshot);
else { const p = parseFen(START_FEN); G.board = p.board; G.turn = 'r'; G.moves = []; G.legal = []; G.over = false; G.result = null;}
sub('联机对战 · 房间 ' + code);
renderGamePage();
if (s) s.emit('chess:join', { code});
else toast('实时连接未就绪：请确认已登录，局面可通过刷新恢复');
if (role === 'host') toast('等待对手加入（房间码 ' + code + '）');
}

  /* ================= 残局闯关 ================= */
  async function showPuzzles() {
    G.view = 'puzzles'; G.mode = null; stopClock();
    sub('残局闯关');
    body().innerHTML = '<div class="cx-card">加载中…</div>';
    try {
      const d = await api('/api/chess/puzzles');
      const gradeName = { 1: '入门', 2: '进阶', 3: '高手', 4: '大师' };
      body().innerHTML = '<div class="cx-grid">' + d.puzzles.map(p => `
        <div class="cx-mode" data-puzzle="${p.id}">
          <h4>${escH(p.name)}</h4>
          <p>${gradeName[p.grade] || ''} · ${escH(p.goal)}<br>${p.progress ? '已通关 · ' + '★'.repeat(p.progress.stars) + ' · 最佳 ' + p.progress.best_plies + ' 步' : '未通关'}</p>
        </div>`).join('') + '</div>';
      body().querySelectorAll('[data-puzzle]').forEach(el => el.addEventListener('click', async () => {
        try {
          const r = await api('/api/chess/puzzles/' + el.dataset.puzzle + '/start', { method: 'POST', body: {} });
          enterGame({ mode: 'puzzle', gameId: r.game.id, state: r.state, myColor: 'r', puzzle: r.game.puzzle, title: '残局 · ' + r.game.puzzle.name });
        } catch (e) { toast(uiErrText38(e)); }
      }));
    } catch (e) { toast(uiErrText38(e)); }
  }

  /* ================= 摆棋推演 ================= */
  function showSetup() {
    G.view = 'game'; G.mode = 'setup'; G.gameId = null; G.roomCode = null;
    G.myColor = 'r'; G.flip = false; G.over = false; G.result = null; G.clocks = null; G.puzzle = null;
    G.setup = { board: parseFen(START_FEN).board, turn: 'r', tool: null, history: [] };
    G.board = G.setup.board; G.turn = 'r'; G.moves = []; G.legal = [];
    sub('摆棋推演');
    renderGamePage();
    const extra = document.getElementById('cxExtra45');
    const pal = (color) => ['K', 'A', 'B', 'N', 'R', 'C', 'P'].map(t => {
      const ch = color === 'r' ? t : t.toLowerCase();
      return `<button class="${color === 'b' ? 'b' : ''}" data-tool="${ch}">${pName(ch)}</button>`;
    }).join('');
    extra.innerHTML = `
      <div style="width:100%">
        <div style="font-size:13px;color:#7b8a99;margin-bottom:2px">点选棋子再点棋盘放置；点已放棋子用橡皮擦除；摆好后点棋盘上的子即可推演走法（服务端校验规则）</div>
        <div class="cx-pal">${pal('r')}</div>
        <div class="cx-pal">${pal('b')}</div>
        <div class="cx-row">
          <button class="cx-btn ghost" data-tool="X">橡皮擦</button>
          <button class="cx-btn ghost" id="cxSetupClear">清空棋盘</button>
          <button class="cx-btn ghost" id="cxSetupReset">标准开局</button>
          <button class="cx-btn ghost" id="cxSetupTurn">行棋方：红</button>
          <button class="cx-btn ghost" id="cxSetupPlay">开始推演</button>
        </div>
        <div id="cxSetupMsg" style="font-size:13px;color:#7b8a99;margin-top:6px"></div>
      </div>`;
    extra.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => {
      G.setup.tool = b.dataset.tool;
      extra.querySelectorAll('[data-tool]').forEach(x => x.classList.toggle('on', x === b));
    }));
    document.getElementById('cxSetupClear').addEventListener('click', () => { G.setup.board = new Array(90).fill(null); G.setup.history = []; G.board = G.setup.board; G.moves = []; renderPieces(); renderMoveList(); });
    document.getElementById('cxSetupReset').addEventListener('click', () => { G.setup.board = parseFen(START_FEN).board; G.setup.history = []; G.board = G.setup.board; G.moves = []; renderPieces(); renderMoveList(); });
    document.getElementById('cxSetupTurn').addEventListener('click', e => {
      G.setup.turn = G.setup.turn === 'r' ? 'b' : 'r'; G.turn = G.setup.turn;
      e.target.textContent = '行棋方：' + (G.setup.turn === 'r' ? '红' : '黑');
      setupRefreshLegal();
    });
    document.getElementById('cxSetupPlay').addEventListener('click', () => {
      const b = G.setup.board;
      if (!b.includes('K') || !b.includes('k')) return toast('棋盘上必须同时有红帅与黑将');
      G.setup.playing = true;
      document.getElementById('cxSetupMsg').textContent = '推演中：' + (G.turn === 'r' ? '红' : '黑') + '方行棋，点选棋子查看合法落点';
      setupRefreshLegal();
    });
    setupRefreshLegal();
  }
  async function setupRefreshLegal() {
    if (!G.setup) return;
    try {
      const fen = boardToFen(G.setup.board, G.setup.turn);
      const d = await api('/api/chess/legal-moves', { method: 'POST', body: { fen } });
      G.legal = d.moves || [];
      G.inCheck = !!(d.status && d.status.inCheck);
      renderPieces();
    } catch { G.legal = []; }
  }
  function setupTap(sq) {
    const S = G.setup;
    if (!S) return;
    const i = sq.r * 9 + sq.c;
    if (S.tool) {
      S.board[i] = S.tool === 'X' ? null : S.tool;
      G.board = S.board; G.moves = G.moves; renderPieces();
      if (S.playing) setupRefreshLegal();
      return;
    }
    if (!S.playing) { document.getElementById('cxSetupMsg').textContent = '先从上方选一个棋子放到棋盘，或点「开始推演」'; return; }
    // 推演走子：与对局页同一套点选逻辑，但 myColor 随行棋方切换
    const p = S.board[i];
    if (G.selected && (sq.r !== G.selected.r || sq.c !== G.selected.c)) {
      const mv = G.legal.find(m => m.from.r === G.selected.r && m.from.c === G.selected.c && m.to.r === sq.r && m.to.c === sq.c);
      if (mv) { setupApplyMove(mv); return; }
    }
    if (p && pColor(p) === S.turn) { G.selected = sq; renderPieces(); }
    else { G.selected = null; renderPieces(); }
  }
  function setupApplyMove(mv) {
    const S = G.setup;
    S.history.push(S.board);
    const played = { from: mv.from, to: mv.to, piece: S.board[mv.from.r * 9 + mv.from.c], captured: S.board[mv.to.r * 9 + mv.to.c] };
    S.board = applyLocal(S.board, mv);
    G.board = S.board;
    G.moves = G.moves.concat([played]);
    G.lastMove = played;
    S.turn = S.turn === 'r' ? 'b' : 'r'; G.turn = S.turn;
    G.selected = null;
    clickSound(!!played.captured);
    renderPieces({ move: played }); renderMoveList();
    setupRefreshLegal();
  }
  function setupUndo() {
    const S = G.setup;
    if (!S || !S.history.length) return toast('没有可撤的步');
    S.board = S.history.pop();
    G.board = S.board;
    G.moves = G.moves.slice(0, -1);
    G.lastMove = G.moves[G.moves.length - 1] || null;
    S.turn = S.turn === 'r' ? 'b' : 'r'; G.turn = S.turn;
    renderPieces(); renderMoveList();
    setupRefreshLegal();
  }
  async function setupVsAi() {
    const S = G.setup;
    if (!S) return;
    if (!S.board.includes('K') || !S.board.includes('k')) return toast('棋盘上必须同时有红帅与黑将');
    try {
      const fen = boardToFen(S.board, S.turn);
      const d = await api('/api/chess/ai-move', { method: 'POST', body: { fen, level: 2 } });
      const mv = { from: d.move.from, to: d.move.to };
      setupApplyMove({ ...mv, captured: d.move.captured });
      toast('AI 已走一步，可继续推演或与其轮流走');
    } catch (e) { toast(uiErrText38(e)); }
  }

  /* ================= 历史与回放 ================= */
  async function showHistory() {
    G.view = 'history'; G.mode = null; stopClock();
    sub('对局历史');
    body().innerHTML = '<div class="cx-card">加载中…</div>';
    try {
      const d = await api('/api/chess/games');
      const modeCn = { ai: '人机', online: '联机', puzzle: '残局' };
      const resCn = g => !g.result ? '进行中' : g.result === 'draw' ? '和棋' : ((g.result === 'red') === (g.red_id === (typeof me !== 'undefined' && me ? me.id : -1)) ? '胜' : '负');
      body().innerHTML = '<div class="cx-card">' + ((d.games || []).length ? d.games.map(g => `
        <div class="cx-list-item">
          <span>${modeCn[g.mode] || g.mode}${g.mode === 'ai' ? ' · ' + ['简单', '普通', '大师', '棋圣'][g.level - 1] : ''}${g.mode === 'puzzle' ? ' #' + g.level : ''} · ${g.movesCount} 步 · ${new Date(g.created_at).toLocaleDateString('zh-CN')} <b>${resCn(g)}</b>${g.result ? ` <span style="color:#7b8a99;font-size:12px">ELO ${g.red_id === (typeof me !== 'undefined' && me ? me.id : -1) ? (g.red_elo_delta >= 0 ? '+' : '') + g.red_elo_delta : (g.black_elo_delta >= 0 ? '+' : '') + g.black_elo_delta}</span>` : ''}</span>
          <button class="cx-btn ghost" data-replay="${g.id}">回放</button>
        </div>`).join('') : '<div style="font-size:14px;color:#7b8a99">还没有对局记录</div>') + '</div>';
      body().querySelectorAll('[data-replay]').forEach(b => b.addEventListener('click', () => openReplay(+b.dataset.replay)));
    } catch (e) { toast(uiErrText38(e)); }
  }
  async function openReplay(id) {
    try {
      const d = await api('/api/chess/games/' + id);
      const start = parseFen(d.game.fen_start);
      G.view = 'game'; G.mode = 'replay'; G.gameId = id; G.roomCode = null; G.puzzle = null;
      G.myColor = 'r'; G.flip = false; G.clocks = null; G.over = false; G.result = null;
      G.replay = { startBoard: start.board, startTurn: start.turn, allMoves: d.game.moves || [], ply: 0, playing: false, speed: 1, timer: null };
      G.moves = [];
      replayApplyPly();
      sub('对局回放');
      renderGamePage();
      renderActions();
      replayInfo();
    } catch (e) { toast(uiErrText38(e)); }
  }
  function replayApplyPly() {
    const R = G.replay;
    let board = R.startBoard;
    for (let i = 0; i < R.ply; i++) board = applyLocal(board, R.allMoves[i]);
    G.board = board;
    G.turn = R.ply % 2 === 0 ? R.startTurn : (R.startTurn === 'r' ? 'b' : 'r');
    G.moves = R.allMoves.slice(0, R.ply);
    G.lastMove = G.moves[G.moves.length - 1] || null;
    G.legal = []; G.selected = null; G.inCheck = false;
  }
  function replayInfo() {
    const el = document.getElementById('cxRpInfo');
    if (el && G.replay) el.textContent = `第 ${G.replay.ply}/${G.replay.allMoves.length} 步`;
    const btn = document.getElementById('cxRpPlay');
    if (btn) btn.textContent = G.replay && G.replay.playing ? '暂停' : '播放';
  }
  function replayStep(d) {
    const R = G.replay;
    if (!R) return;
    R.ply = Math.min(R.allMoves.length, Math.max(0, R.ply + d));
    replayApplyPly(); renderPieces({ move: G.lastMove }); renderMoveList(); replayInfo();
  }
  function replayStartTimer() {
    const R = G.replay;
    R.timer = setInterval(() => {
      if (R.ply >= R.allMoves.length) { replayToggle(); return; }
      replayStep(1);
    }, 1100 / (R.speed || 1));
  }
  function replayStopTimer() { if (G.replay && G.replay.timer) { clearInterval(G.replay.timer); G.replay.timer = null; } }
  function replayToggle() {
    const R = G.replay;
    if (!R) return;
    R.playing = !R.playing;
    if (R.playing) { if (R.ply >= R.allMoves.length) R.ply = 0; replayStartTimer(); }
    else replayStopTimer();
    replayInfo();
  }

  /* ================= 战绩面板 ================= */
  async function showStats() {
    G.view = 'stats'; G.mode = null; stopClock();
    sub('战绩面板');
    body().innerHTML = '<div class="cx-card">加载中…</div>';
    try {
      const d = await api('/api/chess/stats');
      const row = (label, r) => {
        const total = r.wins + r.draws + r.losses;
        return `<div class="cx-list-item"><span>${label}</span><span><b>${r.elo}</b> · ${escH(r.rank.name)} · ${r.wins}胜 ${r.draws}和 ${r.losses}负${total ? ' · 胜率 ' + Math.round(r.wins / total * 100) + '%' : ''}</span></div>`;
      };
      const byMode = {};
      (d.byMode || []).forEach(m => { byMode[m.mode] = m; });
      const capCn = { R: '车', N: '马', C: '炮', P: '兵/卒', B: '象/相', A: '士/仕', K: '将/帅' };
      body().innerHTML = `
      <div class="cx-card">
        ${row('人机 ELO', d.ratings.ai)}
        ${row('联机 ELO', d.ratings.online)}
      </div>
      <div class="cx-card">
        <div style="font-weight:600;margin-bottom:4px">对局量</div>
        ${Object.keys(byMode).length ? Object.entries(byMode).map(([m, v]) => `<div class="cx-list-item"><span>${({ ai: '人机', online: '联机', puzzle: '残局' })[m] || m}</span><span>${v.total} 局${v.unfinished ? '（进行中 ' + v.unfinished + ' 局）' : ''} · ${v.wins} 胜 · 共 ${v.total_moves} 步 · 累计 ${Math.round(v.total_ms / 60000)} 分钟</span></div>`).join('') : '<div style="font-size:14px;color:#7b8a99">暂无已结束对局</div>'}
      </div>
      <div class="cx-card">
        <div style="font-weight:600;margin-bottom:4px">吃子统计（我方累计吃掉）</div>
        <div style="font-size:14px;line-height:1.9">${Object.keys(d.capturedByMe || {}).length ? Object.entries(d.capturedByMe).map(([t, n]) => `${capCn[t] || t} × ${n}`).join('　') : '暂无吃子记录'}</div>
      </div>
      <div class="cx-card">
        <div style="font-weight:600;margin-bottom:4px">段位表</div>
        <div style="font-size:14px;line-height:1.9">${d.ranks.map(r => `${escH(r.name)}（${escH(r.min)}+）`).join(' · ')}</div>
      </div>`;
    } catch (e) { toast(uiErrText38(e)); }
  }
})();
