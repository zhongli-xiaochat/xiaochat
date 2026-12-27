/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.17.0 虚拟股票实时 tick：纯平台虚拟娱乐，不对接真实股市。
// 结算价仍以 market.quote 为准；tick 是围绕结算价的展示微波动（全站同种子同价）。
// v1.17.0 延迟专项：300ms→100ms 一拍；WS 推送改紧凑短键（compact，体积约 -55%）；
// 订阅按 code 哈希分 4 片错峰定时器（每片错开 25ms，避免整站同一毫秒齐发齐算）；
// 同桶结果缓存（同一 100ms 桶内重复取同一标的直接回缓存，jump 不被二次调用清零、也省 CPU）。
// REST /api/stock/live 与 stock:sync 仍回长字段（兼容旧客户端与状态比对），WS 推送带 compact:1 短键，
// 前端 v1165.js 收到后 expand 还原长字段再渲染；旧前端不认识短键时价格字段为空——
// 故 APK/网页须与本文件同版发布（主 agent 集成时注意，报告已注明）。
const market = require('./market');
/* 标的解析走 market.byCode（动态）：后台新增自定义标的（stock_custom 灌入 market）
   旧版只认内置股票表，自定义股订阅后 items 恒空。 */
const byKey = new Proxy({}, { get: (_, k) => market.byCode[k], has: (_, k) => !!market.byCode[k] });
function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; }
const TICK_MS = 5000; /* v1.21.6 消闪静默5秒 */ /* v1.21.3 真机反馈：100ms 跳动卡闪，统一 2.5 秒一拍 diff 推送 */
const SHARDS = 4;
let seq = 0;
const lastByKey = new Map(); // key -> {price, at, state, bucket, item}
function shardOf(key) { return Math.floor(hash(key + ':shard') * SHARDS) % SHARDS; }
function tickOf(key, at) {
  const st = byKey[key]; if (!st) return null;
  const now = at || Date.now();
  const bucket = Math.floor(now / TICK_MS);
  const prev = lastByKey.get(key);
  if (prev && prev.bucket === bucket && prev.item) return prev.item; // 同桶缓存：全站同价且不重算
  const q = market.quote(st, now);
  /* tick 价 = 结算价（market.quote 内含 5 秒三角游走，每桶必动一格）：
     旧版在结算价上叠 ±0.45% 平滑微波动，低价股取整后连续多桶同价（价格停滞），
     且展示价与成交价不一致。现同源同价，5 秒 tick 价格真动（封板/停牌除外）。 */
  const price = q.price_cents;
  const jumpPct = prev && prev.price ? (price - prev.price) / prev.price * 100 : 0;
  const chg = q.prev_close_cents ? (price - q.prev_close_cents) / q.prev_close_cents * 100 : q.change_pct;
  let state = 'flat';
  if (chg >= 7 || jumpPct >= 0.28) state = 'surge';
  else if (chg <= -7 || jumpPct <= -0.28) state = 'plunge';
  else if (jumpPct > 0.03 || (Math.abs(jumpPct) <= 0.03 && chg > 0.3)) state = 'up';
  else if (jumpPct < -0.03 || (Math.abs(jumpPct) <= 0.03 && chg < -0.3)) state = 'down';
  const volBoost = 0.6 + hash(key + ':v' + bucket) * 1.1 + Math.abs(jumpPct) * 2;
  const vol = Math.round(q.vol_shares * volBoost / 100) * 100;
  const heat = Math.min(100, Math.round(Math.abs(chg) * 9 + Math.abs(jumpPct) * 160 + hash(key + ':h' + bucket) * 18));
  const spread = Math.max(1, Math.round(price * 0.0006));
  const bigBuy = hash(key + ':bb' + bucket) > 0.93, bigSell = hash(key + ':bs' + bucket) > 0.93;
  const item = {
    key, code: st.code, name: st.name, market: st.market, sector: st.sector,
    price_cents: price, base_cents: q.price_cents, prev_close_cents: q.prev_close_cents,
    change_pct: Math.round(chg * 100) / 100, jump_pct: Math.round(jumpPct * 1000) / 1000,
    state, vol_shares: vol, heat,
    bid_cents: price - spread, ask_cents: price + spread,
    bid_qty: Math.round((200 + hash(key + ':bq' + bucket) * 4800) / 100) * 100,
    ask_qty: Math.round((200 + hash(key + ':aq' + bucket) * 4800) / 100) * 100,
    big: bigBuy ? 'buy' : bigSell ? 'sell' : '',
    suspended: !!q.suspended, limit_up: !!q.limit_up, limit_down: !!q.limit_down,
    limit_note: q.limit_note || '', at: now,
  };
  lastByKey.set(key, { price, at: now, state, bucket, item });
  if (lastByKey.size > 6000) lastByKey.clear();
  return item;
}
function ticksFor(keys, at) {
  const out = [];
  for (const k of keys) { const t = tickOf(k, at); if (t) out.push(t); }
  return out;
}
/* REST/订阅快照：seq 每次递增（与 WS 分片推送同一 seq 空间，前端按 seq 丢旧包不误杀），
   items 恒非空——未传/全无效 keys 时回默认 A 股前 20 只，禁止空 items 让前端以为行情死了。 */
function snapshot(keys, at) {
  const now = at || Date.now();
  let valid = [...new Set((Array.isArray(keys) ? keys : []).filter(k => byKey[k]))].slice(0, 200);
  if (!valid.length) valid = market.STOCKS.filter(s => s.market === 'A').slice(0, 20).map(s => s.market + ':' + s.code);
  seq++;
  return { seq, at: now, tick_ms: TICK_MS, snapshot: true, items: ticksFor(valid, now) };
}
/* 紧凑短键：只带每拍会变的字段；name/market/sector/code 客户端已有（key 可拆），不重复下发。
 * k=key p=price_cents b=base_cents pc=prev_close_cents c=change_pct j=jump_pct s=state
 * v=vol_shares h=heat bd=bid_cents ak=ask_cents bq=bid_qty aq=ask_qty g=big(1买/-1卖/0无) u=suspended
 * at 不逐条带（信封 at 统一），big/suspended 为空时省略字段。 */
const STATE_CODE = { up: 1, down: -1, flat: 0, surge: 2, plunge: -2 };
const CODE_STATE = { 1: 'up', '-1': 'down', 0: 'flat', 2: 'surge', '-2': 'plunge' };
function compact(t) {
  const o = {
    k: t.key, p: t.price_cents, b: t.base_cents, pc: t.prev_close_cents,
    c: t.change_pct, j: t.jump_pct, s: STATE_CODE[t.state] ?? 0,
    v: t.vol_shares, h: t.heat, bd: t.bid_cents, ak: t.ask_cents, bq: t.bid_qty, aq: t.ask_qty,
  };
  if (t.big) o.g = t.big === 'buy' ? 1 : -1;
  if (t.suspended) o.u = 1;
  if (t.limit_up) o.lu = 1; // 涨停封板标记（前端行内提示）
  if (t.limit_down) o.ld = 1;
  return o;
}
function expand(o, at) { // 服务端自测/对照用；前端 v1165.js 有同口径实现
  const st = byKey[o.k] || {};
  return {
    key: o.k, code: st.code || '', name: st.name || o.k, market: st.market || '', sector: st.sector || '',
    price_cents: o.p, base_cents: o.b, prev_close_cents: o.pc,
    change_pct: o.c, jump_pct: o.j, state: CODE_STATE[o.s] || 'flat',
    vol_shares: o.v, heat: o.h, bid_cents: o.bd, ask_cents: o.ak,
    bid_qty: o.bq, ask_qty: o.aq, big: o.g === 1 ? 'buy' : o.g === -1 ? 'sell' : '',
    suspended: !!o.u, limit_up: !!o.lu, limit_down: !!o.ld,
    limit_note: o.lu ? '已涨停封板，买不进' : o.ld ? '已跌停封板，卖不出' : '', at: at || Date.now(),
  };
}
// Socket.IO 订阅推送：每 socket 一份订阅集；按 key 哈希分片、错峰 25ms 轮转，
// 每只标的仍是 100ms 一拍，但整站计算/发送摊到 4 个时刻，单拍峰值约降为 1/4。无人订阅不跑。
const subs = new Map(); // socket -> Set(keys)
const shardTimers = new Array(SHARDS).fill(null);
function runShard(shard) {
  if (!subs.size) { stopTimers(); return; }
  const now = Date.now(); seq++;
  const union = new Set();
  for (const set of subs.values()) for (const k of set) if (shardOf(k) === shard) union.add(k);
  if (!union.size) return;
  const all = {}; const keys=[...union].slice(0, 800);
  // v1.17.1 分片让路：大订阅集分片计算，片间让事件循环先处理请求/WS
  const { runChunked } = require('./perf1171');
  runChunked(keys, k => { const t=tickOf(k, now); if(t) all[k]=compact(t); }, 4).then(() => {
  for (const [socket, set] of subs) {
    const items = [];
    for (const k of set) if (all[k]) items.push(all[k]);
    if (items.length) socket.emit('stock:tick', { seq, at: now, tick_ms: TICK_MS, compact: 1, shard, items });
  } });
}
function stopTimers() {
  shardTimers.forEach((t, i) => { if (t) { clearInterval(t); shardTimers[i] = null; } });
}
function ensureTimer() {
  if (shardTimers.some(Boolean)) return;
  for (let s = 0; s < SHARDS; s++) {
    const start = () => {
      shardTimers[s] = setInterval(() => runShard(s), TICK_MS);
      if (shardTimers[s].unref) shardTimers[s].unref();
      runShard(s);
    };
    if (s === 0) start();
    else { const t = setTimeout(start, s * (TICK_MS / SHARDS)); if (t.unref) t.unref(); shardTimers[s] = t; }
  }
}
function attach(socket) {
  socket.on('stock:subscribe', (d, ack) => {
    const keys = (Array.isArray(d && d.keys) ? d.keys : []).filter(k => byKey[k]).slice(0, 200);
    subs.set(socket, new Set(keys)); ensureTimer();
    const now = Date.now();
    const snap = snapshot(keys, now);
    const items = snap.items.map(compact);
    socket.emit('stock:tick', { seq: snap.seq, at: now, tick_ms: TICK_MS, compact: 1, snapshot: true, items });
    if (typeof ack === 'function') ack({ ok: true, count: keys.length, seq });
  });
  socket.on('stock:unsubscribe', () => { subs.delete(socket); if (!subs.size) stopTimers(); });
  socket.on('stock:sync', (d, ack) => { // 状态比对校验：回长字段快照（兼容旧客户端校准口径）
    const keys = (Array.isArray(d && d.keys) ? d.keys : [...(subs.get(socket) || [])]).filter(k => byKey[k]).slice(0, 200);
    const snap = snapshot(keys);
    if (typeof ack === 'function') ack({ ok: true, seq: snap.seq, at: snap.at, tick_ms: TICK_MS, items: snap.items });
    else socket.emit('stock:tick', snap);
  });
  socket.on('disconnect', () => { subs.delete(socket); if (!subs.size) stopTimers(); });
}
module.exports = { tickOf, ticksFor, snapshot, attach, compact, expand, shardOf, TICK_MS, SHARDS, byKey, get seq() { return seq; } };
