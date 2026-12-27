/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 行情引擎（服务端统一生成，全站同价，客户端改不了）：
// 价格 = 基准价 × 多周期正弦趋势 × 周种子噪声 × 板块情绪 × 管理员参数（单股/板块漂移、涨跌停）
// 周期性：日/周/月三层周期叠加；公平性：同一时刻所有人看到同一价格，公式对所有人一致；
// 每周种子轮换（weekSeed 随 ISO 周变化），走势每周都不一样。
const db = require('../db');
const STOCKS = require('../data/stocks');
const byCode = {}; STOCKS.forEach(s => { byCode[s.market + ':' + s.code] = s; });
function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; }
/* (v1.16 性能) 预编译语句复用 + 单股相位缓存。旧实现每次 quote() 里
   biasOf/setting 被调用约 16 次、每次 db.prepare 现编译 SQL；股票池 5300 只，
   榜单排序要全池报价 = 约 11 万次 prepare+查询，单请求阻塞事件循环约 2.7 秒
   （连带拖慢聊天 WS）。改法不改变任何价格公式与控盘语义：bias/setting 仍
   每次实时查库（后台改控盘立即生效），只是语句预编译、bias 合并为一条
   IN 查询、同一 quote 内 bias/涨跌停只算一次、与时间无关的相位哈希缓存。 */
let _settingStmt = null, _biasStmt = null;
function setting(key, def) {
  if (!_settingStmt) _settingStmt = db.prepare('SELECT value FROM site_settings WHERE key=?');
  const r = _settingStmt.get(key); const n = r ? Number(r.value) : NaN;
  return Number.isFinite(n) ? n : def;
}
const DAY = 86400000;
function weekSeed(at) { const d = new Date(at || Date.now()); const onejan = new Date(d.getFullYear(), 0, 1); return d.getFullYear() * 100 + Math.ceil((((d - onejan) / DAY) + onejan.getDay() + 1) / 7); }
function biasOf(stock) {
  if (!_biasStmt) _biasStmt = db.prepare('SELECT * FROM stock_bias WHERE code IN (?,?)');
  const exact = stock.market + ':' + stock.code, sector = 'SECTOR:' + stock.sector;
  const rows = _biasStmt.all(exact, sector);
  for (const r of rows) if (r.code === exact) return r; // 个股控盘优先于板块（同旧口径）
  return rows[0] || null;
}
function boardLimitPct(stock) {
  if (!stock || stock.market !== 'A') return 30;
  if (/ST/i.test(stock.name || '')) return 5;
  const c = String(stock.code || '');
  if (/^(300|301|688|689)/.test(c)) return 20;
  if (/^(920|43|83|87|88)/.test(c)) return 30;
  return 10;
}
function limitPctOf(stock, biasHint) {
  const board = boardLimitPct(stock);
  const b = biasHint !== undefined ? biasHint : biasOf(stock);
  /* v1.23.13 涨跌停按板块封顶：后台/个股设置只能收紧不能放宽（旧库 stock_limit_pct=100 导致茅台+12%） */
  if (b && b.limit_pct > 0) return Math.min(board, b.limit_pct);
  let s = setting('stock_limit_pct', board); if(s>30)s=10; /* v1.23.41 涨跌停存量100%自动按10%生效，风控打开 */
  return Math.min(board, s > 0 ? s : board);
}
/* 与时间无关的相位（p1/p2/p3/板块情绪）按股缓存，上限随股票池规模封顶 */
const _phaseCache = new Map();
function phasesOf(stock) {
  const key = stock.market + ':' + stock.code;
  let ph = _phaseCache.get(key);
  if (!ph) {
    if (_phaseCache.size > 8000) _phaseCache.clear();
    ph = {
      ph1: hash(key + ':p1') * 6.28, ph2: hash(key + ':p2') * 6.28, ph3: hash(key + ':p3') * 6.28,
      sector: hash('sector:' + stock.sector) * 6.28,
    };
    _phaseCache.set(key, ph);
  }
  return ph;
}
// 某时刻的价格（分）：纯函数，同参数同结果
// (27) 控盘模式（stock_bias.mode，全站同价、只对整只股/整板块生效）：
//   fixed   —— 管理员指定价/横盘冻结：任意时刻都返回 fixed_cents
//   suspend —— 停牌：冻结在停牌生效时刻（bias.since）的无控盘价格
let _priceAtBusy = false;
function priceAt(stock, at, biasHint) {
  const t = at || Date.now();
  const b = biasHint !== undefined ? biasHint : biasOf(stock);
  if (b && !_priceAtBusy) {
    if (b.mode === 'fixed' && b.fixed_cents > 0) return b.fixed_cents;
    if (b.mode === 'suspend') {
      _priceAtBusy = true;
      try { return priceAtInner(stock, b.since || t, b); } finally { _priceAtBusy = false; }
    }
  }
  return priceAtInner(stock, t, b);
}
function priceAtInner(stock, at, biasHint) {
  const t = at || Date.now();
  const seedBase = stock.market + ':' + stock.code;
  const { ph1, ph2, ph3, sector: sectorPh } = phasesOf(stock);
  const wk = weekSeed(t);
  const wph = hash(seedBase + ':w' + wk) * 6.28;
  const dayIdx = Math.floor(t / DAY);
  const noise = (hash(seedBase + ':d' + dayIdx + ':w' + wk) - 0.5) * 0.06 + (hash(seedBase + ':h' + Math.floor(t / 3600000) + ':w' + wk) - 0.5) * 0.015;
  const trend = 0.16 * Math.sin(t / (6.5 * DAY) * 6.28 + ph1) + 0.10 * Math.sin(t / (27 * DAY) * 6.28 + ph2) + 0.05 * Math.sin(t / (2.3 * DAY) * 6.28 + ph3) + 0.06 * Math.sin(ph1 + wph);
  const sectorMood = 0.05 * Math.sin(t / (9 * DAY) * 6.28 + sectorPh);
  let mult = (1 + trend + sectorMood + noise);
  /* (27) 行情调度：全站振幅系数（后台「行情调度」可调，默认 100% 不改变既有走势） */
  const ampPct = setting('stock_amp_pct', 100);
  if (ampPct !== 100) mult = 1 + (mult - 1) * (ampPct / 100);
  const b = biasHint !== undefined ? biasHint : biasOf(stock);
  if (b && b.drift_bp) {
    const days = Math.max(0, (t - (b.since || t)) / DAY);
    mult *= Math.pow(1 + b.drift_bp / 10000, Math.min(days, 30));
  }
  // 涨跌停：相对昨收的单日涨幅封顶
  const prevClose = priceRawNoLimit(stock, t - (t % DAY) - 1, mult);
  let price = Math.max(10, Math.round(stock.base_cents * mult));
  const lim = limitPctOf(stock, b) / 100;
  let sealed = 0; // 1=涨停封板 -1=跌停封板（封板价不动，见下方游走）
  if (prevClose > 0 && lim > 0) {
    /* v1.23.13 软钳制：原始振幅过大时硬钳制会让大量股票封涨跌停；tanh 压缩偏差，
       涨跌分布落在涨跌停内、价格仍单调跟随趋势。
       封板吸附：软钳制渐近线只有 lim*0.995，旧口径涨幅永远够不到涨停阈值、
       limit_up 全池恒假（实测 0/5300）。现软钳制涨幅进入涨停价 0.1 个百分点内
       即吸附到精确涨停价封板（强漂移/控盘可达，正常分布 max≈93% 涨停幅不受影响），
       limit_up 标记与封板提示才真实置位；跌停同理。 */
    const dev = price / prevClose - 1;
    let capped = lim * Math.tanh(dev / lim) * 0.995;
    if (capped >= lim - 0.001) { capped = lim; sealed = 1; }
    else if (capped <= -lim + 0.001) { capped = -lim; sealed = -1; }
    price = Math.max(10, Math.round(prevClose * (1 + capped)));
  }
  /* 5 秒价格游走（三角波）：旧微噪声 ±0.15% 经软钳制压缩+取整后低价股整分钟不动
     （实测 A:000001 连续 6 桶同价），实时行情像死盘。现每 5 秒桶必走一格：
     格长 = max(1 分, 基准价 0.08%)，方向每 6~11 桶翻转（个股相位哈希错开），
     相邻桶价差恒为一格（封板/停牌/固定价除外，fixed/suspend 在 priceAt 外层绕过）。
     确定性纯函数：同股同桶全站同价，报价/K线/分时/live 同走 priceAt 同源；
     游走后硬钳回涨跌停带内，不破板。 */
  if (!sealed) {
    const bucket = Math.floor(t / 5000);
    const half = 6 + Math.floor(hash(seedBase + ':walkHalf') * 6); // 单向 6~11 桶（30~55 秒）
    const phase = Math.floor(hash(seedBase + ':walkPhase') * half * 2);
    const pos = (((bucket + phase) % (half * 2)) + half * 2) % (half * 2);
    const tri = pos < half ? pos : half * 2 - pos; // 0..half..0，相邻恒差 1
    const unit = Math.max(1, Math.round(stock.base_cents * 0.0008));
    price += (tri - Math.floor(half / 2)) * unit;
    if (prevClose > 0 && lim > 0) {
      price = Math.min(Math.round(prevClose * (1 + lim)), Math.max(Math.round(prevClose * (1 - lim)), price));
    }
    price = Math.max(10, price);
  }
  return price;
}
function priceRawNoLimit(stock, at, multHint) {
  const t = at;
  const seedBase = stock.market + ':' + stock.code;
  const { ph1, ph2, ph3, sector: sectorPh } = phasesOf(stock);
  const wk = weekSeed(t);
  const wph = hash(seedBase + ':w' + wk) * 6.28;
  const dayIdx = Math.floor(t / DAY);
  const noise = (hash(seedBase + ':d' + dayIdx + ':w' + wk) - 0.5) * 0.06;
  const trend = 0.16 * Math.sin(t / (6.5 * DAY) * 6.28 + ph1) + 0.10 * Math.sin(t / (27 * DAY) * 6.28 + ph2) + 0.05 * Math.sin(t / (2.3 * DAY) * 6.28 + ph3) + 0.06 * Math.sin(ph1 + wph);
  const sectorMood = 0.05 * Math.sin(t / (9 * DAY) * 6.28 + sectorPh);
  return Math.max(10, Math.round(stock.base_cents * (multHint != null ? (1 + trend + sectorMood + noise) * 1 : (1 + trend + sectorMood + noise))));
}
/* 成交量 = 引擎量（日内进度累加）+ 今日用户真实成交量累加。
   引擎量：全天总量按日哈希确定性生成，再按日内已流逝比例释放（5% 开盘基数起步），
   同日内单调不减、跨日重置——旧版全天恒定一个数，看不到任何成交痕迹。
   用户量：stock_trades 今日 buy/sell/liquidate/short_open/short_close/ipo + 机器人成交
   按 code_key 汇总，5 秒缓存 Map（全池 5300 只报价只打一次库）；成交落库方调
   bumpUserVol() 立即失效，买入后下一次报价即可见增加。站内模拟口径不变。 */
let _userVolCache = { at: 0, dayStart: 0, map: null };
function bumpUserVol() { _userVolCache.at = 0; }
function userVolMap(dayStart) {
  const now = Date.now();
  if (_userVolCache.map && _userVolCache.dayStart === dayStart && now - _userVolCache.at < 5000) return _userVolCache.map;
  const map = new Map();
  try {
    const rows = db.prepare(`SELECT code_key, COALESCE(SUM(shares),0) s FROM stock_trades
      WHERE created_at>=? AND shares>0 AND side IN ('buy','sell','liquidate','short_open','short_close','ipo')
      GROUP BY code_key`).all(dayStart);
    for (const r of rows) map.set(r.code_key, (map.get(r.code_key) || 0) + r.s);
  } catch {}
  try {
    const rows = db.prepare(`SELECT code_key, COALESCE(SUM(shares),0) s FROM stock_bot_trades
      WHERE created_at>=? AND shares>0 GROUP BY code_key`).all(dayStart);
    for (const r of rows) map.set(r.code_key, (map.get(r.code_key) || 0) + r.s);
  } catch {}
  _userVolCache = { at: now, dayStart, map };
  return map;
}
function turnoverProxy(stock, priceCents, at) {
  const t = at || Date.now();
  const dayStart = t - (t % DAY);
  const fullDay = 200000 + Math.floor(hash(stock.market + ':' + stock.code + ':vol' + dayStart) * 800000);
  const progress = Math.min(1, Math.max(0, (t - dayStart) / DAY));
  const engineVol = Math.round(fullDay * (0.05 + 0.95 * progress));
  const key = stock.market === 'GOLD' ? 'GOLD' : stock.market + ':' + stock.code;
  const userVol = userVolMap(dayStart).get(key) || 0;
  const vol = engineVol + userVol;
  return { vol_shares: vol, engine_vol_shares: engineVol, user_vol_shares: userVol,
    turnover_cents: vol * (priceCents || stock.base_cents) };
}
function quote(stock, at) {
  const t = at || Date.now();
  const b = biasOf(stock); // (v1.16) 本次报价只查一次控盘，内部全程复用（结果与旧版逐字段一致）
  const price = priceAt(stock, t, b);
  const dayStart = t - (t % DAY);
  // (27) 指定价/横盘冻结：昨收同为固定价，涨跌幅归零（否则会出现「价格被钉住但涨跌幅乱跳」的假信号）
  const prevClose = (b && b.mode === 'fixed' && b.fixed_cents > 0) ? price : priceRawNoLimit(stock, dayStart - 1);
  const open = priceAt(stock, dayStart + 3600000, b);
  const change = prevClose ? (price - prevClose) / prevClose * 100 : 0;
  const tp = turnoverProxy(stock, price, t);
  const limPct = limitPctOf(stock, b);
  return { code: stock.code, name: stock.name, market: stock.market, sector: stock.sector, real: stock.real,
    price_cents: price, prev_close_cents: prevClose, open_cents: open, change_pct: Math.round(change * 100) / 100,
    vol_shares: tp.vol_shares, engine_vol_shares: tp.engine_vol_shares, user_vol_shares: tp.user_vol_shares,
    turnover_cents: tp.turnover_cents,
    suspended: !!(b && b.mode === 'suspend'), control_mode: b && b.mode ? b.mode : '',
    /* 涨停标记：封板吸附后价格=涨停价（取整误差可达 0.04 个百分点），阈值放宽 0.05 容忍取整；
       正常分布涨幅 max≈93% 涨停幅，不会误标。limit_*_price_cents 供前端封板提示。 */
    limit_pct: limPct, limit_up: change >= limPct - 0.05, limit_down: change <= -limPct + 0.05,
    limit_up_price_cents: prevClose > 0 ? Math.round(prevClose * (1 + limPct / 100)) : 0,
    limit_down_price_cents: prevClose > 0 ? Math.round(prevClose * (1 - limPct / 100)) : 0,
    limit_note: change >= limPct - 0.05 ? '已涨停封板，买不进' : change <= -limPct + 0.05 ? '已跌停封板，卖不出' : '' };
}
/* 真 K 线（多周期）：OHLC 全部由引擎 priceAt 在周期内采样聚合——与实时报价同一函数、同一参数，
   不画假图：每根蜡烛的 open=周期起点价、close=周期终点价、high/low=周期内采样极值。
   成交量为引擎派生量：由该周期价格波动幅度与代码哈希确定性生成（同参数同结果、全站一致），
   不是真实成交量（站内撮合量另见 stock_trades），前端标注「引擎量」。 */
const TF_MS = { '5m': 300000, '15m': 900000, '60m': 3600000, 'day': DAY, 'week': 7 * DAY, 'month': 30 * DAY };
function candlesTF(stock, tf, count) {
  const step = TF_MS[tf] || TF_MS.day;
  const n = Math.max(10, Math.min(240, Math.floor(count || 60)));
  const now = Date.now();
  const curStart = now - (now % step);
  const samplesPer = step >= DAY ? 10 : 8;
  const bias = biasOf(stock); // (v1.16) 整条 K 线共用一次控盘查询
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const b0 = curStart - i * step;
    // 当前未走完的周期：close 只能取当前时刻价、采样不得越过当前时刻——此前 close 取周期终点
    // （日 K 即当天 23:59:59 的未来价），与实时报价可差出逾一个涨跌停，K 线末价与现价对不上。
    const end = i === 0 ? now : b0 + step - 1000;
    let open = 0, close = 0, high = -Infinity, low = Infinity;
    for (let sIdx = 0; sIdx < samplesPer; sIdx++) {
      const at = b0 + Math.floor(step * sIdx / samplesPer);
      if (at > end) break;
      const p = priceAt(stock, at, bias);
      if (sIdx === 0) open = p;
      if (p > high) high = p;
      if (p < low) low = p;
    }
    close = priceAt(stock, end, bias);
    if (close > high) high = close;
    if (close < low) low = close;
    const swing = (high - low) / Math.max(1, low);
    const volBase = 200000 + Math.floor(hash(stock.market + ':' + stock.code + ':vol' + b0) * 800000);
    const vol = Math.round(volBase * (0.35 + Math.min(3, swing * 60)));
    out.push({ t: b0, open, close, high, low, vol });
  }
  // 均线（收盘价滑动平均，含更早的历史点补齐，避免首根缺线）
  const closes = [];
  const warm = 20;
  for (let i = n - 1 + warm; i >= n; i--) closes.push(priceAt(stock, curStart - i * step + step - 1000, bias));
  closes.reverse();
  out.forEach(c => closes.push(c.close));
  const ma = k => {
    const res = [];
    for (let i = 0; i < out.length; i++) {
      const from = i + warm - k + 1;
      if (from < 0) { res.push(null); continue; }
      let s = 0; for (let j = from; j <= i + warm; j++) s += closes[j];
      res.push(Math.round(s / k));
    }
    return res;
  };
  const ma5 = ma(5), ma10 = ma(10), ma20 = ma(20);
  out.forEach((c, i) => { c.ma5 = ma5[i]; c.ma10 = ma10[i]; c.ma20 = ma20[i]; });
  return out;
}
/* (21) 大盘指数：由站内 A 股股票池按基准价加权合成（上证=沪市 6/9 开头、深证=深市 0/2 开头、创业板=3 开头），
   与个股同一引擎、同一时刻全站一致；锚点为各指数基准点位，当日涨跌 = 池内加权涨跌幅。抽样步长固定，结果确定性。 */
let _idxCache = { at: 0, data: null };
function indices() {
  const now = Date.now();
  if (_idxCache.data && now - _idxCache.at < 5000) return _idxCache.data;
  const defs = [
    { key: 'sh', name: '上证指数', anchor: 3200, pick: s => s.market === 'A' && /^[69]/.test(s.code) },
    { key: 'sz', name: '深证成指', anchor: 10500, pick: s => s.market === 'A' && /^[02]/.test(s.code) },
    { key: 'cy', name: '创业板指', anchor: 2100, pick: s => s.market === 'A' && /^3/.test(s.code) },
  ];
  const raw = defs.map(d => {
    const pool = STOCKS.filter(d.pick);
    const stride = Math.max(1, Math.floor(pool.length / 200));
    let wSum = 0, wcSum = 0, up = 0, down = 0;
    for (let i = 0; i < pool.length; i += stride) {
      const q = quote(pool[i]);
      const w = pool[i].base_cents || 100;
      wSum += w; wcSum += w * q.change_pct;
      if (q.change_pct > 0) up++; else if (q.change_pct < 0) down++;
    }
    return { ...d, rawChg: wSum ? wcSum / wSum : 0, up, down };
  });
  /* v1.23.13 指数同源联动：共同市场因子占主导，创业板(深市子集)与深证不背离；钳制±3% */
  const common = raw.reduce((s, d) => s + d.rawChg, 0) / raw.length;
  const data = raw.map(d => {
    let chg = Math.max(-3, Math.min(3, common * 0.7 + d.rawChg * 0.3));
    const level = Math.round(d.anchor * (1 + chg / 100) * 100) / 100;
    return { key: d.key, name: d.name, level, change_pct: Math.round(chg * 100) / 100, change_pts: Math.round((level - d.anchor) * 100) / 100, up: d.up, down: d.down, limit_pct: 3, note: '站内模拟指数 · 由站内股票池加权合成' };
  });
  _idxCache = { at: now, data };
  return data;
}
/* (21) 五档盘口（模拟）：由当前价与代码哈希按 30 秒时间桶确定性生成——同一时刻所有用户看到同一盘口，
   不是真实撮合队列，个股页已标注「模拟盘口」。 */
function book(stock) {
  const q = quote(stock);
  const bucket = Math.floor(Date.now() / 30000);
  const tick = Math.max(1, Math.round(q.price_cents * 0.001));
  const seed = stock.market + ':' + stock.code + ':book:' + bucket;
  const qty = tag => 100 * (1 + Math.floor(hash(seed + ':' + tag) * 900));
  const asks = [], bids = [];
  for (let i = 5; i >= 1; i--) asks.push({ price_cents: q.price_cents + tick * i, qty_shares: qty('a' + i) });
  for (let i = 1; i <= 5; i++) bids.push({ price_cents: Math.max(1, q.price_cents - tick * i), qty_shares: qty('b' + i) });
  return { price_cents: q.price_cents, tick_cents: tick, asks, bids, at: bucket * 30000 };
}
/* (21) 分时：今日自 00:00 起每分钟引擎价采样（点数上限 240，超出自动加大步长）+ 均价线（累计均值） */
function intraday(stock) {
  const now = Date.now();
  const dayStart = now - (now % DAY);
  const totalMin = Math.max(1, Math.floor((now - dayStart) / 60000));
  const stepMin = Math.max(1, Math.ceil(totalMin / 240));
  const points = [];
  const bias = biasOf(stock);
  let sum = 0;
  for (let m = 0; m <= totalMin; m += stepMin) {
    const at = dayStart + m * 60000;
    const p = priceAt(stock, at, bias);
    sum += p;
    points.push({ t: at, price: p, avg: Math.round(sum / (points.length + 1)) });
  }
  const last = priceAt(stock, now, bias);
  points.push({ t: now, price: last, avg: points.length ? points[points.length - 1].avg : last });
  return { points, prev_close_cents: priceRawNoLimit(stock, dayStart - 1) };
}
function candles(stock, days) {
  const bias = biasOf(stock);
  const out = [];
  const now = Date.now();
  const dayStart = now - (now % DAY);
  for (let i = (days || 30) - 1; i >= 0; i--) {
    const d0 = dayStart - i * DAY;
    const open = priceAt(stock, d0 + 3600000, bias);
    const close = priceAt(stock, d0 + DAY - 60000, bias);
    const high = Math.max(open, close, priceAt(stock, d0 + 5 * 3600000, bias), priceAt(stock, d0 + 9 * 3600000, bias));
    const low = Math.min(open, close, priceAt(stock, d0 + 3 * 3600000, bias), priceAt(stock, d0 + 11 * 3600000, bias));
    out.push({ date: new Date(d0).toISOString().slice(0, 10), open, close, high, low });
  }
  return out;
}
/* (27) 后台新增/导入的自定义标的（stock_custom 表在 stock2.js 启动时灌入）：并入同一引擎，全站同价 */
function addCustomStock(s) {
  const key = s.market + ':' + s.code;
  if (byCode[key]) return byCode[key];
  const st = { code: String(s.code), name: String(s.name), market: String(s.market), sector: String(s.sector || '科技'), base_cents: Math.max(10, Math.floor(Number(s.base_cents) || 1000)), real: 0, custom: 1 };
  STOCKS.push(st); byCode[key] = st;
  return st;
}
module.exports = { STOCKS, byCode, quote, candles, candlesTF, priceAt, weekSeed, limitPctOf, boardLimitPct, setting, indices, book, intraday, turnoverProxy, addCustomStock, bumpUserVol };
