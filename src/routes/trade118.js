/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.18 统一模拟交易引擎：股票/ETF/可转债/期货/外汇/模拟加密，纯虚拟娱乐。
   v1.18.1 后端补齐（不改版本号）：AMM LP/无常损失、IEO 抽签、永续资金费率(8h)、
   集合竞价队列、玩家对手盘撮合、期权组合、追踪止盈、冰山委托、逐仓/全仓、
   T+1/T+0、涨跌停封单、期货交割移仓、十档盘口、K线多周期+指标。全部纯虚拟模拟。
   红线：不接真实资金/真实币/真实交易所，不能提现到外部；后台可设发行量/价格/涨跌。
   资金：钱包(站内币) <-> 交易账户，入金验支付密码；全部事务+流水+幂等。 */
const express = require('express');
const { wrapResult, unwrapResult, idemMiddleware } = require('../utils/idempotency1289');
const db = require('../db');
const { parseBigIntValue: parseBig1295, clampSafeNumber: clampSafe1295, bigIntText: bigText1295 } = require('../utils/bigint1295');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const market = require('../utils/market');
const T = require('../utils/stock-trade');
const { adminAuth, hasPerm } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');

db.exec(`
CREATE TABLE IF NOT EXISTS t118_inst(code TEXT PRIMARY KEY, market TEXT, name TEXT, price REAL, prev_close REAL,
 supply REAL DEFAULT 100000000, vol_bp INTEGER DEFAULT 60, lev_max INTEGER DEFAULT 5, fee_bp INTEGER DEFAULT 5,
 enabled INTEGER DEFAULT 1, halted INTEGER DEFAULT 0, color TEXT DEFAULT '#334155', updated_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_acc(user_id INTEGER PRIMARY KEY, cash_cents INTEGER DEFAULT 0, frozen_cents INTEGER DEFAULT 0, opened_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_pos(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, code TEXT, side TEXT,
 qty REAL, entry REAL, lev INTEGER DEFAULT 1, margin_cents INTEGER, tp REAL DEFAULT 0, sl REAL DEFAULT 0,
 kind TEXT DEFAULT 'spot', strike REAL DEFAULT 0, expiry INTEGER DEFAULT 0, status TEXT DEFAULT 'open', created_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_orders(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, code TEXT, side TEXT,
 type TEXT, price REAL, qty REAL, lev INTEGER DEFAULT 1, status TEXT DEFAULT 'pending', created_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, type TEXT,
 amount_cents INTEGER, balance_after INTEGER, code TEXT DEFAULT '', note TEXT DEFAULT '', created_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_ann(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, body TEXT DEFAULT '', created_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_stake(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, code TEXT, qty REAL,
 apy_bp INTEGER, unlock_at INTEGER, status TEXT DEFAULT 'locked', created_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_idem(user_id INTEGER, k TEXT, result TEXT, PRIMARY KEY(user_id,k));
CREATE INDEX IF NOT EXISTS idx_t118_pos ON t118_pos(user_id,status);
CREATE INDEX IF NOT EXISTS idx_t118_led ON t118_ledger(user_id,id);
`);
/* v1.18.1 兼容迁移：旧库加列（幂等）+ 新表；不改旧表语义 */
const addCol1181 = (t, c, def) => { try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`).run(); } catch {} };
[['t118_inst','board',"TEXT DEFAULT ''"],['t118_inst','contract_month',"TEXT DEFAULT ''"],
 ['t118_inst','expiry','INTEGER DEFAULT 0'],['t118_inst','t_plus','INTEGER DEFAULT -1'],
 ['t118_inst','limit_pct','REAL DEFAULT -1'],
 ['t118_pos','margin_mode',"TEXT DEFAULT 'isolated'"],['t118_pos','peak_price','REAL DEFAULT 0'],
 ['t118_pos','trail_pct','REAL DEFAULT 0'],['t118_pos','combo_id',"TEXT DEFAULT ''"],
 ['t118_pos','premium_cents','INTEGER DEFAULT 0'],['t118_pos','contract_month',"TEXT DEFAULT ''"],
 ['t118_pos','funding_last_at','INTEGER DEFAULT 0'],['t118_pos','available_at','INTEGER DEFAULT 0'],
 ['t118_pos','strategy',"TEXT DEFAULT ''"],
 ['t118_orders','filled_qty','REAL DEFAULT 0'],['t118_orders','frozen_cents','INTEGER DEFAULT 0'],
 ['t118_orders','display_qty','REAL DEFAULT 0'],['t118_orders','display_remaining','REAL DEFAULT 0'],
 ['t118_orders','iceberg','INTEGER DEFAULT 0'],['t118_orders','auction','INTEGER DEFAULT 0'],
 ['t118_orders','match_mode',"TEXT DEFAULT 'legacy'"],['t118_orders','margin_mode',"TEXT DEFAULT 'isolated'"],
 ['t118_orders','trail_pct','REAL DEFAULT 0'],['t118_orders','queue_at','INTEGER DEFAULT 0'],
 ['t118_orders','sealed','INTEGER DEFAULT 0'],['t118_orders','kind',"TEXT DEFAULT 'spot'"],
 ['t118_pos','borrow_qty','REAL DEFAULT 0'],['t118_pos','trail_activation','REAL DEFAULT 0'],
 ['t118_pos','pair_id',"TEXT DEFAULT ''"],['t118_pos','pair_peer_id','INTEGER DEFAULT 0'],
 ['t118_orders','borrow_qty','REAL DEFAULT 0'],['t118_orders','trail_activation','REAL DEFAULT 0'],
 ['t118_stake','principal_cents','INTEGER DEFAULT 0'],['t118_acc','debt_cents','INTEGER DEFAULT 0'],
 ['t118_acc','rank_public','INTEGER DEFAULT 0'], /* 排行榜是否公开现金精确值，默认关（脱敏区间） */
].forEach(([t,c,d]) => addCol1181(t,c,d));
addCol1181('t118_pool','acc_fee_per_lp','REAL DEFAULT 0');
addCol1181('t118_lp','fee_debt_cents','REAL DEFAULT 0');
db.exec(`
CREATE TABLE IF NOT EXISTS t118_pool(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, reserve_x REAL DEFAULT 0,
 reserve_y_cents INTEGER DEFAULT 0, total_lp REAL DEFAULT 0, fee_bp INTEGER DEFAULT 30, fee_pot_cents INTEGER DEFAULT 0, acc_fee_per_lp REAL DEFAULT 0,
 created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_lp(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, pool_id INTEGER, code TEXT,
 lp_qty REAL DEFAULT 0, entry_x REAL DEFAULT 0, entry_y_cents INTEGER DEFAULT 0, entry_price REAL DEFAULT 0,
 fee_claimed_cents INTEGER DEFAULT 0, fee_debt_cents REAL DEFAULT 0, status TEXT DEFAULT 'open', created_at INTEGER, updated_at INTEGER,
 UNIQUE(user_id,pool_id));
CREATE TABLE IF NOT EXISTS t118_ieo(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT, name TEXT, price REAL,
 total_qty REAL, lot_qty REAL DEFAULT 0, start_at INTEGER DEFAULT 0, end_at INTEGER DEFAULT 0,
 status TEXT DEFAULT 'open', seed TEXT DEFAULT '', created_at INTEGER, drawn_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS t118_ieo_sub(id INTEGER PRIMARY KEY AUTOINCREMENT, ieo_id INTEGER, user_id INTEGER,
 qty REAL, frozen_cents INTEGER, won_qty REAL DEFAULT 0, refund_cents INTEGER DEFAULT 0,
 status TEXT DEFAULT 'subscribed', created_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_funding_pot(code TEXT PRIMARY KEY, pot_cents INTEGER DEFAULT 0, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_combo(id TEXT PRIMARY KEY, user_id INTEGER, code TEXT, strategy TEXT,
 status TEXT DEFAULT 'open', created_at INTEGER, closed_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS t118_fills(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT, buy_order_id INTEGER,
 sell_order_id INTEGER, buy_user INTEGER, sell_user INTEGER, price REAL, qty REAL, mode TEXT, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_t118_orders_book ON t118_orders(code,status,match_mode);
CREATE INDEX IF NOT EXISTS idx_t118_ieo_sub ON t118_ieo_sub(ieo_id,status);
`);
const now = () => Date.now();
const cfg = (k, d) => { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get('t118_' + k); return r && r.value !== '' ? r.value : d; };
const cfgN = (k, d) => { const n = Number(cfg(k, '')); return Number.isFinite(n) && cfg(k, '') !== '' ? n : d; };
const setCfg = (k, v) => db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('t118_' + k, String(v));
/* 购买数量无上限：只校验有限正数；金额只防溢出（超出 JS 安全整数无法精确结算才拒绝），
   余额/保证金校验照旧。不得再加单笔/单日/持仓数量上限。 */
const validQty = q => Number.isFinite(q) && q > 0;
const safeCents = v => Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER;

/* ---------- 标的种子 ---------- */
const FUT_CN = '铜 铝 锌 铅 镍 锡 氧化铝 黄金 白银 螺纹钢 线材 热轧卷板 不锈钢 原油 低硫燃料油 燃料油 石油沥青 天然橡胶 20号胶 合成橡胶 纸浆 国际铜 集运指数 铁矿石 焦煤 焦炭 液化石油气 聚乙烯 聚丙烯 PVC 乙二醇 苯乙烯 纯苯 黄大豆 豆粕 豆油 棕榈油 玉米 玉米淀粉 鸡蛋 原木 生猪 粳米 硅铁 锰硅 动力煤 PTA 甲醇 玻璃 纯碱 尿素 短纤 对二甲苯 烧碱 瓶片 丙烯 白糖 棉花 棉纱 菜籽油 菜籽粕 苹果 红枣 花生 工业硅 多晶硅 碳酸锂 铂 钯'.split(' ');
const FUT_GL = 'WTI原油 布伦特原油 天然气 RBOB汽油 取暖油 LME铜 LME铝 LME锌 LME镍 COMEX黄金 COMEX白银 美玉米 美大豆 美豆粕 美豆油 小麦 棉花国际 原糖 可可 咖啡 橙汁 橡胶国际'.split(' ');
const CRYPTO = 'BTC ETH USDT USDC BNB XRP SOL ADA DOGE DOT LTC TRX SHIB LINK AVAX ATOM BCH ETC XLM NEAR FIL TON PEPE WIF stETH AAVE MANA APE TIA KAS INJ FLOKI BONK DASH XMR ZEC NANO XCH HBAR APT SUI SNX CRV MATIC RPL'.split(' ');
const FX = ['EURUSD 欧元美元', 'GBPUSD 英镑美元', 'USDJPY 美元日元', 'AUDUSD 澳元美元', 'EURJPY 欧元日元', 'GBPJPY 英镑日元', 'USDCNY 美元人民币', 'XAUUSD 黄金美元'];
const ETF = ['沪深300ETF', '上证50ETF', '科创50ETF', '创业板ETF', '半导体ETF', '新能源ETF', '医药ETF', '红利ETF', '黄金ETF', '纳指ETF', '恒生ETF', '债券ETF', '可转债ETF', 'REITs基建', 'LOF科技', 'LOF消费'];
const CB = ['茅台转债', '宁德转债', '比亚迪转债', '中芯转债', '平安转债', '招行转债', '东财转债', '隆基转债'];
const COLORS = ['#b45309', '#0f766e', '#1d4ed8', '#7c2d12', '#334155', '#065f46', '#9d174d', '#374151'];
function seedPools1246(){ try{ if(db.prepare("SELECT value FROM site_settings WHERE key='seed_pools1246_off'").get())return;
 const want=[['BTC/USDT',65000],['ETH/USDT',3200],['CNY/USD',0.14],['ATOM/CNY',60],['S:A:000001',11]];
 for(const [code,pr] of want){ if(!db.prepare('SELECT id FROM t118_pool WHERE code=?').get(code)){
   const y=10000000; db.prepare('INSERT OR IGNORE INTO t118_pool(code,reserve_x,reserve_y_cents,total_lp,fee_bp,fee_pot_cents,created_at,updated_at) VALUES(?,?,?,?,30,?, ?,?)').run(code,+(y/100/pr).toFixed(6),y,1000,Math.round(y*0.001),now(),now()); } }
 if(db.prepare('SELECT COUNT(*) c FROM t118_ieo').get().c===0){ const t0=now();
  [['NOVA','新星科技',12.5],['ORBIT','轨道云',8.8],['PULSE','脉冲能源',5.2]].forEach(([c,n,pr],i)=>
   db.prepare("INSERT INTO t118_ieo(code,name,price,total_qty,lot_qty,start_at,end_at,status,seed,created_at) VALUES(?,?,?,?,1000,?,?, 'open','seed1246',?)").run(c,n,pr,1000000,t0,t0+(i+2)*86400000,t0)); }
 }catch(e){} }
function seed() {
  if (db.prepare('SELECT COUNT(*) c FROM t118_inst').get().c > 0) return;
  const ins = db.prepare('INSERT OR IGNORE INTO t118_inst(code,market,name,price,prev_close,supply,vol_bp,lev_max,fee_bp,color,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
  const tx = db.transaction ? null : null;
  let i = 0;
  const add = (code, mkt, name, price, vol, lev) => ins.run(code, mkt, name, price, price, 1e8, vol, lev, 5, COLORS[(i++) % COLORS.length], now());
  // 股票取现有126家品牌池前126
  market.STOCKS.slice(0, 126).forEach(s => add('S:' + s.market + ':' + s.code, 'stock', s.name, (s.base_cents || 1000) / 100, 50, 3));
  ETF.forEach((n, j) => add('ETF' + j, 'etf', n, 1 + j * 0.37, 35, 2));
  CB.forEach((n, j) => add('CB' + j, 'cb', n, 108 + j * 6, 70, 2));
  FUT_CN.forEach((n, j) => add('FC' + j, 'future', n + '期货', 100 + ((j * 733) % 9000), 80, 10));
  FUT_GL.forEach((n, j) => add('FG' + j, 'future', n, 50 + ((j * 911) % 5000), 95, 10));
  FX.forEach(s => { const [c, n] = s.split(' '); add(c, 'fx', n, c === 'USDJPY' || c === 'EURJPY' || c === 'GBPJPY' ? 150 : c === 'XAUUSD' ? 2650 : 1.08, 25, 20); });
  CRYPTO.forEach((c, j) => add(c, 'crypto', c + ' 模拟币', c === 'BTC' ? 97000 : c === 'ETH' ? 3400 : c === 'USDT' || c === 'USDC' ? 1 : 0.5 + ((j * 137) % 400), /PEPE|WIF|BONK|FLOKI|SHIB|DOGE/.test(c) ? 260 : 140, 20));
}
try { seed(); seedPools1246();
/* v1.23.16 存量越界价钳回涨跌停带 */
try{ db.prepare('SELECT * FROM t118_inst').all().forEach(r=>{ const c=clampToLimit(r,r.price); if(c!==r.price) db.prepare('UPDATE t118_inst SET price=? WHERE code=?').run(c,r.code); }); }catch{} } catch (e) { console.error('t118 seed', e.message); }

/* ---------- 行情游走（懒推进，2核2G友好） ---------- */
let lastTick = 0;
function tick() {
  const t = now(); if (t - lastTick < 900) return; lastTick = t;
  if (cfgN('halt_all', 0) || cfgN('tick_off', 0)) return; // tick_off: 只停行情游走(测试/维护),不熔断下单
  const rows = db.prepare('SELECT * FROM t118_inst WHERE enabled=1 AND halted=0').all();
  const upd = db.prepare('UPDATE t118_inst SET price=?,updated_at=? WHERE code=?');
  const mood = cfgN('mood_bp', 0) / 10000; // 牛熊氛围
  for (const r of rows) {
    const vol = (r.vol_bp || 60) / 10000;
    const shock = (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
    let p = r.price * (1 + shock * vol + mood);
    if (r.market === 'crypto' && Math.random() < 0.002) p *= 1 + (Math.random() < 0.5 ? -1 : 1) * (0.03 + Math.random() * 0.08); // 插针
    p = Math.max(p, r.price * 0.5, 1e-6);
    p = clampToLimit(r, p); // 股票涨跌停带内游走
    upd.run(+p.toFixed(6), t, r.code);
  }
  patrol();
}
function inst(code) { return db.prepare('SELECT * FROM t118_inst WHERE code=?').get(code); }
function spark1246(r){ const base=r.prev_close||r.price||1; const out=[]; let s=0; for(const ch of String(r.code)) s=(s*31+ch.charCodeAt(0))%9973;
 for(let i=0;i<12;i++){ const v=base*(1+Math.sin(s+i*1.7)*0.01+(r.price-base)/base*i/11); out.push(+v.toFixed(4)); } return out; }
/* 成交量 = 引擎基数（日内进度累加，同日内单调）+ 今日用户真实开仓量累加。
   旧版 volume=sin(price) 伪随机：价格一动量就乱跳、买入后不增加，看不到成交痕迹。
   用户量取 t118_ledger 今日 type='open' 流水（note 形如 "long 100 @价"，第二词为数量；
   市价/委托成交/组合/IEO/兑换开仓全走 openPos 落此流水），5 秒缓存 Map 防 markets
   一次 400 行逐行打库；openPos 落账后失效缓存，买入后下一次报价即可见增加。 */
let _t118VolCache = { at: 0, dayStart: 0, map: null };
function bumpT118Vol() { _t118VolCache.at = 0; }
function t118UserVolMap() {
  const dayStart = now() - (now() % 86400000);
  if (_t118VolCache.map && _t118VolCache.dayStart === dayStart && now() - _t118VolCache.at < 5000) return _t118VolCache.map;
  const map = new Map();
  try {
    const rows = db.prepare(`SELECT code, COALESCE(SUM(CAST(substr(note, instr(note,' ')+1) AS REAL)),0) s
      FROM t118_ledger WHERE type='open' AND created_at>=? AND code!='' GROUP BY code`).all(dayStart);
    for (const r of rows) if (r.s > 0) map.set(r.code, r.s);
  } catch {}
  _t118VolCache = { at: now(), dayStart, map };
  return map;
}
function t118Volume(r) {
  const t = now(), dayStart = t - (t % 86400000);
  let h = 2166136261; const seed = r.code + ':vol' + dayStart;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  const fullDay = 100000 + ((h >>> 0) / 4294967295) * 9000000;
  const progress = Math.min(1, Math.max(0, (t - dayStart) / 86400000));
  const engine = Math.round(fullDay * (0.05 + 0.95 * progress));
  const user = t118UserVolMap().get(r.code) || 0;
  return { volume: Math.round(engine + user), engine_volume: engine, user_volume: user };
}
function pubInst(r) {
  const lim = limitPrices(r);
  const vol = t118Volume(r);
  const px = clampToLimit(r, r.price); return { code: r.code, name: r.name, market: r.market, price: px, prev_close: r.prev_close, change_pct: r.prev_close ? +(((px - r.prev_close) / r.prev_close) * 100).toFixed(2) : 0, limit_bp: lim.pct * 100, spark: spark1246(r),
    volume: vol.volume, engine_volume: vol.engine_volume, user_volume: vol.user_volume,
    supply: r.supply, lev_max: r.lev_max, halted: !!r.halted,
    badge: (r.name || '?').slice(0, 1), color: r.color, virtual: true,
    board: lim.board, limit_pct: lim.pct, limit_up: lim.up, limit_down: lim.down,
    at_limit_up: lim.up > 0 && px >= lim.up - 1e-9, at_limit_down: lim.down > 0 && px <= lim.down + 1e-9,
    t_plus: tPlusOf(r), contract_month: r.contract_month || '', expiry: r.expiry || 0 };
}
function acc(uid) {
  let a = db.prepare('SELECT * FROM t118_acc WHERE user_id=?').get(uid);
  if (!a) { db.prepare('INSERT INTO t118_acc(user_id,cash_cents,opened_at) VALUES(?,?,?)').run(uid, 0, now()); a = db.prepare('SELECT * FROM t118_acc WHERE user_id=?').get(uid); }
  return a;
}
function ledger(uid, type, amt, code, note) {
  const a = acc(uid);
  db.prepare('INSERT INTO t118_ledger(user_id,type,amount_cents,balance_after,code,note,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(uid, type, typeof amt === 'bigint' ? amt : Math.round(Number(amt) || 0), a.cash_cents, code || '', note || '', now()); /* F-15 大额流水不记0/不截断 */
}
function posPnl(p, price) {
  if (p.kind === 'option') { const isCall = p.side === 'call' || p.side === 'short_call';
    const intr = isCall ? Math.max(0, price - p.strike) : Math.max(0, p.strike - price);
    if (p.side === 'short_call' || p.side === 'short_put') return (p.premium_cents || 0) - Math.round(intr * p.qty * 100); // 卖方:收权利金-内在价值
    return Math.round((intr * p.qty) * 100) - p.margin_cents; }
  if (p.kind === 'warrant') { if ((p.side === 'bull' && price <= p.strike) || (p.side === 'bear' && price >= p.strike)) return -p.margin_cents; }
  const dir = (p.side === 'short' || p.side === 'bear') ? -1 : 1;
  return Math.round(dir * (price - p.entry) * p.qty * 100);
}
function closePos(p, price, why) {
  /* v1.23.60 平仓全程事务：巡检路径此前不包事务，状态 closed 后入账失败返还永久丢失 */
  return T.withTxn(() => closePosInner1293(p, price, why));
}
function closePosInner1293(p, price, why) {
  const pnl = posPnl(p, price);
  const rawBack = p.margin_cents + pnl;
  /* 全仓净权益结算：全仓仓位亏损可穿透自身保证金、与现金/债务净额抵扣，不逐仓地板截断造币；
     逐仓仍以保证金为限（back>=0）。 */
  const cross = (p.margin_mode || 'isolated') === 'cross' && !p.combo_id;
  /* 对手盘/集合竞价配对仓（pair_id）：输家穿仓不做逐仓地板截断，负返还经
     settleCashDelta 扣现金、不足记债；赢家利润封顶为对手保证金+对手可用现金，
     超出部分不铸币支付（capped_cents 明示）。两道一起防对手盘凭空造币。 */
  let back = (cross || p.pair_id) ? rawBack : Math.max(0, rawBack);
  let cappedCents = 0;
  if (p.pair_id && pnl > 0 && p.pair_peer_id) {
    const peer = db.prepare('SELECT * FROM t118_pos WHERE id=?').get(p.pair_peer_id);
    if (peer) {
      const peerAcc = acc(peer.user_id);
      const maxProfit = Math.max(0, (peer.margin_cents || 0) + Math.max(0, peerAcc.cash_cents || 0));
      if (pnl > maxProfit) { cappedCents = pnl - maxProfit; back = p.margin_cents + maxProfit; }
    }
  }
  const upd = db.prepare("UPDATE t118_pos SET status='closed' WHERE id=? AND status='open'").run(p.id);
  if (!upd.changes) return { pnl_cents: 0, back_cents: 0, already_closed: true };
  if (p.borrow_qty > 0) releaseBorrow(p.code, p.borrow_qty); // 普通做空占用的融券券源归还
  acc(p.user_id);
  const settled = settleCashDelta(p.user_id, back);
  ledger(p.user_id, why || 'close', back - p.margin_cents, p.code,
    '平仓返还' + (back / 100).toFixed(2) + (cappedCents ? ' 对手盘利润封顶扣减' + (cappedCents / 100).toFixed(2) : '')
    + (settled.debt_added_cents ? ' 形成欠款' + (settled.debt_added_cents / 100).toFixed(2) : ''));
  return { pnl_cents: pnl, back_cents: back, capped_cents: cappedCents, debt_added_cents: settled.debt_added_cents, debt_cents: totalDebtCents(p.user_id) };
}
/* 现金净额结算：正流入先抵扣欠款（全仓穿仓债+融券债），负流出先扣现金、不足记债。 */
function settleCashDelta(uid, delta) {
  delta = Math.round(delta || 0); acc(uid);
  let debtAdded = 0;
  if (delta >= 0) {
    db.prepare('UPDATE t118_acc SET cash_cents=cash_cents+? WHERE user_id=?').run(delta, uid);
    offsetDebts(uid);
  } else {
    const a = acc(uid); const pay = Math.min(Math.max(0, a.cash_cents), -delta);
    if (pay > 0) db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-? WHERE user_id=?').run(pay, uid);
    debtAdded = -delta - pay;
    if (debtAdded > 0) db.prepare('UPDATE t118_acc SET debt_cents=COALESCE(debt_cents,0)+? WHERE user_id=?').run(debtAdded, uid);
  }
  return { debt_added_cents: debtAdded, cash_cents: acc(uid).cash_cents, debt_cents: totalDebtCents(uid) };
}
function totalDebtCents(uid) {
  const a = acc(uid); let creditDebt = 0;
  try { const cr = db.prepare('SELECT debt_cents FROM t118_credit WHERE user_id=?').get(uid); creditDebt = cr ? cr.debt_cents || 0 : 0; } catch {}
  return (a.debt_cents || 0) + creditDebt;
}
/* 欠款冻结抵扣：现金先抵扣全仓债、再抵扣融券债（出金/入金/平仓流入统一走此口径）。 */
function offsetDebts(uid) {
  acc(uid); let offset = 0;
  let a = acc(uid);
  const payAcc = Math.min(Math.max(0, a.cash_cents), a.debt_cents || 0);
  if (payAcc > 0) { db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-?,debt_cents=debt_cents-? WHERE user_id=?').run(payAcc, payAcc, uid); offset += payAcc; }
  try {
    const cr = db.prepare('SELECT debt_cents FROM t118_credit WHERE user_id=?').get(uid);
    a = acc(uid);
    const payCredit = Math.min(Math.max(0, a.cash_cents), cr ? cr.debt_cents || 0 : 0);
    if (payCredit > 0) {
      db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-? WHERE user_id=?').run(payCredit, uid);
      db.prepare('UPDATE t118_credit SET debt_cents=debt_cents-? WHERE user_id=?').run(payCredit, uid);
      offset += payCredit;
    }
  } catch {}
  if (offset > 0) ledger(uid, 'debt_offset', -offset, '', '欠款冻结抵扣（全仓/融券债务优先偿还）');
  return { offset_cents: offset, cash_cents: acc(uid).cash_cents, debt_cents: totalDebtCents(uid) };
}
function patrol() {
  // 条件单触发(legacy) + 追踪止盈/止盈止损 + 逐仓强平 + 全仓净权益强平 + 牛熊证归零
  // + 期权/组合到期 + 期货到期交割 + 永续资金费率懒结算 + 质押到期（返本金+收益）。
  // 单笔失败隔离：任一委托/持仓/质押异常只记日志跳过，不拖垮整轮巡检；系统强平不受 T+1 限制。
  try {
    const orders = db.prepare("SELECT * FROM t118_orders WHERE status='pending' AND COALESCE(match_mode,'legacy')='legacy'").all();
    for (const o of orders) {
      try {
        const r = inst(o.code); if (!r || r.halted) continue;
        const hit = o.type === 'limit' ? (o.side === 'long' ? r.price <= o.price : r.price >= o.price)
          : (o.side === 'long' ? r.price >= o.price : r.price <= o.price);
        if (!hit) continue;
        T.withTxn(() => {
          const cur = db.prepare("SELECT * FROM t118_orders WHERE id=? AND status='pending'").get(o.id);
          if (!cur) return;
          if ((cur.frozen_cents || 0) > 0) openFromFrozen(cur, cur.qty, r.price); // 已冻结：冻结金转保证金，差额退回
          else openPos(cur.user_id, r, cur.side, cur.qty, cur.lev, r.price,
            { margin_mode: cur.margin_mode, trail_pct: cur.trail_pct, trail_activation: cur.trail_activation,
              kind: cur.kind || 'spot', borrow_qty: cur.borrow_qty || 0 });
          // 成交成功后才标记 filled；失败整笔回滚、委托保持 pending 待下轮，不丢单不造币
          db.prepare("UPDATE t118_orders SET status='filled',filled_qty=qty,frozen_cents=0,borrow_qty=0 WHERE id=?").run(cur.id);
        });
      } catch (e) { console.error('t118 patrol legacy order', o.id, e.message); }
    }
    try { settleFunding({}); } catch (e) { console.error('t118 funding lazy', e.message); }
    const dueFut = db.prepare("SELECT * FROM t118_inst WHERE market='future' AND expiry>0 AND expiry<?").all(now());
    for (const r of dueFut) { try { deliverFutures(r.code, r.price, 'delivery'); } catch (e) { console.error('t118 delivery', e.message); } }
    const poss = db.prepare("SELECT * FROM t118_pos WHERE status='open'").all();
    const crossByUser = {};
    const isolatedEquityByUser = {}; // 逐仓/组合按地板价计入净权益（不穿透）
    const comboSeen = {};
    for (const p of poss) {
      try {
        const r = inst(p.code); if (!r) continue;
        if (p.combo_id) {
          if (p.expiry && now() > p.expiry) { try { closeComboInternal(p.combo_id, r.price, 'option_expiry'); } catch {} }
          else if (!comboSeen[p.combo_id]) { comboSeen[p.combo_id] = 1;
            const legs = poss.filter(x => x.combo_id === p.combo_id);
            const net = legs.reduce((sum, l) => sum + l.margin_cents + posPnl(l, (inst(l.code) || {}).price || l.entry), 0);
            isolatedEquityByUser[p.user_id] = (isolatedEquityByUser[p.user_id] || 0) + Math.max(0, net); }
          continue; }
        if (p.kind === 'option' && p.expiry && now() > p.expiry) { closePos(p, r.price, 'option_expiry'); continue; }
        if (p.kind === 'warrant' && ((p.side === 'bull' && r.price <= p.strike) || (p.side === 'bear' && r.price >= p.strike))) { closePos(p, r.price, 'warrant_knockout'); continue; }
        // 追踪止盈：激活价到达后才开始记峰/谷；多头回撤 trail_pct%、空头反弹 trail_pct% 触发
        if (p.trail_pct > 0) {
          const act = p.trail_activation || 0;
          if (p.side !== 'short') {
            if (!act || r.price >= act) {
              const peak = Math.max(p.peak_price || p.entry, act || 0, r.price);
              if (peak !== p.peak_price) db.prepare('UPDATE t118_pos SET peak_price=? WHERE id=?').run(peak, p.id);
              if (peak > p.entry && r.price <= peak * (1 - p.trail_pct / 100)) { closePos(p, r.price, 'trailing_stop'); continue; }
            }
          } else if (!act || r.price <= act) {
            const trough = Math.min(p.peak_price || p.entry, act || Infinity, r.price);
            if (trough !== p.peak_price) db.prepare('UPDATE t118_pos SET peak_price=? WHERE id=?').run(trough, p.id);
            if (trough < p.entry && r.price >= trough * (1 + p.trail_pct / 100)) { closePos(p, r.price, 'trailing_stop'); continue; }
          }
        }
        const pnl = posPnl(p, r.price);
        if (p.tp && ((p.side !== 'short' && r.price >= p.tp) || (p.side === 'short' && r.price <= p.tp))) { closePos(p, r.price, 'take_profit'); continue; }
        if (p.sl && ((p.side !== 'short' && r.price <= p.sl) || (p.side === 'short' && r.price >= p.sl))) { closePos(p, r.price, 'stop_loss'); continue; }
        if ((p.margin_mode || 'isolated') === 'cross') { (crossByUser[p.user_id] = crossByUser[p.user_id] || []).push({ p, pnl }); continue; }
        if (pnl <= -p.margin_cents * 0.8) { closePos(p, r.price, 'liquidate'); continue; }
        isolatedEquityByUser[p.user_id] = (isolatedEquityByUser[p.user_id] || 0) + Math.max(0, p.margin_cents + pnl);
      } catch (e) { console.error('t118 patrol pos', p.id, e.message); }
    }
    // 全仓净权益 = 现金 + 冻结 - 全部欠款 + 全仓净额(不截断) + 逐仓/组合地板权益；权益率<=20% 全仓净额强平
    for (const uid of Object.keys(crossByUser)) {
      try {
        const list = crossByUser[uid];
        const sumMargin = list.reduce((a, x) => a + x.p.margin_cents, 0);
        const a = acc(Number(uid));
        const crossNet = list.reduce((sum, x) => sum + x.p.margin_cents + x.pnl, 0);
        /* 强平触发只看全仓自身权益（现金+冻结-欠款+全仓净额）；逐仓/组合权益不可挪用，
           计入只会延迟强平并放大穿仓欠款。账户净权益展示才含逐仓/LP/质押。 */
        const equity = a.cash_cents + (a.frozen_cents || 0) - totalDebtCents(Number(uid)) + crossNet;
        if (sumMargin > 0 && equity <= sumMargin * 0.2) {
          T.withTxn(() => {
            let totalBack = 0, totalMargin = 0;
            for (const x of list) {
              const cur = db.prepare("SELECT * FROM t118_pos WHERE id=? AND status='open'").get(x.p.id);
              if (!cur) continue;
              const price = (inst(cur.code) || {}).price || cur.entry;
              totalBack += cur.margin_cents + posPnl(cur, price); totalMargin += cur.margin_cents;
              db.prepare("UPDATE t118_pos SET status='closed' WHERE id=?").run(cur.id);
              if (cur.borrow_qty > 0) releaseBorrow(cur.code, cur.borrow_qty);
            }
            // 组合净额一次结算：深亏仓与盈利仓先净额抵扣，差额才动现金/记债，禁止逐仓地板造币
            const settled = settleCashDelta(Number(uid), totalBack);
            ledger(Number(uid), 'liquidate_cross', totalBack - totalMargin, '',
              '全仓净权益强平 净返还' + (totalBack / 100).toFixed(2) + (settled.debt_added_cents ? ' 形成欠款' + (settled.debt_added_cents / 100).toFixed(2) : ''));
          });
        }
      } catch (e) { console.error('t118 patrol cross', uid, e.message); }
    }
    // 质押到期：返还本金 + 收益（本金为质押时实际扣款 principal_cents；旧数据无本金记录时按到期价估算兜底）
    const stakes = db.prepare("SELECT * FROM t118_stake WHERE status='locked' AND unlock_at<?").all(now());
    for (const s of stakes) {
      try {
        T.withTxn(() => {
          const cur = db.prepare("SELECT * FROM t118_stake WHERE id=? AND status='locked'").get(s.id);
          if (!cur) return;
          const r = inst(cur.code);
          const days = Math.max(1, (cur.unlock_at - cur.created_at) / 86400000);
          const principal = cur.principal_cents > 0 ? cur.principal_cents
            : Math.round(cur.qty * (r ? r.price : 0) * 100);
          const reward = Math.round(cur.qty * (r ? r.price : 0) * 100 * (cur.apy_bp / 10000) * days / 365);
          db.prepare("UPDATE t118_stake SET status='done' WHERE id=?").run(cur.id);
          acc(cur.user_id);
          settleCashDelta(cur.user_id, principal + reward);
          ledger(cur.user_id, 'stake_principal', principal, cur.code, '质押到期返还本金');
          ledger(cur.user_id, 'stake_reward', reward, cur.code, '质押收益');
        });
      } catch (e) { console.error('t118 patrol stake', s.id, e.message); }
    }
  } catch (e) { console.error('t118 patrol', e.message); }
}
function openPos(uid, r, side, qty, lev, price, opt) {
  return T.withTxn(() => openPosInner(uid, r, side, qty, lev, price, opt)); /* 扣款/合并/落账同事务，嵌套走 SAVEPOINT */
}
function openPosInner(uid, r, side, qty, lev, price, opt) {
  opt = opt || {};
  const kind = opt.kind || 'spot';
  if (!validQty(qty) || !(price > 0) || !Number.isFinite(price))
    throw Object.assign(new Error('数量不合法'), { status: 400 });
  const notional = price * qty * 100; // cents
  let margin = opt.margin_cents != null ? Math.round(opt.margin_cents) : Math.ceil(notional / lev);
  const fee = opt.fee_cents != null ? Math.round(opt.fee_cents) : Math.ceil(notional * (r.fee_bp || 5) / 10000);
  if (!safeCents(notional) || !safeCents(margin) || !safeCents(fee))
    throw Object.assign(new Error('金额过大超出可结算范围（防溢出），请拆分下单'), { status: 400 });
  /* 普通做空（现货 short）统一走融券监管券源：监管开关/单标的暂停/券源可用量/单日限额/
     保证金比例下限与 /credit/short 同口径，不再裸开空仓。永续/期货/外汇合约与期权卖方不借券。
     opt.borrow_qty>0 表示委托挂单时已预留券源，成交时直接承接、不重复占用。 */
  let borrowQty = Number(opt.borrow_qty) || 0;
  let borrowPlan = null;
  if (side === 'short' && kind === 'spot' && needsBorrow(r) && !(borrowQty > 0)) {
    borrowPlan = planBorrow(uid, r, qty, price);
    borrowQty = qty;
  }
  let extraDeduct = 0;
  if (borrowPlan && margin < borrowPlan.margin_floor_cents) {
    extraDeduct = borrowPlan.margin_floor_cents - margin;
    margin = borrowPlan.margin_floor_cents;
  } else if (borrowQty > 0 && side === 'short' && kind === 'spot' && needsBorrow(r)) {
    const floor = borrowMarginFloor(r, qty, price);
    if (margin < floor) { extraDeduct = floor - margin; margin = floor; }
  }
  const a = acc(uid);
  const deduct = (opt.no_deduct ? 0 : margin + fee) + (opt.no_deduct ? extraDeduct : 0);
  if (deduct > 0) {
    if (a.cash_cents < deduct) throw Object.assign(new Error('交易账户余额不足，先从钱包转入'), { status: 400 });
    const upd = db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-? WHERE user_id=? AND cash_cents>=?').run(deduct, uid, deduct);
    if (!upd.changes) throw Object.assign(new Error('交易账户余额不足，先从钱包转入'), { status: 400 });
  }
  const expiry = opt.expiry || (r.market === 'future' ? (r.expiry || 0) : 0);
  const trailPct = Number(opt.trail_pct) || 0;
  const trailAct = Number(opt.trail_activation) || 0;
  const marginMode = opt.margin_mode === 'cross' ? 'cross' : 'isolated';
  const contractMonth = opt.contract_month || r.contract_month || '';
  /* 并发/重复买入合并：现货 long/short 同 user/code/side/lev/margin_mode/kind 且
     无 combo/trail/tp/sl/strategy/pair 的已有 open 仓直接并入（加权 entry、
     qty/margin/borrow 累加），不再一行一单堆重复持仓行。available_at 取较晚者
     （T+1 保守口径：今日新买部分未到期前整仓不可平，不借旧仓绕过 T+1）。 */
  const mergeable = kind === 'spot' && (side === 'long' || side === 'short')
    && !opt.combo_id && !trailPct && !trailAct && !(opt.tp || 0) && !(opt.sl || 0)
    && !opt.strategy && !opt.pair_id && !(opt.strike || 0);
  if (mergeable) {
    const ex = db.prepare(`SELECT * FROM t118_pos WHERE user_id=? AND code=? AND side=? AND lev=?
      AND status='open' AND (kind='spot' OR kind IS NULL) AND COALESCE(margin_mode,'isolated')=?
      AND COALESCE(combo_id,'')='' AND COALESCE(trail_pct,0)=0 AND COALESCE(trail_activation,0)=0
      AND COALESCE(tp,0)=0 AND COALESCE(sl,0)=0 AND COALESCE(strategy,'')=''
      AND COALESCE(pair_id,'')='' AND COALESCE(contract_month,'')=? ORDER BY id LIMIT 1`)
      .get(uid, r.code, side, lev, marginMode, contractMonth);
    if (ex) {
      const totalQty = ex.qty + qty;
      const entry = (ex.entry * ex.qty + price * qty) / totalQty;
      const availAt = Math.max(ex.available_at || 0, tPlusOf(r) >= 1 ? nextDayStart(now()) : 0);
      db.prepare('UPDATE t118_pos SET qty=?, entry=?, margin_cents=margin_cents+?, borrow_qty=COALESCE(borrow_qty,0)+?, available_at=? WHERE id=? AND status=\'open\'')
        .run(totalQty, entry, margin, borrowQty, availAt, ex.id);
      if (borrowPlan) commitBorrow(uid, r, qty, borrowPlan.proceeds_cents);
      ledger(uid, 'open', opt.no_deduct ? -extraDeduct : -(margin + fee), r.code,
        side + ' ' + qty + ' @' + price + ' 杠杆' + lev + ' 手续费' + (fee / 100).toFixed(2)
        + (borrowQty > 0 ? ' 融券券源占用' + borrowQty : '') + ' 合并入持仓#' + ex.id + (opt.note ? ' ' + opt.note : ''));
      bumpT118Vol();
      return { position_id: ex.id, merged: true, qty: totalQty, entry, margin_cents: margin, fee_cents: fee, price,
        margin_mode: marginMode, kind, borrow_qty: borrowQty, trail_pct: 0, trail_activation: 0,
        contract_month: contractMonth };
    }
  }
  const info = db.prepare(`INSERT INTO t118_pos(user_id,code,side,qty,entry,lev,margin_cents,tp,sl,kind,strike,expiry,created_at,
    margin_mode,peak_price,trail_pct,combo_id,premium_cents,contract_month,funding_last_at,available_at,strategy,borrow_qty,trail_activation)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(uid, r.code, side, qty, price, lev, margin, opt.tp || 0, opt.sl || 0, kind, opt.strike || 0, expiry, now(),
      opt.margin_mode === 'cross' ? 'cross' : 'isolated',
      trailAct && side !== 'short' ? Math.max(price, trailAct) : trailAct ? Math.min(price, trailAct) : price,
      trailPct, opt.combo_id || '',
      Math.round(opt.premium_cents || 0), opt.contract_month || r.contract_month || '',
      kind === 'perp' ? now() : 0, tPlusOf(r) >= 1 ? nextDayStart(now()) : 0, opt.strategy || '',
      borrowQty, trailAct);
  if (borrowPlan) commitBorrow(uid, r, qty, borrowPlan.proceeds_cents);
  ledger(uid, 'open', opt.no_deduct ? -extraDeduct : -(margin + fee), r.code,
    side + ' ' + qty + ' @' + price + ' 杠杆' + lev + ' 手续费' + (fee / 100).toFixed(2)
    + (borrowQty > 0 ? ' 融券券源占用' + borrowQty : '') + (opt.note ? ' ' + opt.note : ''));
  bumpT118Vol();
  return { position_id: Number(info.lastInsertRowid), margin_cents: margin, fee_cents: fee, price,
    margin_mode: opt.margin_mode === 'cross' ? 'cross' : 'isolated', kind,
    borrow_qty: borrowQty, trail_pct: trailPct, trail_activation: trailAct,
    contract_month: opt.contract_month || r.contract_month || '' };
}

/* 存量重复持仓启动合并（与 openPos 合并口径一致）：同 user/code/side/lev/margin_mode
   现货无 combo/trail/tp/sl/strategy/pair 的 open 行并为一行（加权 entry、qty/margin/
   borrow 累加、available_at/created_at 分别取最晚/最早）。事务内执行，无重复零写入。 */
try {
  const dupGroups = db.prepare(`SELECT user_id, code, side, lev, COALESCE(margin_mode,'isolated') mm,
      COALESCE(contract_month,'') cm, COUNT(*) c FROM t118_pos
    WHERE status='open' AND (kind='spot' OR kind IS NULL) AND side IN ('long','short')
      AND COALESCE(combo_id,'')='' AND COALESCE(trail_pct,0)=0 AND COALESCE(trail_activation,0)=0
      AND COALESCE(tp,0)=0 AND COALESCE(sl,0)=0 AND COALESCE(strategy,'')='' AND COALESCE(pair_id,'')=''
    GROUP BY user_id, code, side, lev, mm, cm HAVING c>1`).all();
  if (dupGroups.length) T.withTxn(() => {
    for (const g of dupGroups) {
      const rows = db.prepare(`SELECT * FROM t118_pos WHERE user_id=? AND code=? AND side=? AND lev=?
        AND status='open' AND (kind='spot' OR kind IS NULL) AND COALESCE(margin_mode,'isolated')=?
        AND COALESCE(contract_month,'')=? AND COALESCE(combo_id,'')='' AND COALESCE(trail_pct,0)=0
        AND COALESCE(trail_activation,0)=0 AND COALESCE(tp,0)=0 AND COALESCE(sl,0)=0
        AND COALESCE(strategy,'')='' AND COALESCE(pair_id,'')='' ORDER BY id`)
        .all(g.user_id, g.code, g.side, g.lev, g.mm, g.cm);
      if (rows.length < 2) continue;
      const qty = rows.reduce((a, r) => a + r.qty, 0);
      const entry = qty > 0 ? rows.reduce((a, r) => a + r.entry * r.qty, 0) / qty : rows[0].entry;
      db.prepare(`UPDATE t118_pos SET qty=?, entry=?, margin_cents=?, borrow_qty=?,
          available_at=?, created_at=? WHERE id=?`).run(qty, entry,
        rows.reduce((a, r) => a + (r.margin_cents || 0), 0),
        rows.reduce((a, r) => a + (r.borrow_qty || 0), 0),
        Math.max(...rows.map(r => r.available_at || 0)),
        Math.min(...rows.map(r => r.created_at || now())),
        rows[0].id);
      for (const r of rows.slice(1)) db.prepare('DELETE FROM t118_pos WHERE id=?').run(r.id);
    }
  });
} catch (e) { console.error('t118_pos dedupe', e.message); }

const router = express.Router(); router.use(auth);
const ok = (res, d) => res.json({ code: 0, msg: '操作成功', data: d, virtual: true, notice: '纯虚拟模拟，非真实金融市场，不构成投资建议' });
const fail = (res, e) => res.status(e.status || 400).json({ code: e.status || 400, msg: e.message });

router.get('/markets', (req, res) => { tick();
  const m = String(req.query.market || ''); const q = String(req.query.q || '').trim();
  const where = ['enabled=1']; const args = [];
  if (m) { where.push('market=?'); args.push(m); }
  if (q) { where.push('(name LIKE ? OR code LIKE ?)'); const like = '%' + q.replace(/[%_\\]/g, '\\$&') + '%'; args.push(like, like); }
  const rows = db.prepare('SELECT * FROM t118_inst WHERE ' + where.join(' AND ') + ' ORDER BY market,code LIMIT 400').all(...args);
  res.json({ items: rows.map(pubInst), notice: '仅游戏模拟，非真实金融市场，不构成投资建议' });
});
router.get('/quote/:code', (req, res) => { tick(); const r = inst(req.params.code); if (!r) return fail(res, Object.assign(new Error('标的不存在'), { status: 404 }));
  const depth = bookDepth(r); // 十档:真实挂单优先,不足档位模拟补齐并标注 source
  const trades = [];
  for (let i = 0; i < 20; i++) trades.push({ price: +(r.price * (1 + (Math.random() - 0.5) * 0.002)).toFixed(6), qty: Math.round(1 + Math.random() * 900), time: now() - i * 7000, side: Math.random() < 0.5 ? 'buy' : 'sell', simulated: true });
  const period = parsePeriod(req.query.period || '1');
  const klines = genKlines(r, period, Math.min(300, Math.max(10, Number(req.query.limit) || 120)));
  const lim = limitPrices(r);
  res.json({ inst: pubInst(r), bids: depth.bids, asks: depth.asks, depth_levels: 10,
    sealed_bid_qty: depth.sealed_bid_qty, sealed_ask_qty: depth.sealed_ask_qty,
    limit_up: lim.up, limit_down: lim.down, limit_pct: lim.pct, board: lim.board, t_plus: tPlusOf(r),
    funding: r.market === 'crypto' || r.market === 'future' ? fundingInfo(r.code) : null,
    trades, period, klines, indicators: computeIndicators(klines),
    virtual: true, notice: '纯虚拟模拟，非真实金融市场，不构成投资建议' });
});
router.get('/kline/:code', (req, res) => { tick(); const r = inst(req.params.code);
  if (!r) return fail(res, Object.assign(new Error('标的不存在'), { status: 404 }));
  const period = parsePeriod(req.query.period || 'day');
  const klines = genKlines(r, period, Math.min(300, Math.max(10, Number(req.query.limit) || 120)));
  res.json({ code: r.code, period, periods: ['1','5','15','30','60','day','week','month'],
    klines, indicators: computeIndicators(klines), virtual: true,
    notice: '纯虚拟模拟K线，指标由服务端计算(MACD/KDJ/BOLL/RSI/OBV)' }); });
router.get('/account', (req, res) => { tick();
  try { settleFunding({}); } catch {} // 永续资金费率懒结算
  const a = acc(req.userId);
  const poss = db.prepare("SELECT * FROM t118_pos WHERE user_id=? AND status='open' ORDER BY id DESC").all(req.userId).map(p => {
    const r = inst(p.code); const price = r ? r.price : p.entry;
    return { ...p, name: r ? r.name : p.code, price, pnl_cents: posPnl(p, price), warn: posPnl(p, price) <= -p.margin_cents * 0.5,
      can_close: canClose(p, now()), close_label: canClose(p, now()) ? '平仓' : 'T+1 明日可卖', close_countdown_ms: Math.max(0,(p.available_at||0)-now()), t_plus: r ? tPlusOf(r) : 0 }; });
  /* 净权益：现金+冻结-全部欠款+全仓净额(不截断)+逐仓/组合地板权益+LP市值+质押本金 */
  const debt = totalDebtCents(req.userId);
  const cross = poss.filter(p => (p.margin_mode || 'isolated') === 'cross' && !p.combo_id);
  const crossMargin = cross.reduce((s, p) => s + p.margin_cents, 0);
  const crossNet = cross.reduce((s, p) => s + p.margin_cents + p.pnl_cents, 0);
  const comboNet = {}; let isolatedEquity = 0;
  for (const p of poss) {
    if (p.combo_id) { comboNet[p.combo_id] = (comboNet[p.combo_id] || 0) + p.margin_cents + p.pnl_cents; continue; }
    if ((p.margin_mode || 'isolated') === 'cross') continue;
    isolatedEquity += Math.max(0, p.margin_cents + p.pnl_cents);
  }
  isolatedEquity += Object.values(comboNet).reduce((sum, v) => sum + Math.max(0, v), 0);
  const lpValue = myLp(req.userId).reduce((sum, x) => sum + (x.value_cents || 0) + (x.fee_claimable_cents || 0), 0);
  const stakePrincipal = db.prepare("SELECT COALESCE(SUM(principal_cents),0) s FROM t118_stake WHERE user_id=? AND status='locked'").get(req.userId).s;
  const crossEquity = a.cash_cents + (a.frozen_cents || 0) - debt + crossNet; // 全仓自身权益（不含逐仓）
  const equity = crossEquity + isolatedEquity + lpValue + stakePrincipal; // 净权益=全仓+逐仓地板+LP+质押本金
  res.json({ margin_gate: { balance_cents: String(a.cash_cents), unlocked: a.cash_cents > 0, note: a.cash_cents > 0 ? '保证金已充值，交易功能已解锁' : '请先充值保证金，充值后解锁全部交易功能' }, cash_cents: a.cash_cents, frozen_cents: a.frozen_cents || 0, debt_cents: debt,
    equity_cents: equity, net_equity_cents: equity, positions: poss,
    margin: { cross_positions: cross.length, cross_margin_cents: crossMargin, cross_equity_cents: crossEquity,
      cross_ratio: crossMargin ? +(crossEquity / crossMargin).toFixed(4) : null,
      isolated_positions: poss.length - cross.length, note: '全仓共享现金+保证金,权益率<=20%全部强平;逐仓只看自身保证金浮亏80%强平' },
    orders: db.prepare("SELECT * FROM t118_orders WHERE user_id=? ORDER BY id DESC LIMIT 50").all(req.userId).map(orderView),
    ledger: db.prepare('SELECT * FROM t118_ledger WHERE user_id=? ORDER BY id DESC LIMIT 50').all(req.userId),
    stakes: db.prepare('SELECT * FROM t118_stake WHERE user_id=? ORDER BY id DESC LIMIT 20').all(req.userId),
    lp: myLp(req.userId), ieo_subs: db.prepare('SELECT * FROM t118_ieo_sub WHERE user_id=? ORDER BY id DESC LIMIT 20').all(req.userId),
    combos: db.prepare('SELECT * FROM t118_combo WHERE user_id=? ORDER BY created_at DESC LIMIT 20').all(req.userId),
    virtual: true, notice: '纯虚拟模拟，非真实金融市场' });
});
router.post('/transfer', idemMiddleware(req => 'trade118:transfer:' + String((req.body||{}).dir||'')), (req, res) => { try {
  /* v1.23.43 资金划转大额 BigInt：amount_cents 字符串精确传输，9999999999 元不再报金额不合法 */
  let amt; try { amt = BigInt(String(req.body.amount_cents).trim()); } catch { amt = 0n; }
  const dir = req.body.dir;
  if (dir !== 'in' && dir !== 'out') throw Object.assign(new Error('请选择划转方向'), { status: 400 });
  if (amt <= 0n || amt > 4000000000000000000n) throw Object.assign(new Error('金额不合法，请输入大于 0 的金额'), { status: 400 });
  const amtNum = amt <= 9007199254740991n ? Number(amt) : amt;
  let debtOffset = 0, outBody;
  T.withTxn(() => { acc(req.userId);
    if (dir === 'in') { const pw = wallet.checkPayPw(req.userId, req.body.pay_password); if (!pw.ok) throw Object.assign(new Error(pw.msg), { status: 400 });
      if (!wallet.debit(req.userId, amtNum, 'trade118_in', 0, '', '转入模拟交易账户')) throw Object.assign(new Error(wallet.debitFailMsg(req.userId, amtNum, 'trade118_in')), { status: 400 });
      db.prepare('UPDATE t118_acc SET cash_cents=cash_cents+? WHERE user_id=?').run(amt, req.userId); ledger(req.userId, 'transfer_in', amtNum, '', '钱包转入');
      debtOffset = offsetDebts(req.userId).offset_cents; // 入金先抵扣欠款
    } else {
      const pwOut = wallet.verifyPayAuth(req.userId, amtNum, req, { allowExempt: false });
      if (!pwOut.ok) throw Object.assign(new Error(pwOut.msg || '请输入支付密码确认出金'), { status: 400 });
      /* 融券/全仓债务冻结抵扣出金：先用现金抵扣欠款，剩余欠款继续冻结等额现金，
         可出金 = 现金 - 未还欠款，禁止带债把现金提走逃债。 */
      patrol();
      debtOffset = offsetDebts(req.userId).offset_cents;
      const a = acc(req.userId); const debt = totalDebtCents(req.userId);
      // 全仓浮亏扣减可出金，防提走现金把穿仓亏损留债逃逸
      const crossLoss = db.prepare("SELECT * FROM t118_pos WHERE user_id=? AND status='open' AND margin_mode='cross' AND (combo_id='' OR combo_id IS NULL)").all(req.userId)
        .reduce((sum, p) => { const r = inst(p.code); const pnl = posPnl(p, r ? r.price : p.entry);
          return sum + Math.max(0, -(p.margin_cents + pnl)); }, 0);
      const available = Math.max(0, a.cash_cents - debt - crossLoss);
      if (amt > BigInt(available)) throw Object.assign(new Error(debt > 0 || debtOffset > 0
        ? '有未还清欠款 ¥' + ((debt + debtOffset) / 100).toFixed(2) + ' 已冻结等额现金，可出金 ¥' + (available / 100).toFixed(2) + '（已自动抵扣 ¥' + (debtOffset / 100).toFixed(2) + '）'
        : '交易账户余额不足'), { status: 400 });
      db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-? WHERE user_id=? AND cash_cents>=?').run(amt, req.userId, amt);
      wallet.credit(req.userId, amtNum, 'trade118_out', 0, '', '模拟交易账户转回钱包'); ledger(req.userId, 'transfer_out', -amt, '', '转回钱包'); }
    /* fix1300 划转+幂等结果同事务:响应体在事务内构造并落 done */
    const cashAfter = bigText1295(db.prepare('SELECT CAST(cash_cents AS TEXT) c FROM t118_acc WHERE user_id=?').get(req.userId)?.c);
    const walletAfter = bigText1295(db.prepare('SELECT CAST(balance_cents AS TEXT) b FROM wallets WHERE user_id=?').get(req.userId)?.b);
    const yuan = (Number(amt)/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
    const msg = dir==='in'
      ? `充值成功：¥${yuan} 已从钱包转入交易保证金账户，保证金余额 ¥${(Number(cashAfter)/100).toLocaleString('zh-CN')}，钱包余额 ¥${(Number(walletAfter)/100).toLocaleString('zh-CN')}，交易功能已解锁`
      : `划转成功：¥${yuan} 已从交易保证金账户转回钱包，钱包余额 ¥${(Number(walletAfter)/100).toLocaleString('zh-CN')}，保证金余额 ¥${(Number(cashAfter)/100).toLocaleString('zh-CN')}`;
    outBody = { code:0, msg, data:{ cash_cents: cashAfter, margin_cents: cashAfter, wallet_cents: walletAfter, amount_cents: amt.toString(), dir, unlocked: parseBig1295(cashAfter)>0n, debt_cents: totalDebtCents(req.userId), debt_offset_cents: debtOffset, msg }, virtual:true };
    req.idemTxnFinalize(outBody, 200);
  });
  res.json(outBody);
} catch (e) { fail(res, e); } });
router.post('/order', (req, res) => { try { tick();
  if (cfgN('halt_all', 0)) throw Object.assign(new Error('市场熔断中，暂停交易'), { status: 400 });
  const r = inst(String(req.body.code || '')); if (!r || !r.enabled) throw Object.assign(new Error('标的不存在或已下架'), { status: 404 });
  if (r.halted) throw Object.assign(new Error('该标的停牌中'), { status: 400 });
  const sideMap = { buy: 'long', sell: 'short', long: 'long', short: 'short', call: 'call', put: 'put', bull: 'bull', bear: 'bear' };
  const side = sideMap[String(req.body.side || 'long').toLowerCase()];
  if (!side) throw Object.assign(new Error('交易方向不合法（buy/sell/long/short）'), { status: 400 });
  const type = String(req.body.type || 'market').toLowerCase();
  if (!['market', 'limit', 'stop', 'auction', 'iceberg'].includes(type)) throw Object.assign(new Error('委托类型不合法'), { status: 400 });
  const qty = Number(req.body.qty); if (!validQty(qty)) throw Object.assign(new Error('数量不合法'), { status: 400 });
  if (['stock', 'etf', 'cb'].includes(r.market) && !Number.isInteger(qty)) throw Object.assign(new Error('股票/ETF/转债数量须为正整数（股）'), { status: 400 });
  if (type !== 'market' || req.body.price != null && Number(req.body.price) > 0 && type !== 'market') { const _p = Number(req.body.price); if (!(_p > 0)) throw Object.assign(new Error('限价必须大于 0'), { status: 400 }); validateBookPrice(r, _p); }
  const _levRaw = Number(req.body.lev == null ? 1 : req.body.lev);
  if (!Number.isFinite(_levRaw) || _levRaw < 1 || _levRaw > (r.lev_max || 1)) throw Object.assign(new Error('杠杆倍数不合法（1-' + (r.lev_max || 1) + '），不会静默钳制'), { status: 400 }); /* fix1302 */
  const lev = Math.floor(_levRaw);
  const margin_mode = req.body.margin_mode === 'cross' ? 'cross' : 'isolated';
  const { trail_pct, trail_activation } = parseTrail(req.body);
  const kind = req.body.perp || req.body.kind === 'perp' ? 'perp'
    : (side === 'call' || side === 'put') ? 'option' : (side === 'bull' || side === 'bear') ? 'warrant' : 'spot';
  const _ik118 = String(req.body.idem_key || req.headers['idempotency-key'] || '').slice(0, 64); const idem = _ik118 ? 'order:' + _ik118 : '';
  if (idem) { const hit = db.prepare('SELECT result FROM t118_idem WHERE user_id=? AND k=?').get(req.userId, idem);
    if (hit) return ok(res, { ...unwrapResult(JSON.parse(hit.result), req.body), idempotent: true }); }
  let result;
  T.withTxn(() => {
    /* v1.23.16 卖出三分支：有 多头持仓先平仓（不查现金），无持仓才开空 */
    if (String(req.body.side||'').toLowerCase()==='sell' && kind==='spot' && type==='market') {
      const longs = db.prepare("SELECT * FROM t118_pos WHERE user_id=? AND code=? AND status='open' AND side!='short' AND (kind='spot' OR kind IS NULL) ORDER BY id").all(req.userId, r.code);
      const held = longs.reduce((s,x)=>s+x.qty,0);
      if (held > 0) {
        if (qty > held + 1e-9) throw Object.assign(new Error('卖出数量超过持仓 '+held+'，差 '+(qty-held)+' 股；如需做空请用 short 方向'), {status:400});
        let remain = qty, pnl=0, back=0; const closedIds=[];
        for (const pos of longs) { if (remain<=1e-9) break;
          assertCloseable(pos, now()); // T+1 文案含原因/时间/例外
          const take = Math.min(remain, pos.qty);
          if (take < pos.qty - 1e-9) { // 部分平：先拆出剩余仓位，再平原仓的卖出部分
            const frac = take/pos.qty, remMargin = pos.margin_cents - Math.round(pos.margin_cents*frac);
            db.prepare(`INSERT INTO t118_pos(user_id,code,side,qty,entry,lev,margin_cents,tp,sl,kind,strike,expiry,created_at,margin_mode,peak_price,trail_pct,combo_id,premium_cents,contract_month,funding_last_at,available_at,strategy,borrow_qty,trail_activation)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)`).run(pos.user_id,pos.code,pos.side,pos.qty-take,pos.entry,pos.lev,remMargin,pos.tp,pos.sl,pos.kind,pos.strike,pos.expiry,pos.created_at,pos.margin_mode,pos.peak_price,pos.trail_pct,pos.combo_id,pos.premium_cents,pos.contract_month,pos.funding_last_at,pos.available_at,pos.strategy,pos.trail_activation);
            db.prepare('UPDATE t118_pos SET qty=?,margin_cents=? WHERE id=?').run(take, pos.margin_cents-remMargin, pos.id);
            pos.qty=take; pos.margin_cents=pos.margin_cents-remMargin;
          }
          const cr = closePos(pos, r.price, 'sell_close'); pnl+=cr.pnl_cents; back+=cr.back_cents; closedIds.push(pos.id); remain-=take;
        }
        result = { action:'sell_close', closed_position_ids:closedIds, qty, price:r.price, pnl_cents:pnl, back_cents:back, cash_cents:acc(req.userId).cash_cents };
        if (idem) db.prepare('INSERT OR IGNORE INTO t118_idem(user_id,k,result) VALUES(?,?,?)').run(req.userId,idem,JSON.stringify(wrapResult(result, req.body))) /* fix1298 t118_idem无created_at列,旧写法卖出平仓必500 */;
        return;
      }
    }
    const sessionClosed = !!cfgN('session_closed', 0);
    if (type === 'auction' || req.body.auction || sessionClosed) {
      // 集合竞价/非交易时段预埋单:入队冻结,统一撮合价成交(后台或开盘触发)
      result = createBookOrder(req.userId, { ...req.body, code: r.code, side, qty, lev, margin_mode, trail_pct, trail_activation,
        price: Number(req.body.price) > 0 ? Number(req.body.price) : r.price }, 'auction');
      if (sessionClosed && type !== 'auction') result.session_closed = true;
    } else if (type === 'iceberg' || req.body.iceberg || Number(req.body.display_qty) > 0) {
      result = createBookOrder(req.userId, { ...req.body, code: r.code, side, qty, lev, margin_mode, trail_pct, trail_activation }, 'iceberg');
    } else if (req.body.match === 'player' || req.body.match === 'book' || type === 'limit' && req.body.book) {
      result = createBookOrder(req.userId, { ...req.body, code: r.code, side, qty, lev, margin_mode, trail_pct, trail_activation }, 'book');
    } else if (type !== 'market') { const price = Number(req.body.price); if (!(price > 0)) throw Object.assign(new Error('委托价不合法'), { status: 400 });
      validateLimitPrice(r, price); // 超涨跌停价拒绝
      /* legacy 条件单下单即冻结保证金+手续费（与对手盘同口径），防多单超额占用同一笔现金；
         现货做空同时预留融券券源。巡检成交时冻结金转保证金、差额退回，撤单全额退款。 */
      let frozen = freezeCentsFor(r, side, price, qty, kind === 'spot' || kind === 'perp' ? lev : 1);
      let borrowPlan = null;
      if (side === 'short' && kind === 'spot' && needsBorrow(r)) {
        borrowPlan = planBorrow(req.userId, r, qty, price);
        frozen = Math.max(frozen, borrowPlan.margin_floor_cents + Math.ceil(price * qty * 100 * (r.fee_bp || 5) / 10000));
      }
      const a = acc(req.userId);
      if (a.cash_cents < frozen) throw Object.assign(new Error('交易账户余额不足冻结委托保证金，先从钱包转入'), { status: 400 });
      db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-?,frozen_cents=COALESCE(frozen_cents,0)+? WHERE user_id=? AND cash_cents>=?')
        .run(frozen, frozen, req.userId, frozen);
      const info = db.prepare(`INSERT INTO t118_orders(user_id,code,side,type,price,qty,lev,created_at,match_mode,margin_mode,trail_pct,kind,queue_at,frozen_cents,borrow_qty,trail_activation)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(req.userId, r.code, side, type, price, qty, lev, now(), 'legacy', margin_mode, trail_pct, kind, now(),
          frozen, borrowPlan ? qty : 0, trail_activation);
      if (borrowPlan) commitBorrow(req.userId, r, qty, borrowPlan.proceeds_cents);
      ledger(req.userId, 'freeze', -frozen, r.code, '条件委托冻结 ' + side + ' ' + qty + ' @' + price);
      result = { order_id: Number(info.lastInsertRowid), pending: true, frozen_cents: frozen };
    } else {
      const lim = limitPrices(r);
      if (lim.pct > 0 && side === 'long' && r.price >= lim.up - 1e-9) {
        // 封涨停:市价买单进封单队列排队,不直接成交
        result = createBookOrder(req.userId, { code: r.code, side, qty, lev, margin_mode, trail_pct, trail_activation, price: lim.up }, 'book');
        result.sealed_queue = true; result.note = '封涨停排队中，等待卖盘或开板';
      } else if (lim.pct > 0 && side === 'short' && r.price <= lim.down + 1e-9) {
        result = createBookOrder(req.userId, { code: r.code, side, qty, lev, margin_mode, trail_pct, trail_activation, price: lim.down }, 'book');
        result.sealed_queue = true; result.note = '封跌停排队中，等待买盘或开板';
      } else {
        const slip = (r.vol_bp / 10000) * (qty > 10000 ? 3 : 1) * Math.random();
        const price = clampToLimit(r, +(r.price * (1 + (side === 'short' ? -slip : slip))).toFixed(6));
        result = openPos(req.userId, r, side, qty, kind === 'spot' || kind === 'perp' ? lev : 1, price,
          { tp: Number(req.body.tp) || 0, sl: Number(req.body.sl) || 0, kind, margin_mode, trail_pct, trail_activation,
            strike: kind === 'option' ? r.price : kind === 'warrant' ? r.price * (side === 'bull' ? 0.92 : 1.08) : 0,
            expiry: kind === 'option' ? now() + 7 * 86400000 : 0 });
      }
    }
    if (idem) db.prepare('INSERT OR IGNORE INTO t118_idem(user_id,k,result) VALUES(?,?,?)').run(req.userId, idem, JSON.stringify(wrapResult(result, req.body)));
  }); ok(res, result);
} catch (e) { fail(res, e); } });
router.post('/close', idemMiddleware(req => 'trade118:close:' + ((req.body || {}).position_id || (req.body || {}).combo_id || '')), (req, res) => { try { tick();
  if (req.body.combo_id) { let out; T.withTxn(() => { out = closeComboInternal(String(req.body.combo_id), null, 'close', req.userId); }); return ok(res, out); }
  const p = db.prepare("SELECT * FROM t118_pos WHERE id=? AND user_id=? AND status='open'").get(Number(req.body.position_id), req.userId);
  if (!p) throw Object.assign(new Error('持仓不存在'), { status: 404 });
  assertCloseable(p, now()); // T+1 当日不可平 / 组合腿须整体平
  const r = inst(p.code); let out; T.withTxn(() => { out = closePos(p, r ? r.price : p.entry, 'close'); }); ok(res, out);
} catch (e) { fail(res, e); } });
router.post('/cancel', idemMiddleware(req => 'trade118:cancel:' + ((req.body || {}).order_id || '')), (req, res) => { try {
  let out; T.withTxn(() => { out = cancelBookOrder(req.userId, Number(req.body.order_id)); });
  ok(res, out); } catch (e) { fail(res, e); } });
router.post('/stake', idemMiddleware('trade118:stake'), (req, res) => { try { tick(); assertTradeOpen('质押');
  const r = inst(String(req.body.code || ''));
  if (!r) throw Object.assign(new Error('标的不存在'), { status: 404 });
  if (r.halted) throw Object.assign(new Error('该标的停牌中'), { status: 400 });
  const qty = Number(req.body.qty), days = Math.max(1, Math.min(365, Math.floor(Number(req.body.days) || 30)));
  const cost = Math.ceil(qty * r.price * 100); const a = acc(req.userId);
  if (!validQty(qty) || !safeCents(cost) || a.cash_cents < cost) throw Object.assign(new Error('余额不足或数量不合法'), { status: 400 });
  let stakeId = 0, outData;
  T.withTxn(() => { const upd = db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-? WHERE user_id=? AND cash_cents>=?').run(cost, req.userId, cost);
    if (!upd.changes) throw Object.assign(new Error('余额不足'), { status: 400 });
    const info = db.prepare('INSERT INTO t118_stake(user_id,code,qty,apy_bp,unlock_at,created_at,principal_cents) VALUES(?,?,?,?,?,?,?)')
      .run(req.userId, r.code, qty, cfgN('stake_apy_bp', 1200), now() + days * 86400000, now(), cost);
    stakeId = Number(info.lastInsertRowid);
    ledger(req.userId, 'stake', -cost, r.code, '质押锁仓' + days + '天 本金' + (cost / 100).toFixed(2) + '到期返还');
    outData = { ok: true, stake_id: stakeId, principal_cents: cost, unlock_days: days };
    req.idemTxnFinalize({ code: 0, msg: '操作成功', data: outData, virtual: true, notice: '纯虚拟模拟，非真实金融市场，不构成投资建议' }, 200); /* fix1300 同事务 */
  });
  ok(res, outData); } catch (e) { fail(res, e); } });
/* 排行榜隐私：默认不公开现金精确值给他人（自己恒可见；他人只见名次+脱敏区间），
   用户可 POST /rank/privacy 主动公开（rank_public，默认关）。登录账号 account 不再下发。 */
function cashRangeLabel(cents) {
  const y = (cents || 0) / 100;
  const tiers = [[1e8, '¥1亿+'], [1e7, '¥1000万–1亿'], [1e6, '¥100万–1000万'], [1e5, '¥10万–100万'],
    [1e4, '¥1万–10万'], [1e3, '¥1000–1万'], [0, '¥1000以下']];
  for (const [min, label] of tiers) if (y >= min) return label;
  return '¥1000以下';
}
router.get('/rank', (req, res) => { tick();
  const me = acc(req.userId);
  const rows = db.prepare(`SELECT a.user_id,u.username,a.cash_cents,COALESCE(a.rank_public,0) rank_public
    FROM t118_acc a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.cash_cents DESC LIMIT 50`).all();
  const items = rows.map((r, i) => {
    const isMe = r.user_id === req.userId;
    const visible = isMe || !!r.rank_public;
    return { rank: i + 1, user_id: r.user_id, username: r.username || '玩家', is_me: isMe,
      rank_public: !!r.rank_public,
      cash_cents: visible ? r.cash_cents : null,
      equity_cents: visible ? r.cash_cents : null,
      cash_range: cashRangeLabel(r.cash_cents) };
  });
  res.json({ items, my_rank_public: !!(me && me.rank_public),
    note: '默认不公开现金精确值（他人只见名次与脱敏区间），可在排行榜处切换公开' });
});
router.post('/rank/privacy', (req, res) => { try {
  const on = req.body.rank_public === true || req.body.rank_public === 1 || req.body.rank_public === '1';
  acc(req.userId);
  db.prepare('UPDATE t118_acc SET rank_public=? WHERE user_id=?').run(on ? 1 : 0, req.userId);
  ok(res, { rank_public: on });
} catch (e) { fail(res, e); } });
router.get('/announce', (req, res) => res.json({ items: db.prepare('SELECT * FROM t118_ann ORDER BY id DESC LIMIT 50').all() }));
router.post('/airdrop/claim', (req, res) => { try {
  const day = new Date().toISOString().slice(0, 10); const k = 'airdrop_' + day;
  if (db.prepare('SELECT 1 FROM t118_idem WHERE user_id=? AND k=?').get(req.userId, k)) throw Object.assign(new Error('今日空投已领取'), { status: 400 });
  const amt = Math.round((cfgN('airdrop_yuan', 88)) * 100 * (0.5 + Math.random()));
  T.withTxn(() => { acc(req.userId); db.prepare('UPDATE t118_acc SET cash_cents=cash_cents+? WHERE user_id=?').run(amt, req.userId);
    db.prepare('INSERT INTO t118_idem(user_id,k,result) VALUES(?,?,?)').run(req.userId, k, '{}'); ledger(req.userId, 'airdrop', amt, '', '每日随机空投'); });
  ok(res, { amount_cents: amt }); } catch (e) { fail(res, e); } });

/* ---------- 后台 ---------- */
const admin = express.Router(); admin.use(adminAuth);
admin.use((req, res, next) => hasPerm(req.admin, 'stock') ? next() : res.status(403).json({ code: 403, msg: '无股票/交易权限' }));
admin.get('/overview', (req, res) => { tick(); ok(res, {
  instruments: db.prepare('SELECT COUNT(*) c FROM t118_inst').get().c,
  by_market: db.prepare('SELECT market,COUNT(*) c FROM t118_inst GROUP BY market').all(),
  accounts: db.prepare('SELECT COUNT(*) c,COALESCE(SUM(cash_cents),0) cash FROM t118_acc').get(),
  open_positions: db.prepare("SELECT COUNT(*) c FROM t118_pos WHERE status='open'").get().c,
  liquidations: db.prepare("SELECT COUNT(*) c FROM t118_ledger WHERE type='liquidate'").get().c,
  halt_all: cfgN('halt_all', 0), mood_bp: cfgN('mood_bp', 0), session_closed: cfgN('session_closed', 0),
  amm_pools: db.prepare('SELECT COUNT(*) c FROM t118_pool').get().c,
  ieo_open: db.prepare("SELECT COUNT(*) c FROM t118_ieo WHERE status='open'").get().c,
  auction_queued: db.prepare("SELECT COUNT(*) c FROM t118_orders WHERE status='auction'").get().c,
  book_open: db.prepare("SELECT COUNT(*) c FROM t118_orders WHERE status IN ('pending','partial') AND match_mode IN ('book','iceberg')").get().c,
  funding_rate_bp: fundingRateBp(), virtual: true }); });
admin.get('/instruments', (req, res) => { tick(); const m = String(req.query.market || ''), q = String(req.query.q || '').trim();
  const where = []; const args = [];
  if (m) { where.push('market=?'); args.push(m); }
  if (q) { where.push('(name LIKE ? OR code LIKE ?)'); const like = '%' + q.replace(/[%_\\]/g, '\\$&') + '%'; args.push(like, like); }
  const rows = db.prepare('SELECT * FROM t118_inst' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY market,code LIMIT 500').all(...args);
  ok(res, { items: rows }); });
admin.post('/instrument', (req, res) => { const b = req.body;
  const code = String(b.code || '').trim().slice(0, 32); if (!code) return fail(res, Object.assign(new Error('代码必填'), { status: 400 }));
  const old = inst(code);
  const price = Number(b.price) > 0 ? Number(b.price) : (old ? old.price : 1);
  db.prepare(`INSERT INTO t118_inst(code,market,name,price,prev_close,supply,vol_bp,lev_max,fee_bp,enabled,color,updated_at,
    board,contract_month,expiry,t_plus,limit_pct)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET market=excluded.market,name=excluded.name,
    price=excluded.price,prev_close=excluded.prev_close,supply=excluded.supply,vol_bp=excluded.vol_bp,lev_max=excluded.lev_max,
    fee_bp=excluded.fee_bp,enabled=excluded.enabled,updated_at=excluded.updated_at,board=excluded.board,
    contract_month=excluded.contract_month,expiry=excluded.expiry,t_plus=excluded.t_plus,limit_pct=excluded.limit_pct`)
    .run(code, String(b.market || (old && old.market) || 'crypto'), String(b.name || (old && old.name) || code).slice(0, 40), price,
      Number(b.prev_close) > 0 ? Number(b.prev_close) : (old ? old.prev_close : price),
      Number(b.supply) >= 0 && b.supply != null ? Number(b.supply) : (old ? old.supply : 1e8),
      Math.max(1, Math.min(2000, Number(b.vol_bp) || (old && old.vol_bp) || 100)),
      Math.max(1, Math.min(100, Number(b.lev_max) || (old && old.lev_max) || 5)),
      Math.max(0, Math.min(500, b.fee_bp != null ? Number(b.fee_bp) : (old ? old.fee_bp : 5))),
      b.enabled === false || b.enabled === 0 ? 0 : 1, COLORS[code.length % COLORS.length], now(),
      String(b.board || (old && old.board) || '').slice(0, 16),
      String(b.contract_month || (old && old.contract_month) || '').slice(0, 8),
      Number(b.expiry) > 0 ? Number(b.expiry) : (old ? old.expiry || 0 : 0),
      b.t_plus != null ? Math.max(-1, Math.min(5, Math.floor(Number(b.t_plus)))) : (old && old.t_plus != null ? old.t_plus : -1),
      b.limit_pct != null ? Math.max(-1, Math.min(100, Number(b.limit_pct))) : (old && old.limit_pct != null ? old.limit_pct : -1));
  writeLog(req.admin.id, 'trade118_instrument', 'trade118', 0, {detail:code}, req.ip); ok(res, { inst: pubInst(inst(code)), raw: inst(code) }); });
admin.post('/price', (req, res) => { const r = inst(String(req.body.code || '')); const p = Number(req.body.price);
  if (!r || !(p > 0)) return fail(res, Object.assign(new Error('标的或价格不合法'), { status: 400 }));
  const cp = clampToLimit(r, p);
  db.prepare('UPDATE t118_inst SET price=?,updated_at=? WHERE code=?').run(cp, now(), r.code);
  writeLog(req.admin.id, 'trade118_price', 'trade118', 0, {detail:r.code + '=' + cp}, req.ip); patrol();
  ok(res, { inst: pubInst(inst(r.code)), clamped: cp !== p, limit_up: limitPrices(r).up, limit_down: limitPrices(r).down }); });
admin.post('/event', (req, res) => { const { code, market: mkt, kind, title } = req.body;
  let pct = Number(req.body.pct); if (!Number.isFinite(pct)) pct = kind === 'bad' ? -8 : kind === 'black_swan' ? -25 : kind === 'pin_down' ? -15 : kind === 'pin_up' ? 15 : 8;
  /* 方向由事件类型决定（后台填幅度为正数）：利空/向下插针/黑天鹅必跌，利好/向上插针必涨，
     避免「利空 +5%」反而涨价。 */
  if (['bad', 'pin_down', 'black_swan'].includes(kind)) pct = -Math.abs(pct);
  else if (['good', 'pin_up'].includes(kind)) pct = Math.abs(pct);
  const rows = code ? [inst(String(code))].filter(Boolean) : db.prepare('SELECT * FROM t118_inst WHERE market=?').all(String(mkt || 'crypto'));
  // 跨市场联动：原油->化工、黄金反向等简化映射
  const link = { FC13: ['FC40', 'FC41'], XAUUSD: ['FC7', 'FC8'] };
  let extra = []; rows.forEach(r => (link[r.code] || []).forEach(c => { const x = inst(c); if (x) extra.push(x); }));
  const upd = db.prepare('UPDATE t118_inst SET price=?,updated_at=? WHERE code=?');
  rows.forEach(r => upd.run(clampToLimit(r, r.price * (1 + pct / 100)), now(), r.code));
  extra.forEach(r => upd.run(clampToLimit(r, r.price * (1 + pct / 200)), now(), r.code));
  db.prepare('INSERT INTO t118_ann(title,body,created_at) VALUES(?,?,?)').run(String(title || '市场事件').slice(0, 80), (code || mkt || '') + ' ' + pct + '%', now());
  writeLog(req.admin, 'trade118_event', (code || mkt) + ' ' + pct + '%'); patrol(); ok(res, { affected: rows.length + extra.length, pct }); });
admin.post('/airdrop', (req, res) => { const r = inst(String(req.body.code || '')); const qty = Number(req.body.qty);
  if (!r || !validQty(qty) || !safeCents(qty * r.price * 100)) return fail(res, Object.assign(new Error('标的或数量不合法'), { status: 400 }));
  let users = db.prepare('SELECT user_id FROM t118_acc').all().map(x => x.user_id);
  if (req.body.mode === 'random') users = users.filter(() => Math.random() < 0.3);
  if (req.body.mode === 'holders') users = db.prepare("SELECT DISTINCT user_id FROM t118_pos WHERE code=? AND status='open'").all(r.code).map(x => x.user_id);
  const amt = Math.round(qty * r.price * 100);
  T.withTxn(() => users.forEach(uid => { db.prepare('UPDATE t118_acc SET cash_cents=cash_cents+? WHERE user_id=?').run(amt, uid); ledger(uid, 'airdrop_admin', amt, r.code, '站长空投'); }));
  db.prepare('INSERT INTO t118_ann(title,body,created_at) VALUES(?,?,?)').run('空投发放', r.name + ' 每人 ' + qty, now());
  writeLog(req.admin.id, 'trade118_airdrop', 'trade118', 0, {detail:r.code + ' x' + users.length}, req.ip); ok(res, { users: users.length, amount_cents: amt }); });
admin.post('/config', (req, res) => { const k = String(req.body.key || ''); if (!/^[a-z_]+$/.test(k)) return fail(res, Object.assign(new Error('key不合法'), { status: 400 }));
  setCfg(k, req.body.value); writeLog(req.admin.id, 'trade118_config', 'trade118', 0, {detail:k + '=' + req.body.value}, req.ip); ok(res, { key: k, value: cfg(k, '') }); });
admin.post('/halt', (req, res) => { if (req.body.code) db.prepare('UPDATE t118_inst SET halted=? WHERE code=?').run(req.body.halted ? 1 : 0, String(req.body.code));
  else setCfg('halt_all', req.body.halted ? 1 : 0);
  writeLog(req.admin, 'trade118_halt', String(req.body.code || 'ALL')); ok(res, { ok: true }); });
admin.get('/users', (req, res) => ok(res, { items: db.prepare(`SELECT a.*,u.username,u.account,
  (SELECT COUNT(*) FROM t118_pos p WHERE p.user_id=a.user_id AND p.status='open') positions
  FROM t118_acc a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.cash_cents DESC LIMIT 200`).all() }));


/* ================= v1.18.1 补齐：以下全部纯虚拟模拟 ================= */
const VIRTUAL_NOTICE = '纯虚拟模拟，非真实金融市场，不构成投资建议';
const err1181 = (msg, status) => Object.assign(new Error(msg), { status: status || 400 });
const EPS = 1e-9;
/* 熔断统一守卫：halt_all 时暂停一切新开仓类交易（普通/永续/对手盘/冰山/竞价/AMM兑换与加池/
   期权组合/IEO申购/质押/融券/队列）；平仓、撤单、撤池、领分红等退出动作不受熔断阻拦。 */
function assertTradeOpen(what) {
  if (cfgN('halt_all', 0)) throw err1181('市场熔断中，暂停' + (what || '交易'));
}
/* 追踪止盈参数统一解析：兼容 trail_pct 与前端 trailing_tp{activation_price,pct}/
   trailing_tp_pct/trailing_activation_price，任一别名都真正落库生效，不再静默丢弃。 */
function parseTrail(body) {
  body = body || {};
  const tp = (body.trailing_tp && typeof body.trailing_tp === 'object') ? body.trailing_tp
    : (body.trailing && typeof body.trailing === 'object') ? body.trailing : {};
  const pctRaw = body.trail_pct != null ? body.trail_pct
    : body.trailing_tp_pct != null ? body.trailing_tp_pct
    : body.trailing_pct != null ? body.trailing_pct
    : tp.pct != null ? tp.pct : tp.percent;
  const actRaw = body.trail_activation != null ? body.trail_activation
    : body.trailing_activation_price != null ? body.trailing_activation_price
    : body.trail_activation_price != null ? body.trail_activation_price
    : tp.activation_price != null ? tp.activation_price : tp.activation;
  const pct = pctRaw == null || pctRaw === '' ? 0 : Number(pctRaw);
  const act = actRaw == null || actRaw === '' ? 0 : Number(actRaw);
  if (!(pct >= 0 && pct < 100)) throw err1181('追踪止盈回撤比例须在 0~100% 之间（不含100）');
  if (!(act >= 0) || !Number.isFinite(act)) throw err1181('追踪止盈激活价不合法');
  if (act > 0 && !(pct > 0)) throw err1181('设置追踪止盈激活价时须同时设置回撤比例');
  return { trail_pct: pct, trail_activation: act };
}
/* ---------- 普通做空融券券源（与 /credit/short 同一监管口径） ---------- */
function needsBorrow(r) { return !!r && ['stock', 'etf', 'cb', 'crypto'].includes(r.market); }
function borrowMarginFloor(r, qty, price) {
  const borrow = ensureBorrow(r.code);
  const marginBp = borrow.margin_ratio_bp >= 0 ? borrow.margin_ratio_bp : cfgN('credit_margin_bp', 5000);
  return Math.ceil(qty * price * 100 * marginBp / 10000);
}
function planBorrow(uid, r, qty, price) {
  if (!cfgN('credit_on', 1) || cfgN('credit_global_off', 0)) throw err1181('融券业务已暂停（监管关闭），普通做空同步暂停');
  assertTradeOpen('融券卖出');
  let cr = creditRow(uid);
  if (!cr) { creditOpen(uid); cr = creditRow(uid); }
  if (cr.status === 'frozen') throw err1181('你的融券账户已被监管冻结');
  if (totalDebtCents(uid) > 0) throw err1181('有未还清欠款 ¥' + (totalDebtCents(uid) / 100).toFixed(2) + '，先抵扣还清再做空');
  const borrow = ensureBorrow(r.code);
  if (borrow.paused) throw err1181('该标的融券已被监管暂停，普通做空同步暂停');
  const naked = !!cfgN('credit_naked_on', 0);
  const available = borrow.total_qty - borrow.borrowed_qty;
  if (!naked && qty > available + EPS) throw err1181('券源不足：可借 ' + Math.max(0, available) + '，申请 ' + qty + '（裸卖空当前关闭）');
  const proceeds = Math.round(qty * price * 100);
  const day = new Date().toISOString().slice(0, 10);
  const dailyUsed = cr.daily_date === day ? cr.daily_short_cents : 0;
  const dailyLimit = cfgN('credit_daily_limit_cents', 0); // 默认不限，站长显式设 >0 才拦截
  if (dailyLimit > 0 && dailyUsed + proceeds > dailyLimit)
    throw err1181('超过单日融券限额 ' + (dailyLimit / 100).toFixed(2) + ' 元（今日已用 ' + (dailyUsed / 100).toFixed(2) + '）');
  return { proceeds_cents: proceeds, margin_floor_cents: borrowMarginFloor(r, qty, price), available_qty: Math.max(0, available) };
}
function commitBorrow(uid, r, qty, proceedsCents) {
  db.prepare('UPDATE t118_borrow_stock SET borrowed_qty=borrowed_qty+?,updated_at=? WHERE code=?').run(qty, now(), r.code);
  const day = new Date().toISOString().slice(0, 10);
  const cr = creditRow(uid);
  const dailyUsed = cr && cr.daily_date === day ? cr.daily_short_cents : 0;
  db.prepare('UPDATE t118_credit SET daily_date=?,daily_short_cents=? WHERE user_id=?').run(day, dailyUsed + Math.round(proceedsCents || 0), uid);
}
function releaseBorrow(code, qty) {
  if (!(qty > 0)) return;
  try { db.prepare('UPDATE t118_borrow_stock SET borrowed_qty=MAX(0,borrowed_qty-?),updated_at=? WHERE code=?').run(qty, now(), code); } catch {}
}

/* ---------- 板块 / 涨跌停 / T+1 ---------- */
function boardOf(r) {
  const b = String((r && r.board) || '').trim().toLowerCase();
  const alias = { main: 'main', '主板': 'main', gem: 'gem', '创业板': 'gem', star: 'star', '科创板': 'star', bse: 'bse', '北交所': 'bse', '北交': 'bse', none: 'none', hk: 'hk', us: 'us' };
  if (alias[b]) return alias[b];
  if (!r || r.market !== 'stock') return 'none';
  const parts = String(r.code).split(':');
  if (parts[1] === 'HK') return 'hk';
  if (parts[1] === 'US') return 'us';
  const digits = (parts[parts.length - 1] || '').replace(/\D/g, '');
  if (/^(300|301)/.test(digits)) return 'gem';
  if (/^(688|689)/.test(digits)) return 'star';
  if (/^(920|43|83|87|88)/.test(digits)) return 'bse';
  return 'main';
}
function limitPctOf(r) {
  /* v1.23.16 294品种逐类限幅：主板10/创业科创20/北交30/ST5/可转债20/ETF10/期货8，加密外汇不限 */
  const mktCap = { cb: 20, etf: 10, future: 8, crypto: 20, fx: 5, forex: 5, commodity: 10, index: 3 }[r && r.market] || 0;
  if (mktCap) return (r && r.limit_pct > 0) ? Math.min(mktCap, Number(r.limit_pct)) : mktCap;
  const boardCap = { main: 10, gem: 20, star: 20, bse: 30, hk: 10, us: 7 }[boardOf(r)] || 10; /* 港股VCM等价10/美股LULD等价7，全品种非0 */
  if (/ST/i.test((r && r.name) || '') && boardCap) return Math.min(5, boardCap);
  if (r && r.limit_pct != null && Number(r.limit_pct) > 0) return boardCap ? Math.min(boardCap, Number(r.limit_pct)) : Number(r.limit_pct);
  return { main: 10, gem: 20, star: 20, bse: 30, hk: 10, us: 7 }[boardOf(r)] || 10;
}
function limitPrices(r) {
  const pct = limitPctOf(r); const prev = (r && (r.prev_close || r.price)) || 0;
  if (!pct || !prev) return { board: boardOf(r), pct: 0, up: 0, down: 0 };
  const round2 = v => Math.round(v * 100) / 100;
  return { board: boardOf(r), pct, up: round2(prev * (1 + pct / 100)), down: round2(prev * (1 - pct / 100)) };
}
function clampToLimit(r, p) {
  const lim = limitPrices(r);
  if (!lim.pct) return p;
  return Math.min(lim.up, Math.max(lim.down, p));
}
function validateLimitPrice(r, price) {
  const lim = limitPrices(r);
  if (lim.pct && (price > lim.up + EPS || price < lim.down - EPS))
    throw err1181(`委托价超出涨跌停范围（${lim.board} ±${lim.pct}%：跌停 ${lim.down} ~ 涨停 ${lim.up}），已拒绝`);
  return lim;
}
/* 对手盘/冰山/集合竞价委托价偏离带：市价 ±20% 与涨跌停带取更严者（交集）。
   只限价格偏离、不设数量上限（股票购买无上限口径不变）。 */
function bookPriceBand(r) {
  const lim = limitPrices(r);
  let lo = r.price * 0.8, hi = r.price * 1.2;
  if (lim.pct) { lo = Math.max(lo, lim.down); hi = Math.min(hi, lim.up); }
  return { lo, hi, lim };
}
function validateBookPrice(r, price) {
  validateLimitPrice(r, price);
  const band = bookPriceBand(r);
  if (!(price > 0) || price < band.lo - EPS || price > band.hi + EPS)
    throw err1181('委托价偏离市价超过 ±20%（市价 ' + r.price + '，允许 ' + (+band.lo.toFixed(6)) + ' ~ ' + (+band.hi.toFixed(6)) + '，与涨跌停取更严者），已拒绝');
  return band;
}
function tPlusOf(r) {
  if (r && r.t_plus != null && Number(r.t_plus) >= 0) return Number(r.t_plus);
  if (!r) return 0;
  return (r.market === 'stock' || r.market === 'etf') ? 1 : 0; // 股票/ETF T+1；可转债/加密/期货/外汇 T+0
}
function nextDayStart(ts) { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime() + 86400000; }
function canClose(p, ts) { return !p.combo_id && (!p.available_at || ts >= p.available_at); }
function assertCloseable(p, ts) {
  if (p.combo_id) throw err1181('期权组合持仓须整体平仓（传 combo_id），不能单独平一条腿');
  if (p.available_at && ts < p.available_at)
    throw err1181('T+1：股票当日买入不可平仓，次日（' + new Date(p.available_at).toLocaleString('zh-CN') + '后）可平；可转债/加密为 T+0');
  return true;
}

/* ---------- 玩家对手盘 / 冰山 / 集合竞价 ---------- */
let queueSeq1181 = 0;
const nextQueueAt = () => now() * 1000 + (queueSeq1181++ % 1000);
function orderView(o) {
  if (!o) return o;
  const remaining = Math.max(0, o.qty - (o.filled_qty || 0));
  return { ...o, remaining_qty: +remaining.toFixed(8),
    display_remaining: o.display_remaining != null ? o.display_remaining : remaining,
    hidden_qty: +Math.max(0, remaining - (o.display_remaining != null ? o.display_remaining : remaining)).toFixed(8),
    pending: o.status === 'pending' || o.status === 'partial' || o.status === 'auction' };
}
function freezeCentsFor(r, side, price, qty, lev) {
  const ref = side === 'short' ? Math.max(price, r.price) : price; // 空头按较高参考价冻结，防成交价更高时保证金不够
  const frozen = Math.ceil(ref * qty * 100 / lev) + Math.ceil(ref * qty * 100 * (r.fee_bp || 5) / 10000);
  if (!safeCents(frozen)) throw err1181('金额过大超出可结算范围（防溢出），请拆分下单');
  return frozen;
}
function createBookOrder(uid, body, mode) {
  assertTradeOpen(mode === 'auction' ? '集合竞价委托' : mode === 'iceberg' ? '冰山委托' : '对手盘委托');
  const r = inst(String(body.code || ''));
  if (!r || !r.enabled) throw err1181('标的不存在或已下架', 404);
  if (r.halted) throw err1181('该标的停牌中');
  const side = body.side === 'short' || body.side === 'sell' ? 'short' : 'long';
  const qty = Number(body.qty); if (!validQty(qty)) throw err1181('数量不合法');
  const price = Number(body.price) > 0 ? Number(body.price) : r.price;
  validateBookPrice(r, price); // 对手盘/冰山/竞价统一偏离带
  const lev = Math.max(1, Math.min(r.lev_max || 1, Math.floor(Number(body.lev) || 1)));
  const isIce = mode === 'iceberg';
  let display = qty;
  if (isIce) { display = Number(body.display_qty) > 0 ? Math.min(qty, Number(body.display_qty)) : Math.max(qty / 10, Math.min(qty, 1)); }
  let frozen = freezeCentsFor(r, side, price, qty, lev);
  const trail = parseTrail(body);
  /* 对手盘/冰山/竞价的现货卖空挂单即预留融券券源（监管暂停/券源不足直接拒绝挂单），
     成交承接预留、撤单释放；冻结金同时覆盖融券保证金比例下限。 */
  let borrowPlan = null;
  if (side === 'short' && needsBorrow(r)) {
    borrowPlan = planBorrow(uid, r, qty, Math.max(price, r.price));
    frozen = Math.max(frozen, borrowPlan.margin_floor_cents
      + Math.ceil(Math.max(price, r.price) * qty * 100 * (r.fee_bp || 5) / 10000));
  }
  const a = acc(uid);
  if (a.cash_cents < frozen) throw err1181('交易账户余额不足冻结委托保证金，先从钱包转入');
  db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-?,frozen_cents=COALESCE(frozen_cents,0)+? WHERE user_id=? AND cash_cents>=?')
    .run(frozen, frozen, uid, frozen);
  const lim = limitPrices(r);
  const sealed = lim.pct && ((side === 'long' && price >= lim.up - EPS && r.price >= lim.up - EPS) ||
    (side === 'short' && price <= lim.down + EPS && r.price <= lim.down + EPS)) ? 1 : 0;
  const info = db.prepare(`INSERT INTO t118_orders(user_id,code,side,type,price,qty,lev,status,created_at,filled_qty,frozen_cents,
    display_qty,display_remaining,iceberg,auction,match_mode,margin_mode,trail_pct,queue_at,sealed,kind,borrow_qty,trail_activation)
    VALUES(?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(uid, r.code, side, mode === 'auction' ? 'auction' : isIce ? 'iceberg' : 'limit', price, qty, lev,
      mode === 'auction' ? 'auction' : 'pending', now(), frozen, display, display, isIce ? 1 : 0,
      mode === 'auction' ? 1 : 0, mode, body.margin_mode === 'cross' ? 'cross' : 'isolated',
      trail.trail_pct, nextQueueAt(), sealed, 'spot', borrowPlan ? qty : 0, trail.trail_activation);
  if (borrowPlan) commitBorrow(uid, r, qty, borrowPlan.proceeds_cents);
  ledger(uid, 'freeze', -frozen, r.code, (mode === 'auction' ? '集合竞价预埋' : isIce ? '冰山委托' : '限价委托') + '冻结 ' + side + ' ' + qty + ' @' + price);
  const orderId = Number(info.lastInsertRowid);
  let fills = [];
  if (mode === 'book' || mode === 'iceberg') fills = matchBook(r.code);
  const o = db.prepare('SELECT * FROM t118_orders WHERE id=?').get(orderId);
  return { order_id: orderId, order: orderView(o), pending: o.status === 'pending' || o.status === 'partial' || o.status === 'auction',
    queued: o.status === 'auction', sealed: !!o.sealed, frozen_cents: o.frozen_cents, fills,
    filled_qty: o.filled_qty, remaining_qty: Math.max(0, o.qty - o.filled_qty), virtual: true };
}
function openFromFrozen(o, fillQty, execPrice) {
  const r = inst(o.code);
  const remainingBefore = Math.max(EPS, o.qty - (o.filled_qty || 0));
  const release = fillQty >= remainingBefore - EPS ? (o.frozen_cents || 0)
    : Math.round((o.frozen_cents || 0) * fillQty / remainingBefore);
  let margin = Math.ceil(execPrice * fillQty * 100 / (o.lev || 1));
  const fee = Math.ceil(execPrice * fillQty * 100 * ((r && r.fee_bp) || 5) / 10000);
  let diff = release - margin - fee;
  const a = acc(o.user_id);
  if (diff < 0 && a.cash_cents < -diff) { margin = Math.max(0, release - fee); diff = release - margin - fee; } // 现金不够补差时降保证金，不扣成负数
  db.prepare('UPDATE t118_acc SET frozen_cents=MAX(0,COALESCE(frozen_cents,0)-?),cash_cents=cash_cents+? WHERE user_id=?')
    .run(release, diff, o.user_id);
  if (diff !== 0) ledger(o.user_id, diff > 0 ? 'unfreeze' : 'freeze_topup', diff, o.code,
    diff > 0 ? '成交释放冻结差额' : '成交保证金补差');
  const remainingBeforeQty = Math.max(EPS, o.qty - (o.filled_qty || 0));
  const borrowPart = (o.borrow_qty || 0) > 0
    ? (fillQty >= remainingBeforeQty - EPS ? o.borrow_qty : o.borrow_qty * fillQty / remainingBeforeQty) : 0;
  const pos = openPos(o.user_id, r, o.side, fillQty, o.lev || 1, execPrice,
    { margin_cents: margin, fee_cents: fee, no_deduct: true, margin_mode: o.margin_mode,
      trail_pct: o.trail_pct, trail_activation: o.trail_activation, kind: o.kind || 'spot',
      borrow_qty: borrowPart, note: '撮合成交' });
  return { ...pos, release_cents: release, refund_cents: Math.max(0, diff), borrow_qty: borrowPart };
}
function applyFillToOrder(o, fillQty) {
  const filled = (o.filled_qty || 0) + fillQty;
  const remaining = Math.max(0, o.qty - filled);
  const remainingBefore = Math.max(EPS, o.qty - (o.filled_qty || 0));
  const release = fillQty >= remainingBefore - EPS ? (o.frozen_cents || 0)
    : Math.round((o.frozen_cents || 0) * fillQty / remainingBefore);
  let displayRemaining = Math.max(0, (o.display_remaining != null ? o.display_remaining : o.qty) - fillQty);
  let queueAt = o.queue_at;
  if (o.iceberg && displayRemaining <= EPS && remaining > EPS) {
    displayRemaining = Math.min(o.display_qty || remaining, remaining); // 冰山显露片成交后自动补片，排到队尾
    queueAt = nextQueueAt();
  }
  const status = remaining <= EPS ? 'filled' : (o.status === 'auction' ? 'auction' : 'partial');
  const borrowLeft = remaining <= EPS ? 0
    : Math.max(0, (o.borrow_qty || 0) - ((o.borrow_qty || 0) * fillQty / remainingBefore));
  db.prepare('UPDATE t118_orders SET filled_qty=?,frozen_cents=?,display_remaining=?,queue_at=?,status=?,borrow_qty=? WHERE id=?')
    .run(filled, Math.max(0, (o.frozen_cents || 0) - release), displayRemaining, queueAt, status, borrowLeft, o.id);
  return db.prepare('SELECT * FROM t118_orders WHERE id=?').get(o.id);
}
function fillPair(bid, ask, fillQty, execPrice, mode) {
  const buyPos = openFromFrozen(bid, fillQty, execPrice);
  const sellPos = openFromFrozen(ask, fillQty, execPrice);
  const pairId = mode + ':' + buyPos.position_id + ':' + sellPos.position_id;
  db.prepare('UPDATE t118_pos SET pair_id=?,pair_peer_id=? WHERE id=?').run(pairId, sellPos.position_id, buyPos.position_id);
  db.prepare('UPDATE t118_pos SET pair_id=?,pair_peer_id=? WHERE id=?').run(pairId, buyPos.position_id, sellPos.position_id);
  applyFillToOrder(bid, fillQty); applyFillToOrder(ask, fillQty);
  db.prepare('INSERT INTO t118_fills(code,buy_order_id,sell_order_id,buy_user,sell_user,price,qty,mode,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(bid.code, bid.id, ask.id, bid.user_id, ask.user_id, execPrice, fillQty, mode, now());
  return { code: bid.code, price: execPrice, qty: fillQty, mode, buy_order_id: bid.id, sell_order_id: ask.id,
    buy_user: bid.user_id, sell_user: ask.user_id, buy_position_id: buyPos.position_id, sell_position_id: sellPos.position_id };
}
function matchBook(code) {
  // 玩家对手盘：价格优先、时间优先（queue_at），部分成交剩余挂单；自成交跳过
  const fills = [];
  for (let guard = 0; guard < 1000; guard++) {
    const bids = db.prepare(`SELECT * FROM t118_orders WHERE code=? AND side='long' AND status IN ('pending','partial')
      AND match_mode IN ('book','iceberg') AND display_remaining>0 ORDER BY price DESC,queue_at ASC,id ASC LIMIT 20`).all(code);
    const asks = db.prepare(`SELECT * FROM t118_orders WHERE code=? AND side='short' AND status IN ('pending','partial')
      AND match_mode IN ('book','iceberg') AND display_remaining>0 ORDER BY price ASC,queue_at ASC,id ASC LIMIT 20`).all(code);
    const curInst = inst(code);
    const band = curInst ? bookPriceBand(curInst) : null;
    let pair = null;
    for (const b of bids) { const a = asks.find(x => {
      if (x.user_id === b.user_id || b.price < x.price - EPS) return false;
      const exec = (b.queue_at || 0) <= (x.queue_at || 0) ? b.price : x.price;
      return !band || (exec >= band.lo - EPS && exec <= band.hi + EPS); // 市价已移出偏离带的旧单不成交
    }); if (a) { pair = [b, a]; break; } }
    if (!pair) break;
    const [bid, ask] = pair;
    const fillQty = Math.min(bid.display_remaining, ask.display_remaining);
    if (!(fillQty > EPS)) break;
    const execPrice = (bid.queue_at || 0) <= (ask.queue_at || 0) ? bid.price : ask.price; // 先挂单者（maker）价格
    fills.push(fillPair(bid, ask, fillQty, execPrice, bid.iceberg || ask.iceberg ? 'iceberg' : 'book'));
  }
  return fills;
}
function cancelBookOrder(uid, orderId) {
  const o = db.prepare('SELECT * FROM t118_orders WHERE id=? AND user_id=?').get(orderId, uid);
  if (!o) return { cancelled: false, refund_cents: 0 }; // 兼容旧版撤单返回
  if (!['pending', 'partial', 'auction'].includes(o.status)) return { cancelled: false, status: o.status, refund_cents: 0 };
  const refund = o.frozen_cents || 0;
  db.prepare("UPDATE t118_orders SET status='cancelled',frozen_cents=0,display_remaining=0,borrow_qty=0 WHERE id=?").run(o.id);
  if (o.borrow_qty > 0) releaseBorrow(o.code, o.borrow_qty); // 撤单释放预留券源
  if (refund > 0) {
    db.prepare('UPDATE t118_acc SET cash_cents=cash_cents+?,frozen_cents=MAX(0,COALESCE(frozen_cents,0)-?) WHERE user_id=?').run(refund, refund, uid);
    ledger(uid, 'unfreeze', refund, o.code, '撤单退款/释放冻结');
  }
  return { cancelled: true, order_id: o.id, refund_cents: refund, filled_qty: o.filled_qty || 0 };
}
function runAuction(code, opts) {
  opts = opts || {};
  const r = inst(code); if (!r) throw err1181('标的不存在', 404);
  const queued = db.prepare("SELECT * FROM t118_orders WHERE code=? AND status='auction' ORDER BY queue_at ASC,id ASC").all(code);
  const bids = queued.filter(o => o.side === 'long').sort((a, b) => b.price - a.price || a.queue_at - b.queue_at);
  const asks = queued.filter(o => o.side === 'short').sort((a, b) => a.price - b.price || a.queue_at - b.queue_at);
  if (!bids.length || !asks.length) return { code, price: r.price, volume: 0, fills: [], queued: queued.length, note: '竞价队列无对手盘，未成交预埋单继续排队（可撤单退款）' };
  // 统一撮合价：最大成交量 → 最小不平衡 → 最接近现价
  const candidates = [...new Set([...queued.map(o => o.price), r.price])];
  let best = null;
  for (const p of candidates) {
    const bq = bids.filter(o => o.price >= p - EPS).reduce((s, o) => s + (o.qty - o.filled_qty), 0);
    const aq = asks.filter(o => o.price <= p + EPS).reduce((s, o) => s + (o.qty - o.filled_qty), 0);
    const vol = Math.min(bq, aq), imb = Math.abs(bq - aq);
    if (!best || vol > best.vol || (vol === best.vol && (imb < best.imb || (imb === best.imb && Math.abs(p - r.price) < Math.abs(best.price - r.price)))))
      best = { price: p, vol, imb };
  }
  const band = bookPriceBand(r);
  const price = Math.min(band.hi, Math.max(band.lo, clampToLimit(r, best.price))); // 竞价成交价/定价不超偏离带
  const fills = []; let bi = 0, ai = 0;
  const bRem = bids.map(o => o.qty - o.filled_qty), aRem = asks.map(o => o.qty - o.filled_qty);
  while (bi < bids.length && ai < asks.length) {
    if (bids[bi].price < price - EPS) { bi++; continue; }
    if (asks[ai].price > price + EPS) { ai++; continue; }
    if (bids[bi].user_id === asks[ai].user_id) { ai++; continue; } // 自成交跳过
    const q = Math.min(bRem[bi], aRem[ai]);
    if (q > EPS) { fills.push(fillPair(
      db.prepare('SELECT * FROM t118_orders WHERE id=?').get(bids[bi].id),
      db.prepare('SELECT * FROM t118_orders WHERE id=?').get(asks[ai].id), q, price, 'auction')); }
    bRem[bi] -= q; aRem[ai] -= q;
    if (bRem[bi] <= EPS) bi++;
    if (aRem[ai] <= EPS) ai++;
  }
  const volume = fills.reduce((s, f) => s + f.qty, 0);
  if (volume > 0) db.prepare('UPDATE t118_inst SET price=?,updated_at=? WHERE code=?').run(price, now(), code);
  let converted = 0;
  if (opts.convert_resting) { // 开盘后剩余转连续竞价挂单
    const info = db.prepare("UPDATE t118_orders SET status=CASE WHEN filled_qty>0 THEN 'partial' ELSE 'pending' END,match_mode='book',auction=0 WHERE code=? AND status='auction'").run(code);
    converted = info.changes; matchBook(code);
  }
  return { code, price, volume, fills, queued: db.prepare("SELECT COUNT(*) c FROM t118_orders WHERE code=? AND status='auction'").get(code).c, converted };
}
function bookDepth(r) {
  const rows = db.prepare(`SELECT side,price,SUM(display_remaining) qty,SUM(CASE WHEN sealed=1 THEN display_remaining ELSE 0 END) sealed_qty
    FROM t118_orders WHERE code=? AND status IN ('pending','partial') AND match_mode IN ('book','iceberg') AND display_remaining>0
    GROUP BY side,price`).all(r.code);
  const build = side => {
    const map = new Map();
    rows.filter(x => x.side === side).forEach(x => map.set(+x.price.toFixed(6),
      { price: +x.price.toFixed(6), qty: +x.qty.toFixed(8), source: 'player', sealed_qty: +x.sealed_qty.toFixed(8) }));
    for (let i = 1; i <= 14; i++) { // 不足十档用模拟档补齐并标注
      const p = +(r.price * (1 + (side === 'long' ? -1 : 1) * i * 0.0006)).toFixed(6);
      if (!map.has(p)) map.set(p, { price: p, qty: 100 + ((i * 733 + r.code.length * 137) % 5000), source: 'simulated', sealed_qty: 0 });
    }
    const arr = [...map.values()].sort((a, b) => side === 'long' ? b.price - a.price : a.price - b.price);
    return arr.slice(0, 10);
  };
  const bids = build('long'), asks = build('short');
  return { bids, asks,
    sealed_bid_qty: rows.filter(x => x.side === 'long').reduce((s, x) => s + x.sealed_qty, 0),
    sealed_ask_qty: rows.filter(x => x.side === 'short').reduce((s, x) => s + x.sealed_qty, 0) };
}

/* ---------- AMM 流动池 / LP / 无常损失 ---------- */
function ilPct(p0, p1) { if (!(p0 > 0) || !(p1 > 0)) return 0; const ratio = p1 / p0; return +(((2 * Math.sqrt(ratio)) / (1 + ratio) - 1) * 100).toFixed(4); }
function poolRow(code) { return db.prepare('SELECT * FROM t118_pool WHERE code=?').get(code); }
function poolPrice(pool) { return pool && pool.reserve_x > 0 ? (pool.reserve_y_cents / 100) / pool.reserve_x : 0; }
function poolMarketPrice(pool) { const r = pool ? inst(pool.code) : null; return r && r.price > 0 ? r.price : poolPrice(pool); }
/* 池可实现价值：现金腿 + 标的腿按外部市价折算。禁止按池价折算标的腿——
   池价=Y/X 时 x 腿池价价值恒等于 Y，与现金腿相加即把同一笔 Y 双计，
   自买推高池价后撤池可凭空铸币（v1.19.1 修复）。 */
function poolRealizableCents(pool) {
  if (!pool) return 0;
  return pool.reserve_y_cents + pool.reserve_x * poolMarketPrice(pool) * 100;
}
function poolView(pool) {
  if (!pool) return null;
  const price = poolPrice(pool);
  return { id: pool.id, code: pool.code, token0: pool.code, token1: 'CASH',
    reserve_x: pool.reserve_x, reserve_y_cents: pool.reserve_y_cents,
    reserve0: pool.reserve_x, reserve1: pool.reserve_y_cents / 100, reserve_y_yuan: pool.reserve_y_cents / 100,
    k: pool.reserve_x * pool.reserve_y_cents, price, market_price: poolMarketPrice(pool), total_lp: pool.total_lp, fee_bp: pool.fee_bp,
    fee_pot_cents: pool.fee_pot_cents, tvl_cents: Math.round(poolRealizableCents(pool)), tvl: Math.round(poolRealizableCents(pool))/100, fees_24h_cents: pool.fee_pot_cents||0, apr_pct: poolRealizableCents(pool)>0?+(((pool.fee_pot_cents||0)*365/poolRealizableCents(pool))*100).toFixed(2):0, virtual: true };
}
function lpView(row) {
  const pool = db.prepare('SELECT * FROM t118_pool WHERE id=?').get(row.pool_id);
  const price = pool ? poolPrice(pool) : row.entry_price;
  const mkt = pool ? poolMarketPrice(pool) : row.entry_price;
  const share = pool && pool.total_lp > 0 ? row.lp_qty / pool.total_lp : 0;
  const value = pool ? Math.round(share * poolRealizableCents(pool)) : 0; // 可实现价值（市价折算，不双计 Y）
  const hold = Math.round(row.entry_x * mkt * 100 + row.entry_y_cents);
  /* IL 仍按池价理论口径展示（与 hold-at-pool-price 对比），不参与结算 */
  const theoValue = pool ? share * (pool.reserve_x * price * 100 + pool.reserve_y_cents) : 0;
  const theoHold = row.entry_x * price * 100 + row.entry_y_cents;
  const claimable = pool ? Math.max(0, Math.round(row.lp_qty * (pool.acc_fee_per_lp || 0) - (row.fee_debt_cents || 0))) : 0;
  return { ...row, share, pool_price: price, market_price: mkt, value_cents: value,
    realizable_value_cents: value, hold_value_cents: hold,
    il_pct: ilPct(row.entry_price, price), il_cents: Math.round(theoValue - theoHold),
    fee_claimable_cents: claimable, net_vs_hold_cents: value + claimable - hold };
}
function myLp(uid) { return db.prepare("SELECT * FROM t118_lp WHERE user_id=? AND status='open' AND lp_qty>0 ORDER BY id DESC").all(uid).map(lpView); }
function ammAdd(uid, code, amountCents) {
  assertTradeOpen('AMM添加流动性');
  const r = inst(code); if (!r) throw err1181('标的不存在', 404);
  const amt = Math.floor(Number(amountCents));
  if (!Number.isSafeInteger(amt) || !(amt > 0)) throw err1181('金额不合法');
  const a = acc(uid); if (a.cash_cents < amt) throw err1181('交易账户余额不足');
  let pool = poolRow(code);
  if (!pool) {
    db.prepare('INSERT INTO t118_pool(code,fee_bp,created_at,updated_at) VALUES(?,?,?,?)')
      .run(code, Math.max(0, Math.min(500, cfgN('amm_fee_bp', 30))), now(), now());
    pool = poolRow(code);
  }
  const empty = !(pool.reserve_x > 0) || !(pool.total_lp > 0) || !(poolRealizableCents(pool) > 0);
  /* 标的腿按外部市价买入（不用可被自买/自卖操纵的池价）：池价被压低时若按池价
     铸 x 腿，加池即低价拿到超额标的、撤池按市价兑现铸币。LP 按投入额占池
     可实现价值比例铸造，加/撤同口径、无套利。 */
  const price = r.price;
  const dy = Math.floor(amt / 2), dx = (dy / 100) / price; // 一半现金一半标的价值（市价）
  const lpMinted = empty ? amt / 100 : pool.total_lp * amt / poolRealizableCents(pool);
  db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-? WHERE user_id=? AND cash_cents>=?').run(amt, uid, amt);
  db.prepare('UPDATE t118_pool SET reserve_x=reserve_x+?,reserve_y_cents=reserve_y_cents+?,total_lp=total_lp+?,updated_at=? WHERE id=?')
    .run(dx, dy, lpMinted, now(), pool.id);
  const old = db.prepare('SELECT * FROM t118_lp WHERE user_id=? AND pool_id=?').get(uid, pool.id);
  const feeDebtAdd = lpMinted * (pool.acc_fee_per_lp || 0); // 新 LP 不分历史手续费
  if (old) {
    const newEntryPrice = (old.entry_price * old.lp_qty + price * lpMinted) / (old.lp_qty + lpMinted || 1);
    db.prepare(`UPDATE t118_lp SET lp_qty=lp_qty+?,entry_x=entry_x+?,entry_y_cents=entry_y_cents+?,entry_price=?,
      fee_debt_cents=COALESCE(fee_debt_cents,0)+?,status='open',updated_at=? WHERE id=?`)
      .run(lpMinted, dx, dy, newEntryPrice, feeDebtAdd, now(), old.id);
  } else {
    db.prepare(`INSERT INTO t118_lp(user_id,pool_id,code,lp_qty,entry_x,entry_y_cents,entry_price,fee_debt_cents,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(uid, pool.id, code, lpMinted, dx, dy, price, feeDebtAdd, now(), now());
  }
  ledger(uid, 'amm_add', -amt, code, 'AMM加流动性 LP ' + lpMinted.toFixed(6));
  const row = db.prepare('SELECT * FROM t118_lp WHERE user_id=? AND pool_id=?').get(uid, pool.id);
  return { pool: poolView(poolRow(code)), lp: lpView(row), lp_minted: lpMinted, added_x: dx, added_y_cents: dy };
}
function ammClaim(uid, code) {
  const pool = poolRow(code); if (!pool) throw err1181('流动池不存在', 404);
  const row = db.prepare("SELECT * FROM t118_lp WHERE user_id=? AND pool_id=? AND status='open'").get(uid, pool.id);
  if (!row) throw err1181('无 LP 持仓', 404);
  const claimable = Math.min(pool.fee_pot_cents, Math.max(0, Math.floor(row.lp_qty * (pool.acc_fee_per_lp || 0) - (row.fee_debt_cents || 0))));
  if (claimable > 0) {
    db.prepare('UPDATE t118_pool SET fee_pot_cents=fee_pot_cents-?,updated_at=? WHERE id=?').run(claimable, now(), pool.id);
    db.prepare('UPDATE t118_lp SET fee_debt_cents=?,fee_claimed_cents=fee_claimed_cents+?,updated_at=? WHERE id=?')
      .run(row.lp_qty * (pool.acc_fee_per_lp || 0), claimable, now(), row.id);
    settleCashDelta(uid, claimable);
    ledger(uid, 'amm_fee', claimable, code, 'AMM手续费分红领取');
  }
  return { claimed_cents: claimable, pool: poolView(poolRow(code)) };
}
function ammRemove(uid, code, body) {
  const pool = poolRow(code); if (!pool || !(pool.total_lp > 0)) throw err1181('流动池不存在或为空', 404);
  const row = db.prepare("SELECT * FROM t118_lp WHERE user_id=? AND pool_id=? AND status='open' AND lp_qty>0").get(uid, pool.id);
  if (!row) throw err1181('无 LP 持仓', 404);
  let removeLp = Number(body && body.lp_qty) > 0 ? Number(body.lp_qty)
    : row.lp_qty * Math.min(1, Math.max(0, Number(body && body.fraction) || 1));
  removeLp = Math.min(row.lp_qty, removeLp);
  if (!(removeLp > EPS)) throw err1181('撤出份额不合法');
  const before = lpView(row);
  const share = removeLp / pool.total_lp;
  const dx = pool.reserve_x * share, dy = Math.floor(pool.reserve_y_cents * share);
  const price = poolPrice(pool);
  const feePart = Math.min(pool.fee_pot_cents, Math.floor(before.fee_claimable_cents * (removeLp / row.lp_qty)));
  const mkt = poolMarketPrice(pool);
  const xValue = Math.floor(dx * mkt * 100);
  const payout = dy + xValue + feePart; // 标的腿按外部市价可实现价值折现金（等价返还持仓后市价平仓），不按池价双计 Y
  db.prepare('UPDATE t118_pool SET reserve_x=MAX(0,reserve_x-?),reserve_y_cents=MAX(0,reserve_y_cents-?),total_lp=MAX(0,total_lp-?),fee_pot_cents=fee_pot_cents-?,updated_at=? WHERE id=?')
    .run(dx, dy, removeLp, feePart, now(), pool.id);
  const remainLp = row.lp_qty - removeLp;
  const scale = row.lp_qty > 0 ? remainLp / row.lp_qty : 0;
  db.prepare(`UPDATE t118_lp SET lp_qty=?,entry_x=entry_x*?,entry_y_cents=ROUND(entry_y_cents*?),fee_debt_cents=?,
    fee_claimed_cents=fee_claimed_cents+?,status=?,updated_at=? WHERE id=?`)
    .run(remainLp, scale, scale, remainLp * (pool.acc_fee_per_lp || 0), feePart, remainLp > EPS ? 'open' : 'closed', now(), row.id);
  settleCashDelta(uid, payout);
  ledger(uid, 'amm_remove', payout, code, 'AMM撤流动性 LP ' + removeLp.toFixed(6) + ' 现金腿' + dy + ' 标的腿市价折算' + xValue + ' 含手续费分红 ' + feePart);
  return { removed_lp: removeLp, out_x: dx, out_y_cents: dy, x_value_cents: xValue, market_price: mkt,
    pool_price: price, fee_cents: feePart, payout_cents: payout,
    il_pct: before.il_pct, il_cents: Math.round(before.il_cents * (removeLp / row.lp_qty)), pool: poolView(poolRow(code)) };
}
function ammSwap(uid, code, body) {
  assertTradeOpen('AMM兑换');
  body = body || {};
  const r = inst(code); if (!r) throw err1181('标的不存在', 404);
  if (r.halted) throw err1181('该标的停牌中');
  const pool = poolRow(code);
  if (!pool || !(pool.reserve_x > 0) || !(pool.reserve_y_cents > 0)) throw err1181('流动池为空，先加流动性');
  const k = pool.reserve_x * pool.reserve_y_cents;
  /* 方向兼容：side buy/sell 与前端 direction 0to1(标的->现金=卖)/1to0(现金->标的=买) */
  const side = body.side === 'sell' || body.side === 'short' || body.direction === '0to1' ? 'sell' : 'buy';
  let fee = 0, out = {};
  if (side === 'buy') {
    const amt = Math.floor(Number(body.amount_cents) > 0 ? Number(body.amount_cents)
      : (Number(body.amount_in) || Number(body.amount) || 0) * 100);
    if (!Number.isSafeInteger(amt) || !(amt > 0)) throw err1181('金额不合法');
    const a = acc(uid); if (a.cash_cents < amt) throw err1181('交易账户余额不足');
    fee = Math.ceil(amt * pool.fee_bp / 10000);
    const net = amt - fee, newY = pool.reserve_y_cents + net, newX = k / newY, tokenOut = pool.reserve_x - newX;
    if (!(tokenOut > 0)) throw err1181('兑换量过小');
    const upd = db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-? WHERE user_id=? AND cash_cents>=?').run(amt, uid, amt);
    if (!upd.changes) throw err1181('交易账户余额不足');
    db.prepare('UPDATE t118_pool SET reserve_x=?,reserve_y_cents=?,fee_pot_cents=fee_pot_cents+?,acc_fee_per_lp=COALESCE(acc_fee_per_lp,0)+?,updated_at=? WHERE id=?')
      .run(newX, newY, fee, pool.total_lp > 0 ? fee / pool.total_lp : 0, now(), pool.id);
    ledger(uid, 'amm_swap', -amt, code, 'AMM买入 ' + tokenOut.toFixed(8) + ' 手续费 ' + fee);
    const pos = openPos(uid, r, 'long', tokenOut, 1, (amt / 100) / tokenOut,
      { margin_cents: amt, fee_cents: 0, no_deduct: true, note: 'AMM兑换持仓' });
    out = { side, amount_cents: amt, token_out: tokenOut, effective_price: (amt / 100) / tokenOut, position_id: pos.position_id };
  } else {
    const qty = Number(body.qty) > 0 ? Number(body.qty) : Number(body.amount_in) || Number(body.amount) || 0;
    if (!(qty > 0) || !Number.isFinite(qty)) throw err1181('数量不合法');
    /* 卖出必须验扣真实持仓：仅 1 倍现货多头（AMM买入/IEO/市价1倍）可卖，逐仓 FIFO 扣减数量与保证金；
       无持仓/超持仓/杠杆仓/T+1 未到期一律拒绝，禁止凭空卖出铸币。 */
    const lots = db.prepare(`SELECT * FROM t118_pos WHERE user_id=? AND code=? AND status='open'
      AND side='long' AND kind='spot' AND COALESCE(combo_id,'')='' AND lev<=1 ORDER BY id ASC`).all(uid, code);
    const sellableLots = lots.filter(x => !x.available_at || now() >= x.available_at);
    const sellableQty = sellableLots.reduce((sum, x) => sum + x.qty, 0);
    if (qty > sellableQty + EPS) {
      const lockedQty = lots.reduce((sum, x) => sum + x.qty, 0) - sellableQty;
      throw err1181('AMM卖出持仓不足：可卖 ' + (+sellableQty.toFixed(8)) + '，申请 ' + qty
        + (lockedQty > EPS ? '（另有 ' + (+lockedQty.toFixed(8)) + ' 为 T+1 未到期）' : '')
        + '；杠杆仓请走平仓，不可 AMM 卖出');
    }
    const newX = pool.reserve_x + qty, newY = k / newX, gross = Math.floor(pool.reserve_y_cents - newY);
    if (!(gross > 0)) throw err1181('兑换量过小');
    fee = Math.ceil(gross * pool.fee_bp / 10000);
    const net = gross - fee;
    if (!(net > 0)) throw err1181('兑换量过小（扣除手续费后为零）');
    // FIFO 扣减持仓（数量+对应保证金同步减少，卖出款即为回收款，不再另返保证金防双付）
    let remain = qty; const consumed = [];
    for (const lot of sellableLots) {
      if (remain <= EPS) break;
      const take = Math.min(lot.qty, remain);
      const marginTake = take >= lot.qty - EPS ? lot.margin_cents : Math.round(lot.margin_cents * take / lot.qty);
      if (take >= lot.qty - EPS) db.prepare("UPDATE t118_pos SET status='closed',qty=0,margin_cents=0 WHERE id=? AND status='open'").run(lot.id);
      else db.prepare('UPDATE t118_pos SET qty=qty-?,margin_cents=margin_cents-? WHERE id=? AND status=?').run(take, marginTake, lot.id, 'open');
      consumed.push({ position_id: lot.id, qty: take, margin_cents: marginTake });
      remain -= take;
    }
    if (remain > 1e-6) throw err1181('AMM卖出持仓不足'); // 事务回滚兜底
    db.prepare('UPDATE t118_pool SET reserve_x=?,reserve_y_cents=?,fee_pot_cents=fee_pot_cents+?,acc_fee_per_lp=COALESCE(acc_fee_per_lp,0)+?,updated_at=? WHERE id=?')
      .run(newX, Math.round(newY), fee, pool.total_lp > 0 ? fee / pool.total_lp : 0, now(), pool.id);
    settleCashDelta(uid, net);
    ledger(uid, 'amm_swap', net, code, 'AMM卖出 ' + qty + ' 手续费 ' + fee + ' 扣减持仓' + consumed.length + '笔');
    out = { side, qty, gross_cents: gross, payout_cents: net, effective_price: (gross / 100) / qty,
      consumed_positions: consumed, remaining_holding_qty: +(sellableQty - qty).toFixed(8) };
  }
  const after = poolRow(code);
  return { ...out, fee_cents: fee, pool: poolView(after), price_impact_pct: poolPrice(pool) ? +(((poolPrice(after) - poolPrice(pool)) / poolPrice(pool)) * 100).toFixed(4) : 0 };
}

/* ---------- IEO 抽签 ---------- */
function seededShuffle(arr, seedStr) {
  let h = 2166136261;
  for (const ch of String(seedStr)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  let seed = h >>> 0;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function ieoCreate(body) {
  const code = String(body.code || '').trim().slice(0, 32);
  const price = Number(body.price), total = Number(body.total_qty);
  if (!code || !Number.isFinite(price) || !(price > 0) || !validQty(total)) throw err1181('IEO 代码/价格/发行量不合法');
  const status = ['open', 'upcoming', 'paused', 'closed'].includes(body.status) ? body.status : 'open';
  const lot = Number(body.lot_qty) > 0 ? Number(body.lot_qty) : total;
  if (!inst(code)) db.prepare(`INSERT INTO t118_inst(code,market,name,price,prev_close,supply,vol_bp,lev_max,fee_bp,color,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(code, String(body.market || 'crypto'), String(body.name || code + ' 模拟币').slice(0, 40),
    price, price, total, 140, 5, 5, COLORS[code.length % COLORS.length], now());
  const info = db.prepare(`INSERT INTO t118_ieo(code,name,price,total_qty,lot_qty,start_at,end_at,status,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(code, String(body.name || code).slice(0, 60), price, total, lot,
    Number(body.start_at) || 0, Number(body.end_at) || 0, status, now());
  return db.prepare('SELECT * FROM t118_ieo WHERE id=?').get(Number(info.lastInsertRowid));
}
function ieoSubscribe(uid, ieoId, qty) {
  assertTradeOpen('IEO申购');
  const p = db.prepare('SELECT * FROM t118_ieo WHERE id=?').get(Number(ieoId));
  if (!p || p.status !== 'open') throw err1181('IEO 项目不存在或已结束', 404);
  if (p.start_at && now() < p.start_at) throw err1181('IEO 尚未开始申购');
  if (p.end_at && now() > p.end_at) throw err1181('IEO 申购已截止，等待抽签');
  qty = Number(qty); if (!validQty(qty)) throw err1181('申购数量不合法');
  const frozen = Math.ceil(qty * p.price * 100);
  if (!safeCents(frozen)) throw err1181('金额过大超出可结算范围（防溢出），请拆分申购');
  const a = acc(uid); if (a.cash_cents < frozen) throw err1181('交易账户余额不足冻结申购款');
  db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-?,frozen_cents=COALESCE(frozen_cents,0)+? WHERE user_id=? AND cash_cents>=?')
    .run(frozen, frozen, uid, frozen);
  const info = db.prepare('INSERT INTO t118_ieo_sub(ieo_id,user_id,qty,frozen_cents,created_at) VALUES(?,?,?,?,?)')
    .run(p.id, uid, qty, frozen, now());
  ledger(uid, 'ieo_freeze', -frozen, p.code, 'IEO申购冻结 ' + qty + ' @' + p.price);
  return { sub_id: Number(info.lastInsertRowid), ieo_id: p.id, code: p.code, qty, frozen_cents: frozen, status: 'subscribed' };
}
function ieoDraw(ieoId, seed) {
  const p = db.prepare('SELECT * FROM t118_ieo WHERE id=?').get(Number(ieoId));
  if (!p) throw err1181('IEO 项目不存在', 404);
  if (p.status === 'drawn') throw err1181('该 IEO 已抽签，不能重复抽');
  const subs = db.prepare("SELECT * FROM t118_ieo_sub WHERE ieo_id=? AND status='subscribed' ORDER BY id ASC").all(p.id);
  const useSeed = String(seed || ('ieo' + p.id + '-' + now() + '-' + Math.random().toString(36).slice(2, 8)));
  const demand = subs.reduce((s, x) => s + Math.min(x.qty, p.lot_qty), 0);
  const ordered = demand <= p.total_qty ? subs : seededShuffle(subs, useSeed); // 超募才抽签，未超募全中
  let remaining = p.total_qty, winners = 0, issued = 0, refunded = 0;
  const r = inst(p.code);
  for (const sub of ordered) {
    // 整手抽签：中签得 min(申购量,每手量)，剩余发行量不够一手则未中签全额退款（不拆手）
    const lotWant = Math.min(sub.qty, p.lot_qty);
    const won = remaining >= lotWant - EPS ? lotWant : 0;
    remaining -= won; issued += won;
    const cost = Math.round(won * p.price * 100);
    const refund = Math.max(0, sub.frozen_cents - cost);
    refunded += refund;
    db.prepare('UPDATE t118_ieo_sub SET won_qty=?,refund_cents=?,status=? WHERE id=?')
      .run(won, refund, won > 0 ? 'won' : 'lost', sub.id);
    db.prepare('UPDATE t118_acc SET cash_cents=cash_cents+?,frozen_cents=MAX(0,COALESCE(frozen_cents,0)-?) WHERE user_id=?')
      .run(refund, sub.frozen_cents, sub.user_id);
    if (refund > 0) ledger(sub.user_id, 'ieo_refund', refund, p.code, won > 0 ? 'IEO中签余款退回' : 'IEO未中签全额退款');
    if (won > 0) { winners++;
      openPos(sub.user_id, r, 'long', won, 1, p.price, { margin_cents: cost, fee_cents: 0, no_deduct: true, note: 'IEO中签发币' }); }
  }
  db.prepare("UPDATE t118_ieo SET status='drawn',seed=?,drawn_at=? WHERE id=?").run(useSeed, now(), p.id);
  db.prepare('INSERT INTO t118_ann(title,body,created_at) VALUES(?,?,?)').run('IEO抽签结果', p.code + ' 中签 ' + winners + '/' + subs.length + '（纯虚拟模拟）', now());
  return { ieo_id: p.id, code: p.code, seed: useSeed, subscribers: subs.length, winners, issued_qty: issued, refunded_cents: refunded };
}

/* ---------- 永续资金费率（8 小时） ---------- */
const FUNDING_INTERVAL = 8 * 3600000;
function fundingRateBp() { return cfgN('funding_rate_bp', 1); } // 默认 1bp/8h = 0.01%
function fundingPot(code) {
  const row = db.prepare('SELECT pot_cents FROM t118_funding_pot WHERE code=?').get(code);
  return row ? row.pot_cents : 0;
}
function fundingInfo(code) {
  const poss = db.prepare("SELECT side,qty,funding_last_at FROM t118_pos WHERE kind='perp' AND status='open' AND code=?").all(code);
  const r = inst(code); const price = r ? r.price : 0;
  const notional = side => poss.filter(p => p.side === side).reduce((s, p) => s + price * p.qty * 100, 0);
  const nextAt = poss.length ? Math.min(...poss.map(p => (p.funding_last_at || now()) + FUNDING_INTERVAL))
    : Math.ceil(now() / FUNDING_INTERVAL) * FUNDING_INTERVAL;
  return { code, rate_bp: fundingRateBp(), rate_pct: fundingRateBp() / 100, interval_hours: 8, next_at: nextAt,
    pot_cents: fundingPot(code), long_notional_cents: Math.round(notional('long')), short_notional_cents: Math.round(notional('short')),
    note: '费率>0多头付空头，费率<0空头付多头；无对手方时进/出资金池（纯虚拟）' };
}
function settleFunding(opts) {
  opts = opts || {};
  const ts = opts.now || now();
  const rateBp = opts.rate_bp != null ? Number(opts.rate_bp) : fundingRateBp();
  return T.withTxn(() => {
    let poss = db.prepare("SELECT * FROM t118_pos WHERE kind='perp' AND status='open'" + (opts.code ? ' AND code=?' : ''))
      .all(...(opts.code ? [opts.code] : []));
    const due = [];
    for (const p of poss) {
      const last = p.funding_last_at || p.created_at || ts;
      const periods = opts.force ? 1 : Math.min(30, Math.floor((ts - last) / FUNDING_INTERVAL));
      if (periods > 0) due.push({ p, periods, last });
    }
    if (!due.length) return { settled_positions: 0, periods: 0, rate_bp: rateBp, collected_cents: 0, paid_cents: 0 };
    const byCode = {};
    due.forEach(d => (byCode[d.p.code] = byCode[d.p.code] || []).push(d));
    let collected = 0, paid = 0, maxPeriods = 0;
    for (const code of Object.keys(byCode)) {
      const list = byCode[code]; const r = inst(code); const price = r ? r.price : 0;
      maxPeriods = Math.max(maxPeriods, ...list.map(d => d.periods));
      for (let period = 1; period <= Math.max(...list.map(d => d.periods)); period++) {
        const part = list.filter(d => d.periods >= period).map(d =>
          db.prepare("SELECT * FROM t118_pos WHERE id=? AND status='open'").get(d.p.id)).filter(Boolean);
        if (!part.length || rateBp === 0) continue;
        const payerSide = rateBp > 0 ? 'long' : 'short';
        const payers = part.filter(p => p.side === payerSide), receivers = part.filter(p => p.side !== payerSide);
        let pot = fundingPot(code), got = 0;
        for (const p of payers) {
          let dueAmt = Math.round(price * p.qty * 100 * Math.abs(rateBp) / 10000);
          const a = acc(p.user_id);
          const fromCash = Math.min(Math.max(0, a.cash_cents), dueAmt);
          const fromMargin = Math.min(p.margin_cents, dueAmt - fromCash);
          const actual = fromCash + fromMargin;
          if (actual > 0) {
            db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-? WHERE user_id=?').run(fromCash, p.user_id);
            if (fromMargin > 0) db.prepare('UPDATE t118_pos SET margin_cents=margin_cents-? WHERE id=?').run(fromMargin, p.id);
            ledger(p.user_id, 'funding_pay', -actual, code, '永续资金费率支出 ' + rateBp + 'bp/8h');
          }
          got += actual;
        }
        collected += got;
        const recvDue = receivers.map(p => ({ p, due: Math.round(price * p.qty * 100 * Math.abs(rateBp) / 10000) }));
        const totalDue = recvDue.reduce((s, x) => s + x.due, 0);
        const available = got + pot;
        let paidHere = 0;
        for (const x of recvDue) {
          const amt = totalDue > 0 ? Math.min(x.due, Math.floor(available * x.due / totalDue)) : 0;
          if (amt > 0) { settleCashDelta(x.p.user_id, amt);
            ledger(x.p.user_id, 'funding_recv', amt, code, '永续资金费率收入 ' + rateBp + 'bp/8h'); }
          paidHere += amt;
        }
        paid += paidHere;
        pot = available - paidHere;
        db.prepare(`INSERT INTO t118_funding_pot(code,pot_cents,updated_at) VALUES(?,?,?)
          ON CONFLICT(code) DO UPDATE SET pot_cents=excluded.pot_cents,updated_at=excluded.updated_at`).run(code, pot, ts);
      }
    }
    for (const d of due)
      db.prepare('UPDATE t118_pos SET funding_last_at=? WHERE id=?')
        .run(opts.force ? ts : d.last + d.periods * FUNDING_INTERVAL, d.p.id);
    return { settled_positions: due.length, periods: maxPeriods, rate_bp: rateBp, collected_cents: collected, paid_cents: paid,
      pots: Object.keys(byCode).map(c => ({ code: c, pot_cents: fundingPot(c) })) };
  });
}

/* ---------- 期权组合 ---------- */
function optionPremium(r, strike, isCall, days) {
  const intrinsic = isCall ? Math.max(0, r.price - strike) : Math.max(0, strike - r.price);
  const timeValue = r.price * 0.04 * Math.sqrt(Math.max(1, days) / 7) * Math.exp(-Math.abs(Math.log(strike / r.price)) * 6);
  return Math.max(r.price * 0.001, intrinsic + timeValue);
}
function openCombo(uid, body) {
  assertTradeOpen('期权组合开仓');
  const r = inst(String(body.code || '')); if (!r) throw err1181('标的不存在', 404);
  const alias = { straddle: 'straddle', '跨式': 'straddle', spread: 'spread', '价差': 'spread',
    bull_call_spread: 'spread', bear_put_spread: 'spread', covered: 'covered', '备兑': 'covered', covered_call: 'covered' };
  const strategy = alias[String(body.strategy || 'straddle')];
  if (!strategy) throw err1181('组合策略只支持 straddle(跨式)/spread(价差)/covered(备兑)');
  const qty = Number(body.qty); if (!validQty(qty)) throw err1181('数量不合法');
  const days = Math.max(1, Math.min(365, Math.floor(Number(body.expiry_days) || 7)));
  const expiry = now() + days * 86400000;
  const feeOf = notional => Math.ceil(notional * (r.fee_bp || 5) / 10000);
  const legs = []; // {side,kind,strike,margin,premium,fee,lev}
  /* 方向口径与前端一致：long/bull=买入/牛市，short/bear=卖出/熊市；
     option_type=call/put 决定认购/认沽价差（此前被忽略，熊市/认沽/卖出跨式全开反）。 */
  const bearish = ['short', 'bear'].includes(String(body.direction || '').toLowerCase())
    || body.strategy === 'bear_put_spread';
  if (strategy === 'straddle') {
    const k = Number(body.strike) > 0 ? Number(body.strike) : r.price;
    for (const isCall of [true, false]) {
      const prem = Math.round(optionPremium(r, k, isCall, days) * qty * 100);
      if (bearish) // 卖出跨式：卖 call+卖 put，抵押=行权价名义额 20%（与备兑卖方腿同口径）
        legs.push({ side: isCall ? 'short_call' : 'short_put', kind: 'option', strike: k,
          margin: Math.round(k * qty * 100 * 0.2), premium: prem, fee: feeOf(k * qty * 100), lev: 1 });
      else
        legs.push({ side: isCall ? 'call' : 'put', kind: 'option', strike: k, margin: prem, premium: prem, fee: feeOf(k * qty * 100), lev: 1 });
    }
  } else if (strategy === 'spread') {
    const isPut = String(body.option_type || '').toLowerCase() === 'put' || body.strategy === 'bear_put_spread';
    let k1 = Number(body.strike) > 0 ? Number(body.strike) : r.price;
    let k2 = Number(body.strike2) > 0 ? Number(body.strike2) : r.price * 1.1;
    const lo = Math.min(k1, k2), hi = Math.max(k1, k2);
    if (!(hi > lo)) throw err1181('价差须两个不同行权价（strike 与 strike2）');
    const width = hi - lo;
    const longLeg = k => { const prem = Math.round(optionPremium(r, k, !isPut, days) * qty * 100);
      return { side: isPut ? 'put' : 'call', kind: 'option', strike: k, margin: prem, premium: prem, fee: feeOf(k * qty * 100), lev: 1 }; };
    const shortLeg = k => { const prem = Math.round(optionPremium(r, k, !isPut, days) * qty * 100);
      return { side: isPut ? 'short_put' : 'short_call', kind: 'option', strike: k,
        margin: Math.round(width * qty * 100), premium: prem, fee: feeOf(k * qty * 100), lev: 1 }; };
    /* 牛市 call 买低卖高 / 熊市 call 卖低买高 / 牛市 put 卖高买低 / 熊市 put 买高卖低 */
    if (!isPut && !bearish) legs.push(longLeg(lo), shortLeg(hi));
    else if (!isPut && bearish) legs.push(shortLeg(lo), longLeg(hi));
    else if (isPut && !bearish) legs.push(shortLeg(hi), longLeg(lo));
    else legs.push(longLeg(hi), shortLeg(lo));
  } else { // covered: 持有标的 + 卖出虚值看涨
    const k = Number(body.strike) > 0 ? Number(body.strike) : r.price * 1.05;
    const lev = Math.max(1, Math.min(r.lev_max || 1, Math.floor(Number(body.lev) || 1)));
    const shortPrem = Math.round(optionPremium(r, k, true, days) * qty * 100);
    legs.push({ side: 'long', kind: 'spot', strike: 0, margin: Math.ceil(r.price * qty * 100 / lev), premium: 0, fee: feeOf(r.price * qty * 100), lev });
    legs.push({ side: 'short_call', kind: 'option', strike: k, margin: Math.round(k * qty * 100 * 0.2), premium: shortPrem, fee: feeOf(k * qty * 100), lev: 1 });
  }
  const shortPremium = legs.filter(l => l.side === 'short_call' || l.side === 'short_put')
    .reduce((s, l) => s + (l.premium || 0), 0); // 卖方权利金开仓实收，平仓公式才不重复返还
  const totalCost = legs.reduce((s, l) => s + l.margin + l.fee, 0) - shortPremium;
  if (!safeCents(totalCost)) throw err1181('金额过大超出可结算范围（防溢出），请拆分下单');
  const a = acc(uid); if (a.cash_cents < totalCost) throw err1181('交易账户余额不足打包建仓（需 ' + (totalCost / 100).toFixed(2) + '）');
  const comboId = 'cmb' + now().toString(36) + Math.random().toString(36).slice(2, 8);
  return T.withTxn(() => {
    db.prepare('INSERT INTO t118_combo(id,user_id,code,strategy,created_at) VALUES(?,?,?,?,?)').run(comboId, uid, r.code, strategy, now());
    const opened = legs.map(l => ({ ...openPos(uid, r, l.side, qty, l.lev, r.price,
      { kind: l.kind, strike: l.strike, expiry: l.kind === 'option' ? expiry : 0, margin_cents: l.margin,
        fee_cents: l.fee, premium_cents: l.premium, combo_id: comboId, strategy, note: '期权组合' + strategy }),
      side: l.side, strike: l.strike, premium_cents: l.premium }));
    if (shortPremium > 0) { settleCashDelta(uid, shortPremium);
      ledger(uid, 'combo_premium', shortPremium, r.code, '期权组合卖方权利金入账'); }
    return { combo_id: comboId, strategy, code: r.code, qty, expiry, legs: opened, total_cost_cents: totalCost,
      short_premium_cents: shortPremium, virtual: true };
  });
}
function closeComboInternal(comboId, priceOverride, why, uid) {
  return T.withTxn(() => {
    const combo = db.prepare('SELECT * FROM t118_combo WHERE id=?').get(comboId);
    if (!combo || combo.status !== 'open') throw err1181('组合不存在或已平仓', 404);
    if (uid != null && combo.user_id !== uid) throw err1181('组合不存在', 404);
    const legs = db.prepare("SELECT * FROM t118_pos WHERE combo_id=? AND status='open'").all(comboId);
    if (!legs.length) throw err1181('组合无在仓腿', 404);
    if (why === 'close') for (const l of legs)
      if (l.kind === 'spot' && l.available_at && now() < l.available_at) throw err1181('T+1：备兑标的当日不可平，次日可整体平仓');
    const r = inst(combo.code);
    const price = priceOverride != null ? priceOverride : (r ? r.price : legs[0].entry);
    const totalMargin = legs.reduce((s, l) => s + l.margin_cents, 0);
    const rawBack = legs.reduce((s, l) => s + l.margin_cents + posPnl(l, price), 0); // 组合净额结算，卖方腿不被单独截断
    const back = Math.max(0, Math.round(rawBack));
    legs.forEach(l => db.prepare("UPDATE t118_pos SET status='closed' WHERE id=?").run(l.id));
    db.prepare("UPDATE t118_combo SET status='closed',closed_at=? WHERE id=?").run(now(), comboId);
    settleCashDelta(combo.user_id, back);
    ledger(combo.user_id, why || 'combo_close', back - totalMargin, combo.code,
      '期权组合' + combo.strategy + '平仓返还' + (back / 100).toFixed(2));
    return { combo_id: comboId, strategy: combo.strategy, price, legs: legs.length,
      pnl_cents: back - totalMargin, back_cents: back };
  });
}

/* ---------- 期货交割 / 移仓 ---------- */
function nextContractMonth(ym) {
  const m = /^(\d{4})(\d{2})$/.exec(String(ym || ''));
  let y, mo;
  if (m) { y = Number(m[1]); mo = Number(m[2]) + 1; } else { const d = new Date(); y = d.getFullYear(); mo = d.getMonth() + 2; }
  if (mo > 12) { mo -= 12; y++; }
  return String(y) + String(mo).padStart(2, '0');
}
function contractExpiry(ym) {
  const m = /^(\d{4})(\d{2})$/.exec(String(ym || ''));
  if (!m) return 0;
  return new Date(Number(m[1]), Number(m[2]), 1).getTime() - 1000; // 合约月末
}
function backfillFutures() {
  const rows = db.prepare("SELECT code FROM t118_inst WHERE market='future' AND (contract_month IS NULL OR contract_month='')").all();
  const ym = nextContractMonth('');
  const upd = db.prepare('UPDATE t118_inst SET contract_month=?,expiry=? WHERE code=?');
  rows.forEach(x => upd.run(ym, contractExpiry(ym), x.code));
  db.prepare(`UPDATE t118_pos SET contract_month=(SELECT contract_month FROM t118_inst WHERE t118_inst.code=t118_pos.code)
    WHERE status='open' AND (contract_month IS NULL OR contract_month='')`).run();
}
try { backfillFutures(); } catch (e) { console.error('t118 futures backfill', e.message); }
function deliverFutures(code, settlePrice, why) {
  return T.withTxn(() => {
    const r = inst(code); if (!r) throw err1181('标的不存在', 404);
    const settle = Number(settlePrice) > 0 ? Number(settlePrice) : r.price;
    const poss = db.prepare("SELECT * FROM t118_pos WHERE code=? AND status='open' AND combo_id=''").all(code);
    let pnl = 0;
    for (const p of poss) pnl += closePos(p, settle, why || 'delivery').pnl_cents;
    const fromMonth = r.contract_month || '';
    const toMonth = nextContractMonth(fromMonth);
    db.prepare('UPDATE t118_inst SET price=?,prev_close=?,contract_month=?,expiry=?,halted=0,updated_at=? WHERE code=?')
      .run(settle, settle, toMonth, contractExpiry(toMonth), now(), code);
    db.prepare('INSERT INTO t118_ann(title,body,created_at) VALUES(?,?,?)')
      .run('期货交割结算', code + ' ' + fromMonth + ' 交割价 ' + settle + '，换月至 ' + toMonth + '（纯虚拟模拟）', now());
    return { code, settle_price: settle, closed_positions: poss.length, pnl_cents: pnl,
      from_month: fromMonth, to_month: toMonth, expiry: contractExpiry(toMonth) };
  });
}
function rollPosition(uid, positionId, body) {
  body = body || {};
  return T.withTxn(() => {
    const p = db.prepare("SELECT * FROM t118_pos WHERE id=? AND user_id=? AND status='open'").get(Number(positionId), uid);
    if (!p) throw err1181('持仓不存在', 404);
    if (p.combo_id) throw err1181('组合持仓不能移仓');
    const from = inst(p.code);
    const to = body.to_code ? inst(String(body.to_code)) : from;
    if (!to || to.market !== 'future') throw err1181('移仓目标须为期货合约');
    const toMonth = String(body.to_month || (body.to_code ? to.contract_month : nextContractMonth(p.contract_month || from.contract_month)));
    if (!/^\d{6}$/.test(toMonth)) throw err1181('目标合约月份格式须为 YYYYMM');
    const closed = closePos(p, from ? from.price : p.entry, 'roll_close');
    const opened = openPos(uid, to, p.side, p.qty, p.lev, to.price,
      { kind: p.kind === 'perp' ? 'perp' : 'spot', margin_mode: p.margin_mode, trail_pct: p.trail_pct, trail_activation: p.trail_activation,
        contract_month: toMonth, expiry: contractExpiry(toMonth), note: '移仓换月至' + toMonth });
    return { from_position_id: p.id, from_code: p.code, from_month: p.contract_month || (from && from.contract_month) || '',
      to_code: to.code, to_month: toMonth, realized_pnl_cents: closed.pnl_cents, new_position: opened };
  });
}

/* ---------- K线多周期 + 指标 ---------- */
function parsePeriod(p) {
  const raw = String(p || '1');
  if (raw === '1M' || raw === 'month' || raw === 'mon') return 'month';
  const s = raw.toLowerCase();
  const map = { '1': '1', '1m': '1', '5': '5', '5m': '5', '15': '15', '15m': '15', '30': '30', '30m': '30',
    '60': '60', '60m': '60', '1h': '60', day: 'day', '1d': 'day', d: 'day', week: 'week', '1w': 'week', w: 'week' };
  return map[s] || '1';
}
const PERIOD_MS = { '1': 60000, '5': 300000, '15': 900000, '30': 1800000, '60': 3600000,
  day: 86400000, week: 604800000, month: 2592000000 };
function hashSeed(str) { let h = 2166136261; for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function genKlines(r, period, limit) {
  period = parsePeriod(period);
  const n = Math.min(300, Math.max(10, Math.floor(limit) || 120));
  let seed = hashSeed(r.code + '|' + period);
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const step = PERIOD_MS[period];
  const vol = ((r.vol_bp || 60) / 10000) * Math.sqrt(step / 60000) * 0.9;
  let close = r.prev_close || r.price;
  const raw = [];
  for (let i = 0; i < n; i++) {
    const o = close;
    close = Math.max(1e-6, close * (1 + (rnd() + rnd() + rnd() - 1.5) / 1.5 * vol * 2));
    raw.push({ o, c: close, h: Math.max(o, close) * (1 + rnd() * vol * 0.6),
      l: Math.min(o, close) * (1 - rnd() * vol * 0.6), v: Math.round(1e4 + rnd() * 9e5 * Math.sqrt(step / 60000)) });
  }
  const scale = r.price / raw[raw.length - 1].c; // 末根收盘对齐现价
  const endT = Math.floor(now() / step) * step;
  const round6 = v => +v.toFixed(6);
  return raw.map((b, i) => ({ t: endT - (n - 1 - i) * step, o: round6(b.o * scale), h: round6(b.h * scale),
    l: round6(b.l * scale), c: round6(b.c * scale), v: b.v }));
}
function computeIndicators(klines) {
  const closes = klines.map(k => k.c), n = closes.length;
  const ema = (arr, period) => { const k = 2 / (period + 1); const out = []; let prev = arr[0];
    arr.forEach((v, i) => { prev = i === 0 ? v : v * k + prev * (1 - k); out.push(prev); }); return out; };
  const ema12 = ema(closes, 12), ema26 = ema(closes, 26);
  const dif = closes.map((_, i) => ema12[i] - ema26[i]);
  const dea = ema(dif, 9);
  const macd = closes.map((_, i) => ({ dif: +dif[i].toFixed(6), dea: +dea[i].toFixed(6), hist: +(2 * (dif[i] - dea[i])).toFixed(6) }));
  const kdj = []; let kk = 50, dd = 50;
  klines.forEach((b, i) => {
    const win = klines.slice(Math.max(0, i - 8), i + 1);
    const hh = Math.max(...win.map(x => x.h)), ll = Math.min(...win.map(x => x.l));
    const rsv = hh === ll ? 50 : (b.c - ll) / (hh - ll) * 100;
    kk = kk * 2 / 3 + rsv / 3; dd = dd * 2 / 3 + kk / 3;
    kdj.push({ k: +kk.toFixed(4), d: +dd.toFixed(4), j: +(3 * kk - 2 * dd).toFixed(4) });
  });
  const boll = closes.map((_, i) => {
    if (i < 19) return { mid: null, upper: null, lower: null };
    const win = closes.slice(i - 19, i + 1);
    const mid = win.reduce((s, v) => s + v, 0) / 20;
    const sd = Math.sqrt(win.reduce((s, v) => s + (v - mid) ** 2, 0) / 20);
    return { mid: +mid.toFixed(6), upper: +(mid + 2 * sd).toFixed(6), lower: +(mid - 2 * sd).toFixed(6) };
  });
  const rsi = new Array(n).fill(null);
  if (n > 14) {
    let gain = 0, loss = 0;
    for (let i = 1; i <= 14; i++) { const d = closes[i] - closes[i - 1]; if (d > 0) gain += d; else loss -= d; }
    gain /= 14; loss /= 14;
    rsi[14] = loss === 0 ? 100 : +(100 - 100 / (1 + gain / loss)).toFixed(4);
    for (let i = 15; i < n; i++) { const d = closes[i] - closes[i - 1];
      gain = (gain * 13 + Math.max(d, 0)) / 14; loss = (loss * 13 + Math.max(-d, 0)) / 14;
      rsi[i] = loss === 0 ? 100 : +(100 - 100 / (1 + gain / loss)).toFixed(4); }
  }
  let obvAcc = 0;
  const obv = klines.map((b, i) => { if (i > 0) obvAcc += closes[i] > closes[i - 1] ? b.v : closes[i] < closes[i - 1] ? -b.v : 0; return obvAcc; });
  return { macd, kdj, boll, rsi, obv };
}

/* ---------- v1.18.1 用户接口 ---------- */
router.get('/amm/pools', (req, res) => ok(res, { items: db.prepare('SELECT * FROM t118_pool ORDER BY id DESC LIMIT 100').all().map(poolView), my: myLp(req.userId) }));
router.get('/amm/pool/:code', (req, res) => { const pool = poolRow(req.params.code);
  ok(res, { pool: poolView(pool), my: myLp(req.userId).filter(x => x.code === req.params.code),
    il_examples: [0.5, 0.75, 1.25, 1.5, 2, 4].map(ratio => ({ price_ratio: ratio, il_pct: ilPct(1, ratio) })) }); });
router.post('/amm/add', (req, res) => { try { let out; T.withTxn(() => { out = ammAdd(req.userId, String(req.body.code || ''), req.body.amount_cents); }); ok(res, out); } catch (e) { fail(res, e); } });
router.post('/amm/remove', (req, res) => { try { let out; T.withTxn(() => { out = ammRemove(req.userId, String(req.body.code || ''), req.body); }); ok(res, out); } catch (e) { fail(res, e); } });
router.post('/amm/swap', (req, res) => { try { let out; T.withTxn(() => { out = ammSwap(req.userId, String(req.body.code || ''), req.body); }); ok(res, out); } catch (e) { fail(res, e); } });
router.post('/amm/claim', idemMiddleware('trade118:amm-claim'), (req, res) => /* fix1301 补入口前统一 xc 幂等：同键回放、异参 409 */ { try { let out; T.withTxn(() => { out = ammClaim(req.userId, String(req.body.code || '')); }); ok(res, out); } catch (e) { fail(res, e); } });
router.get('/ieo', (req, res) => ok(res, { items: db.prepare('SELECT * FROM t118_ieo ORDER BY id DESC LIMIT 50').all().map(p => {
  const agg = db.prepare(`SELECT COUNT(*) c,COALESCE(SUM(qty),0) q,COALESCE(SUM(frozen_cents),0) f
    FROM t118_ieo_sub WHERE ieo_id=? AND status='subscribed'`).get(p.id);
  const mine = db.prepare(`SELECT COALESCE(SUM(qty),0) q,COALESCE(SUM(frozen_cents),0) f
    FROM t118_ieo_sub WHERE ieo_id=? AND user_id=? AND status='subscribed'`).get(p.id, req.userId);
  return { ...p, subscribers: agg.c, subscribed_qty: agg.q, subscribed_cents: agg.f,
    my_qty: mine.q, my_amount_cents: mine.f }; }) }));
router.post('/ieo/subscribe', (req, res) => { try { let out; T.withTxn(() => { out = ieoSubscribe(req.userId, req.body.ieo_id || req.body.project_id || req.body.id, req.body.qty || (req.body.amount_cents ? (()=>{const pp=db.prepare('SELECT price FROM t118_ieo WHERE id=?').get(Number(req.body.ieo_id||req.body.project_id||req.body.id)); return pp&&pp.price? req.body.amount_cents/100/pp.price:0;})() : 0)); }); ok(res, out); } catch (e) { fail(res, e); } });
router.get('/ieo/my', (req, res) => ok(res, { items: db.prepare('SELECT * FROM t118_ieo_sub WHERE user_id=? ORDER BY id DESC LIMIT 50').all(req.userId) }));
router.get('/funding', (req, res) => { try { settleFunding({}); } catch {}
  ok(res, fundingInfo(String(req.query.code || 'BTC'))); });
router.post('/perp/order', idemMiddleware('trade118:perp-order'), (req, res) => /* fix1301 补入口前统一 xc 幂等：同键回放、异参 409 */ { try { tick(); assertTradeOpen('永续开仓');
  const r = inst(String(req.body.code || '')); if (!r) throw err1181('标的不存在', 404);
  if (r.halted) throw err1181('该标的停牌中');
  const side = req.body.side === 'short' ? 'short' : 'long';
  const qty = Number(req.body.qty); if (!validQty(qty)) throw err1181('数量不合法');
  const lev = Math.max(1, Math.min(r.lev_max || 1, Math.floor(Number(req.body.lev) || 1)));
  const trail = parseTrail(req.body);
  let out; T.withTxn(() => { out = openPos(req.userId, r, side, qty, lev, r.price,
    { kind: 'perp', margin_mode: req.body.margin_mode === 'cross' ? 'cross' : 'isolated',
      trail_pct: trail.trail_pct, trail_activation: trail.trail_activation,
      tp: Number(req.body.tp) || 0, sl: Number(req.body.sl) || 0 }); });
  ok(res, { ...out, funding: fundingInfo(r.code) }); } catch (e) { fail(res, e); } });
router.post('/book/order', idemMiddleware('trade118:book-order'), (req, res) => /* fix1301 补入口前统一 xc 幂等：同键回放、异参 409 */ { try { let out; T.withTxn(() => { out = createBookOrder(req.userId, req.body, 'book'); }); ok(res, out); } catch (e) { fail(res, e); } });
router.post('/iceberg/order', idemMiddleware('trade118:iceberg-order'), (req, res) => /* fix1301 补入口前统一 xc 幂等：同键回放、异参 409 */ { try { let out; T.withTxn(() => { out = createBookOrder(req.userId, req.body, 'iceberg'); }); ok(res, out); } catch (e) { fail(res, e); } });
router.post('/auction/order', idemMiddleware('trade118:auction-order'), (req, res) => /* fix1301 补入口前统一 xc 幂等：同键回放、异参 409 */ { try { let out; T.withTxn(() => { out = createBookOrder(req.userId, req.body, 'auction'); }); ok(res, out); } catch (e) { fail(res, e); } });
router.get('/book/:code', (req, res) => { const r = inst(req.params.code);
  if (!r) return fail(res, err1181('标的不存在', 404));
  const depth = bookDepth(r);
  ok(res, { code: r.code, bids: depth.bids, asks: depth.asks, depth_levels: 10,
    sealed_bid_qty: depth.sealed_bid_qty, sealed_ask_qty: depth.sealed_ask_qty,
    my_orders: db.prepare("SELECT * FROM t118_orders WHERE user_id=? AND code=? AND status IN ('pending','partial','auction') ORDER BY id DESC LIMIT 50")
      .all(req.userId, r.code).map(orderView),
    recent_fills: db.prepare('SELECT * FROM t118_fills WHERE code=? ORDER BY id DESC LIMIT 20').all(r.code) }); });
router.get('/auction/queue', (req, res) => { const code = String(req.query.code || '');
  const rows = db.prepare("SELECT code,side,price,SUM(qty-filled_qty) qty,COUNT(*) orders FROM t118_orders WHERE status='auction'" +
    (code ? ' AND code=?' : '') + ' GROUP BY code,side,price ORDER BY code,side,price DESC LIMIT 100').all(...(code ? [code] : []));
  ok(res, { queue: rows, my: db.prepare("SELECT * FROM t118_orders WHERE user_id=? AND status='auction' ORDER BY id DESC LIMIT 50").all(req.userId).map(orderView),
    session_closed: !!cfgN('session_closed', 0) }); });
router.post('/option/combo', (req, res) => { try { ok(res, openCombo(req.userId, req.body)); } catch (e) { fail(res, e); } });
router.post('/option/combo/close', idemMiddleware('trade118:option-combo-close'), (req, res) => /* fix1301 补入口前统一 xc 幂等：同键回放、异参 409 */ { try { ok(res, closeComboInternal(String(req.body.combo_id || ''), null, 'close', req.userId)); } catch (e) { fail(res, e); } });
router.get('/option/combos', (req, res) => ok(res, { items: db.prepare('SELECT * FROM t118_combo WHERE user_id=? ORDER BY created_at DESC LIMIT 50').all(req.userId)
  .map(c => ({ ...c, legs: db.prepare('SELECT * FROM t118_pos WHERE combo_id=? ORDER BY id').all(c.id) })) }));
router.post('/trailing', idemMiddleware('trade118:trailing'), (req, res) => /* fix1301 补入口前统一 xc 幂等：同键回放、异参 409 */ { try {
  const p = db.prepare("SELECT * FROM t118_pos WHERE id=? AND user_id=? AND status='open'").get(Number(req.body.position_id), req.userId);
  if (!p) throw err1181('持仓不存在', 404);
  const { trail_pct: trail, trail_activation: act } = parseTrail(req.body);
  const r = inst(p.code); const px = r ? r.price : p.entry;
  const peak = act && p.side !== 'short' ? Math.max(px, act) : act ? Math.min(px, act) : px;
  db.prepare('UPDATE t118_pos SET trail_pct=?,trail_activation=?,peak_price=? WHERE id=?').run(trail, act, peak, p.id);
  ok(res, { position_id: p.id, trail_pct: trail, trail_activation: act, peak_price: peak,
    note: trail ? (act ? '价格到达激活价 ' + act + ' 后，峰值回撤 ' + trail + '% 触发追踪止盈'
      : '峰值回撤 ' + trail + '% 触发追踪止盈') : '已关闭追踪止盈' }); } catch (e) { fail(res, e); } });
router.post('/margin-mode', idemMiddleware('trade118:margin-mode'), (req, res) => /* fix1301 补入口前统一 xc 幂等：同键回放、异参 409 */ { try {
  const p = db.prepare("SELECT * FROM t118_pos WHERE id=? AND user_id=? AND status='open'").get(Number(req.body.position_id), req.userId);
  if (!p) throw err1181('持仓不存在', 404);
  const mode = req.body.margin_mode === 'cross' ? 'cross' : 'isolated';
  if (mode !== (p.margin_mode || 'isolated')) {
    const r = inst(p.code); const pnl = posPnl(p, r ? r.price : p.entry);
    if (p.margin_cents + pnl < 0) throw err1181('该仓位已穿仓（浮亏超过保证金），不可切换保证金模式截断债务，先平仓或补仓');
  }
  db.prepare('UPDATE t118_pos SET margin_mode=? WHERE id=?').run(mode, p.id);
  ok(res, { position_id: p.id, margin_mode: mode }); } catch (e) { fail(res, e); } });
router.get('/futures/contracts', (req, res) => ok(res, { items: db.prepare("SELECT * FROM t118_inst WHERE market='future' AND enabled=1 ORDER BY code LIMIT 200").all()
  .map(r => ({ ...pubInst(r), days_to_expiry: r.expiry ? Math.max(0, Math.ceil((r.expiry - now()) / 86400000)) : null })) }));
router.post('/futures/roll', idemMiddleware('trade118:futures-roll'), (req, res) => /* fix1301 补入口前统一 xc 幂等：同键回放、异参 409 */ { try { ok(res, rollPosition(req.userId, req.body.position_id, req.body)); } catch (e) { fail(res, e); } });
router.get('/limits/:code', (req, res) => { const r = inst(req.params.code);
  if (!r) return fail(res, err1181('标的不存在', 404));
  const lim = limitPrices(r); const depth = bookDepth(r);
  ok(res, { code: r.code, board: lim.board, limit_pct: lim.pct, limit_up: lim.up, limit_down: lim.down,
    price: r.price, prev_close: r.prev_close, at_limit_up: lim.up > 0 && r.price >= lim.up - EPS,
    at_limit_down: lim.down > 0 && r.price <= lim.down + EPS,
    sealed_bid_qty: depth.sealed_bid_qty, sealed_ask_qty: depth.sealed_ask_qty, t_plus: tPlusOf(r) }); });

/* ---------- v1.18.1 后台接口 ---------- */
admin.post('/ieo', (req, res) => { try { const p = ieoCreate(req.body);
  writeLog(req.admin.id, 'trade118_ieo_create', 'trade118', 0, { detail: p.code }, req.ip); ok(res, { ieo: p }); } catch (e) { fail(res, e); } });
admin.get('/ieo', (req, res) => ok(res, { items: db.prepare('SELECT * FROM t118_ieo ORDER BY id DESC LIMIT 100').all().map(p => ({
  ...p, subscribers: db.prepare('SELECT COUNT(*) c FROM t118_ieo_sub WHERE ieo_id=?').get(p.id).c,
  subscribed_qty: db.prepare("SELECT COALESCE(SUM(qty),0) q FROM t118_ieo_sub WHERE ieo_id=? AND status='subscribed'").get(p.id).q,
  frozen_cents: db.prepare("SELECT COALESCE(SUM(frozen_cents),0) s FROM t118_ieo_sub WHERE ieo_id=? AND status='subscribed'").get(p.id).s })) }));
admin.post('/ieo/draw', (req, res) => { try { let out; T.withTxn(() => { out = ieoDraw(req.body.ieo_id, req.body.seed); });
  writeLog(req.admin.id, 'trade118_ieo_draw', 'trade118', 0, { detail: String(req.body.ieo_id) }, req.ip); ok(res, out); } catch (e) { fail(res, e); } });
admin.get('/funding', (req, res) => ok(res, { rate_bp: fundingRateBp(), interval_hours: 8,
  pots: db.prepare('SELECT * FROM t118_funding_pot ORDER BY code').all(),
  perp_positions: db.prepare("SELECT COUNT(*) c FROM t118_pos WHERE kind='perp' AND status='open'").get().c }));
admin.post('/funding/config', (req, res) => { const rate = Number(req.body.rate_bp);
  if (!Number.isFinite(rate) || Math.abs(rate) > 1000) return fail(res, err1181('费率不合法（bp/8h，±1000 内）'));
  setCfg('funding_rate_bp', rate);
  writeLog(req.admin.id, 'trade118_funding_config', 'trade118', 0, { detail: String(rate) }, req.ip);
  ok(res, { rate_bp: fundingRateBp(), interval_hours: 8 }); });
admin.post('/funding/settle', (req, res) => { try {
  const out = settleFunding({ force: true, code: req.body.code ? String(req.body.code) : undefined,
    rate_bp: req.body.rate_bp != null ? Number(req.body.rate_bp) : undefined });
  writeLog(req.admin.id, 'trade118_funding_settle', 'trade118', 0, { detail: JSON.stringify(out).slice(0, 200) }, req.ip);
  ok(res, out); } catch (e) { fail(res, e); } });
admin.post('/auction/run', (req, res) => { try { let out;
  T.withTxn(() => { out = runAuction(String(req.body.code || ''), { convert_resting: !!req.body.convert_resting }); });
  writeLog(req.admin.id, 'trade118_auction_run', 'trade118', 0, { detail: String(req.body.code || '') }, req.ip);
  ok(res, out); } catch (e) { fail(res, e); } });
admin.get('/auction/queue', (req, res) => ok(res, { items: db.prepare(
  "SELECT * FROM t118_orders WHERE status='auction' ORDER BY code,queue_at LIMIT 200").all().map(orderView),
  session_closed: !!cfgN('session_closed', 0) }));
admin.post('/session', (req, res) => { setCfg('session_closed', req.body.closed ? 1 : 0);
  writeLog(req.admin.id, 'trade118_session', 'trade118', 0, { detail: req.body.closed ? 'closed' : 'open' }, req.ip);
  ok(res, { session_closed: !!cfgN('session_closed', 0), note: '非交易时段下单自动进集合竞价预埋队列' }); });
admin.post('/futures/deliver', (req, res) => { try {
  const out = deliverFutures(String(req.body.code || ''), req.body.settle_price, 'delivery');
  writeLog(req.admin.id, 'trade118_futures_deliver', 'trade118', 0, { detail: out.code + ' ' + out.from_month + '->' + out.to_month }, req.ip);
  ok(res, out); } catch (e) { fail(res, e); } });
admin.get('/futures', (req, res) => ok(res, { items: db.prepare("SELECT code,name,price,contract_month,expiry,halted FROM t118_inst WHERE market='future' ORDER BY code LIMIT 200").all() }));
admin.get('/amm', (req, res) => ok(res, { pools: db.prepare('SELECT * FROM t118_pool ORDER BY id DESC LIMIT 100').all().map(poolView),
  lp_count: db.prepare("SELECT COUNT(*) c FROM t118_lp WHERE status='open'").get().c }));
admin.post('/amm/config', (req, res) => { const fee = Math.max(0, Math.min(500, Number(req.body.fee_bp) || 0));
  setCfg('amm_fee_bp', fee);
  if (req.body.code) db.prepare('UPDATE t118_pool SET fee_bp=? WHERE code=?').run(fee, String(req.body.code));
  writeLog(req.admin.id, 'trade118_amm_config', 'trade118', 0, { detail: 'fee_bp=' + fee }, req.ip);
  ok(res, { fee_bp: fee }); });


/* v1.18.1 前端兼容别名 */
router.get('/funding/:code', (req, res) => { try { settleFunding({}); } catch {} ok(res, fundingInfo(String(req.params.code || 'BTC'))); });
router.post('/amm/liquidity', idemMiddleware('trade118:amm-liquidity'), (req, res) => /* fix1301 补入口前统一 xc 幂等：同键回放、异参 409 */ { try { let out; T.withTxn(() => {
  const code = String(req.body.code || '');
  if (req.body.action === 'remove') out = ammRemove(req.userId, code, req.body);
  else { const pool = poolRow(code); const r = inst(code);
    const price = pool ? poolPrice(pool) : (r ? r.price : 0);
    /* amount0=标的数量、amount1=现金(元)：总投入(分)=(amount0*池价+amount1)*100 */
    const amtC = Number(req.body.amount_cents) > 0 ? Math.floor(Number(req.body.amount_cents))
      : Math.round(((Number(req.body.amount0) || 0) * price + (Number(req.body.amount1) || 0)) * 100);
    out = ammAdd(req.userId, code, amtC); } }); ok(res, out); } catch (e) { fail(res, e); } });
admin.post('/ieo/settle', (req, res) => { try { let out; T.withTxn(() => { out = ieoDraw(req.body.ieo_id || req.body.id || req.body.project_id, req.body.seed); });
  writeLog(req.admin.id, 'trade118_ieo_draw', 'trade118', 0, { detail: String(req.body.id || '') }, req.ip); ok(res, out); } catch (e) { fail(res, e); } });
admin.post('/ieo/update', (req, res) => { const st = ['open','upcoming','paused','closed','drawn'].includes(req.body.status) ? req.body.status : 'open';
  const info = db.prepare('UPDATE t118_ieo SET status=? WHERE id=?').run(st, Number(req.body.id || req.body.ieo_id));
  writeLog(req.admin.id, 'trade118_ieo_update', 'trade118', 0, { detail: String(req.body.id)+'='+st }, req.ip);
  ok(res, { updated: !!info.changes, status: st }); });
admin.post('/auction/match', (req, res) => { try { let out;
  T.withTxn(() => { out = runAuction(String(req.body.code || ''), { convert_resting: !!req.body.convert_resting }); });
  writeLog(req.admin.id, 'trade118_auction_run', 'trade118', 0, { detail: String(req.body.code || '') }, req.ip);
  ok(res, out); } catch (e) { fail(res, e); } });
admin.post('/auction/trigger', (req, res) => { try { let out;
  T.withTxn(() => { out = runAuction(String(req.body.code || ''), {}); }); ok(res, out); } catch (e) { fail(res, e); } });
admin.post('/funding/trigger', (req, res) => { try { ok(res, settleFunding({ force: true, code: req.body.code ? String(req.body.code) : undefined })); } catch (e) { fail(res, e); } });



/* ================= v1.18.2 后端补齐（不改版本号）：秒级行情增量流 / 撮合队列 /
   后台预计算缓存 / 四家稳市机构分级承接 / 信用融券做空。全部纯虚拟模拟。
   说明（无 Redis 架构）：单进程部署，增量流的 seq/环形缓冲/订阅表/撮合队列/
   限流计数都在内存 Map/Array，SQLite(t118_inst 等) 是唯一事实源；进程重启后
   seq 从 0 重记、客户端 since 对不上会收到 resync 全量快照。等价增量订阅推送
   = POST /stream/subscribe 订阅 + GET /stream/poll?since=seq 只拉变化项；
   若将来多实例部署，需把 seq/环形缓冲/队列迁到 Redis pub/sub + 分布式锁，
   接口语义（subscribe/poll/since/resync）可保持不变。 ================= */
db.exec(`
CREATE TABLE IF NOT EXISTS t118_stabilizer(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE,
 fund_cap_cents INTEGER DEFAULT 0, balance_cents INTEGER DEFAULT 0, enabled INTEGER DEFAULT 1,
 paused INTEGER DEFAULT 0, created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_stab_pos(stab_id INTEGER, code TEXT, qty REAL DEFAULT 0,
 avg_cost REAL DEFAULT 0, updated_at INTEGER, PRIMARY KEY(stab_id,code));
CREATE TABLE IF NOT EXISTS t118_stab_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, stab_id INTEGER,
 type TEXT, amount_cents INTEGER, balance_after INTEGER, code TEXT DEFAULT '', qty REAL DEFAULT 0,
 price REAL DEFAULT 0, note TEXT DEFAULT '', created_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_credit(user_id INTEGER PRIMARY KEY, status TEXT DEFAULT 'active',
 opened_at INTEGER, daily_date TEXT DEFAULT '', daily_short_cents INTEGER DEFAULT 0,
 total_interest_cents INTEGER DEFAULT 0, debt_cents INTEGER DEFAULT 0, warn_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS t118_borrow_stock(code TEXT PRIMARY KEY, total_qty REAL DEFAULT 0,
 borrowed_qty REAL DEFAULT 0, paused INTEGER DEFAULT 0, margin_ratio_bp INTEGER DEFAULT -1, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS t118_short_pos(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, code TEXT,
 qty REAL, entry REAL, margin_cents INTEGER, proceeds_cents INTEGER, interest_cents INTEGER DEFAULT 0,
 interest_last_at INTEGER, status TEXT DEFAULT 'open', opened_at INTEGER, closed_at INTEGER DEFAULT 0,
 close_price REAL DEFAULT 0, pnl_cents INTEGER DEFAULT 0, naked INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS t118_audit1182(id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT,
 type TEXT, detail TEXT DEFAULT '', created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_t118_short ON t118_short_pos(user_id,status);
CREATE INDEX IF NOT EXISTS idx_t118_short_code ON t118_short_pos(code,status);
CREATE INDEX IF NOT EXISTS idx_t118_stab_led ON t118_stab_ledger(stab_id,id);
`);
const ann1182 = (title, body) => db.prepare('INSERT INTO t118_ann(title,body,created_at) VALUES(?,?,?)')
  .run(String(title).slice(0, 80), String(body || '').slice(0, 500), now());
const audit1182 = (actor, type, detail) => { try {
  db.prepare('INSERT INTO t118_audit1182(actor,type,detail,created_at) VALUES(?,?,?,?)')
    .run(String(actor || 'system'), String(type), JSON.stringify(detail || {}).slice(0, 1000), now());
} catch {} };
const clampN = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };

/* ---------- 1) 秒级行情增量缓存 + 订阅/poll + 限流 ---------- */
const streamState = { seq: 0, ring: [], last: new Map(), subs: new Map(), hits: new Map(),
  cycles: 0, errors: 0, last_cycle_at: 0, last_cycle_ms: 0, last_error: '', running: false, timer: null, interval_ms: 0 };
function streamRateCheck(uid) {
  const limit = Math.max(1, Math.floor(cfgN('stream_rate_per_min', 180)));
  const t = now(); const arr = (streamState.hits.get(uid) || []).filter(x => t - x < 60000);
  if (arr.length >= limit) { streamState.hits.set(uid, arr);
    throw err1181('行情流请求太频繁（每用户每分钟上限 ' + limit + ' 次），稍后再试', 429); }
  arr.push(t); streamState.hits.set(uid, arr); return { used: arr.length, limit };
}
function snapshotStream() {
  // 内存 Map 存上次价格/盘口 hash，只变才记 seq 进环形缓冲；单标的异常隔离不拖垮整轮
  const t = now(); let changed = 0, isolated = 0;
  const book = new Map();
  try {
    const rows = db.prepare(`SELECT code,side,price,SUM(display_remaining) qty FROM t118_orders
      WHERE status IN ('pending','partial') AND match_mode IN ('book','iceberg') AND display_remaining>0
      GROUP BY code,side,price`).all();
    for (const x of rows) { const b = book.get(x.code) || { bid: 0, ask: 0, bid_qty: 0, ask_qty: 0 };
      if (x.side === 'long' && x.price > b.bid) { b.bid = x.price; b.bid_qty = x.qty; }
      if (x.side === 'short' && (!b.ask || x.price < b.ask)) { b.ask = x.price; b.ask_qty = x.qty; }
      book.set(x.code, b); }
  } catch (e) { isolated++; }
  const rows = db.prepare('SELECT * FROM t118_inst WHERE enabled=1 ORDER BY code').all();
  const ringMax = Math.max(100, Math.floor(cfgN('stream_ring', 2000)));
  for (const r of rows) {
    try {
      const b = book.get(r.code) || { bid: 0, ask: 0, bid_qty: 0, ask_qty: 0 };
      const hash = [r.price, b.bid, b.bid_qty, b.ask, b.ask_qty, r.halted].join('|');
      const prev = streamState.last.get(r.code);
      if (prev && prev.hash === hash) continue;
      const item = { seq: ++streamState.seq, code: r.code, name: r.name, market: r.market,
        price: r.price, prev_close: r.prev_close,
        change_pct: r.prev_close ? +(((r.price - r.prev_close) / r.prev_close) * 100).toFixed(2) : 0,
        halted: !!r.halted, best_bid: b.bid || null, best_ask: b.ask || null,
        bid_qty: b.bid_qty || 0, ask_qty: b.ask_qty || 0, hash, ts: t, virtual: true };
      streamState.last.set(r.code, item); streamState.ring.push(item); changed++;
      if (streamState.ring.length > ringMax) streamState.ring.splice(0, streamState.ring.length - ringMax);
    } catch (e) { isolated++; streamState.last_error = r.code + ': ' + e.message; }
  }
  return { changed, isolated, seq: streamState.seq, instruments: rows.length, ts: t };
}
function subscribeStream(uid, codes) {
  streamRateCheck(uid);
  const maxCodes = Math.max(1, Math.floor(cfgN('stream_max_codes', 300))); // 默认覆盖全市场列表(~294)，否则列表页秒级订阅必失败
  const list = [...new Set((Array.isArray(codes) ? codes : []).map(c => String(c).trim()).filter(Boolean))];
  if (!list.length) { streamState.subs.delete(uid); // 空数组=取消订阅（前端退出页时调用）
    return { subscribed: [], unsubscribed: true, seq: streamState.seq, snapshot: [], next_poll_after_ms: 300, server_time: now(), virtual: true }; }
  if (list.length > maxCodes) throw err1181('单次订阅上限 ' + maxCodes + ' 个标的');
  const valid = list.filter(c => inst(c));
  if (!valid.length) throw err1181('订阅标的均不存在', 404);
  streamState.subs.set(uid, { codes: new Set(valid), at: now() });
  snapshotStream();
  return { subscribed: valid, invalid: list.filter(c => !valid.includes(c)), seq: streamState.seq,
    snapshot: valid.map(c => streamState.last.get(c)).filter(Boolean),
    poll: '/api/trade118/stream/poll?since=' + streamState.seq,
    note: '增量订阅：保存 seq，之后 poll?since=seq 只返回变化项；seq 对不上返回 resync 全量快照', next_poll_after_ms: 300, server_time: now(), virtual: true };
}
function pollStream(uid, sinceRaw, codesRaw) {
  const rate = streamRateCheck(uid);
  snapshotStream(); // poll 时也推进一次快照，保证 since 语义即时（tick 本身有 900ms 节流）
  const sub = streamState.subs.get(uid);
  let codes = null;
  if (codesRaw) codes = new Set(String(codesRaw).split(',').map(s => s.trim()).filter(Boolean));
  else if (sub) codes = sub.codes;
  const since = Math.floor(Number(sinceRaw) || 0);
  const oldest = streamState.ring.length ? streamState.ring[0].seq : streamState.seq + 1;
  if (since > streamState.seq || (since > 0 && since < oldest - 1)) {
    const snap = [...streamState.last.values()].filter(x => !codes || codes.has(x.code));
    return { resync: true, seq: streamState.seq, items: snap, rate, next_poll_after_ms: 300, server_time: now(),
      note: 'since 已过期或来自旧进程，已返回订阅标的全量快照，请以新 seq 继续增量 poll', virtual: true };
  }
  const items = streamState.ring.filter(x => x.seq > since && (!codes || codes.has(x.code)));
  return { resync: false, seq: streamState.seq, since, items, changed: items.length, rate,
    subscribed: codes ? [...codes] : null, server_ts: now(), server_time: now(), next_poll_after_ms: 300, virtual: true };
}
function streamStats() {
  return { seq: streamState.seq, ring: streamState.ring.length, cached: streamState.last.size,
    subscribers: streamState.subs.size, cycles: streamState.cycles, errors: streamState.errors,
    last_cycle_at: streamState.last_cycle_at, last_cycle_ms: streamState.last_cycle_ms,
    last_error: streamState.last_error, interval_ms: streamState.interval_ms,
    enabled: !!cfgN('stream_on', 1), queue_depth: matchQueue.length, virtual: true,
    note: '内存增量流（无 Redis）：SQLite 为事实源，重启后 seq 重记、客户端走 resync' };
}

/* ---------- 撮合队列：内存串行队列，入队即返回状态 ---------- */
const matchQueue = []; const queueJobs = new Map(); let queueSeq1182 = 0, queueRunning = false;
function enqueueOrder(uid, body) {
  body = body || {};
  if (cfgN('halt_all', 0)) throw err1181('市场熔断中，暂停交易');
  const r = inst(String(body.code || ''));
  if (!r || !r.enabled) throw err1181('标的不存在或已下架', 404);
  if (r.halted) throw err1181('该标的停牌中');
  const qty = Number(body.qty); if (!validQty(qty)) throw err1181('数量不合法');
  const maxQ = Math.max(1, Math.floor(cfgN('queue_max', 500)));
  const userMax = Math.max(1, Math.floor(cfgN('queue_user_max', 50)));
  if (matchQueue.length >= maxQ) throw err1181('撮合队列已满（' + maxQ + '），稍后再试', 429);
  if (matchQueue.filter(j => j.uid === uid).length >= userMax) throw err1181('你的排队委托已达上限 ' + userMax, 429);
  const job = { queue_id: 'q' + (++queueSeq1182) + '_' + now().toString(36), uid,
    body: { ...body, code: r.code, qty, side: body.side === 'short' || body.side === 'sell' ? 'short' : 'long',
      type: ['market', 'limit', 'book'].includes(body.type) ? body.type : 'market' },
    status: 'queued', created_at: now(), done_at: 0, result: null, error: '' };
  matchQueue.push(job); queueJobs.set(job.queue_id, job);
  if (queueJobs.size > 2000) { for (const [k, v] of queueJobs) { if (v.status === 'done' || v.status === 'failed') queueJobs.delete(k); if (queueJobs.size <= 1500) break; } }
  audit1182('user:' + uid, 'queue_enqueue', { queue_id: job.queue_id, code: r.code, qty });
  setImmediate(() => { processQueue().catch(() => {}); });
  return { queue_id: job.queue_id, status: job.status, position: matchQueue.length, code: r.code,
    note: '已入撮合队列串行处理，用 GET /queue/order/:queue_id 查状态', virtual: true };
}
async function processQueue() {
  if (queueRunning) return; queueRunning = true;
  try {
    while (matchQueue.length) {
      const job = matchQueue.shift(); job.status = 'processing';
      try {
        let out;
        T.withTxn(() => {
          if (cfgN('halt_all', 0)) throw err1181('市场熔断中，暂停交易');
          const r = inst(job.body.code); if (!r || r.halted) throw err1181('标的不存在或停牌中', 404);
          const lev = Math.max(1, Math.min(r.lev_max || 1, Math.floor(Number(job.body.lev) || 1)));
          if (job.body.type === 'limit' || job.body.type === 'book')
            out = createBookOrder(job.uid, { ...job.body, lev }, 'book');
          else { const trail = parseTrail(job.body);
            out = openPos(job.uid, r, job.body.side, job.body.qty, lev, r.price,
              { margin_mode: job.body.margin_mode === 'cross' ? 'cross' : 'isolated',
                trail_pct: trail.trail_pct, trail_activation: trail.trail_activation,
                tp: Number(job.body.tp) || 0, sl: Number(job.body.sl) || 0, note: '队列撮合 ' + job.queue_id }); }
        });
        job.status = 'done'; job.result = out;
      } catch (e) { job.status = 'failed'; job.error = e.message; }
      job.done_at = now();
      audit1182('system', 'queue_' + job.status, { queue_id: job.queue_id, uid: job.uid, error: job.error || undefined });
      await new Promise(res => setImmediate(res)); // 让出事件循环，不堵行情/HTTP
    }
  } finally { queueRunning = false; }
}
function queueStatus(uid, queueId) {
  if (queueId) { const j = queueJobs.get(String(queueId));
    if (!j || (uid != null && j.uid !== uid)) throw err1181('队列委托不存在', 404);
    return { queue_id: j.queue_id, status: j.status, code: j.body.code, side: j.body.side, qty: j.body.qty,
      created_at: j.created_at, done_at: j.done_at, result: j.result, error: j.error, virtual: true }; }
  return { depth: matchQueue.length, running: queueRunning,
    my: [...queueJobs.values()].filter(j => j.uid === uid).slice(-20)
      .map(j => ({ queue_id: j.queue_id, status: j.status, code: j.body.code, qty: j.body.qty, error: j.error })),
    virtual: true };
}

/* ---------- 后台预计算缓存：定时预计算，dashboard 只读缓存 ---------- */
const perfCache = { data: null, at: 0, computes: 0 };
function computePerfDashboard() {
  const t = now(); const dayAgo = t - 86400000;
  const data = {
    instruments: db.prepare('SELECT COUNT(*) c FROM t118_inst WHERE enabled=1').get().c,
    by_market: db.prepare('SELECT market,COUNT(*) c,ROUND(AVG(CASE WHEN prev_close>0 THEN (price-prev_close)/prev_close*100 END),2) avg_change_pct FROM t118_inst WHERE enabled=1 GROUP BY market').all(),
    index: indexChange(),
    top_up: db.prepare("SELECT code,name,price,ROUND((price-prev_close)/prev_close*100,2) change_pct FROM t118_inst WHERE enabled=1 AND prev_close>0 ORDER BY change_pct DESC LIMIT 10").all(),
    top_down: db.prepare("SELECT code,name,price,ROUND((price-prev_close)/prev_close*100,2) change_pct FROM t118_inst WHERE enabled=1 AND prev_close>0 ORDER BY change_pct ASC LIMIT 10").all(),
    accounts: db.prepare('SELECT COUNT(*) c,COALESCE(SUM(cash_cents),0) cash_cents,COALESCE(SUM(frozen_cents),0) frozen_cents FROM t118_acc').get(),
    open_positions: db.prepare("SELECT COUNT(*) c FROM t118_pos WHERE status='open'").get().c,
    pending_orders: db.prepare("SELECT COUNT(*) c FROM t118_orders WHERE status IN ('pending','partial','auction')").get().c,
    ledger_day: db.prepare('SELECT COUNT(*) c,COALESCE(SUM(amount_cents),0) amount_cents FROM t118_ledger WHERE created_at>?').get(dayAgo),
    fills_day: db.prepare('SELECT COUNT(*) c FROM t118_fills WHERE created_at>?').get(dayAgo).c,
    liquidations_day: db.prepare("SELECT COUNT(*) c FROM t118_ledger WHERE type LIKE 'liquidate%' AND created_at>?").get(dayAgo).c,
    stabilizer: stabilizerTotals(), credit: creditTotals(),
    stream: streamStats(), halt_all: !!cfgN('halt_all', 0), mood_bp: cfgN('mood_bp', 0),
    computed_at: t, virtual: true };
  perfCache.data = data; perfCache.at = t; perfCache.computes++;
  return data;
}
function perfDashboard(force) {
  const ttl = Math.max(500, Math.floor(cfgN('perf_cache_ms', 5000)));
  const stale = !perfCache.data || now() - perfCache.at >= ttl;
  if (force || stale) computePerfDashboard();
  return { ...perfCache.data, cache_age_ms: now() - perfCache.at, cache_ttl_ms: ttl,
    computes: perfCache.computes, served_from_cache: !(force || stale) };
}

/* ---------- 2) 四家稳市机构 ---------- */
const STAB_SEED = [ ['汇鑫稳投', 8000000000], ['国诚资管', 6000000000],
  ['恒信平准基金', 5000000000], ['长信保障资本', 4000000000] ]; // 资金上限（分）：8000万/6000万/5000万/4000万元虚拟币
function seedStabilizers() {
  const ins = db.prepare(`INSERT OR IGNORE INTO t118_stabilizer(name,fund_cap_cents,balance_cents,enabled,paused,created_at,updated_at)
    VALUES(?,?,?,1,0,?,?)`);
  STAB_SEED.forEach(([name, cap]) => ins.run(name, cap, cap, now(), now()));
}
try { seedStabilizers(); } catch (e) { console.error('t118 stabilizer seed', e.message); }
function indexChange() {
  const r = db.prepare(`SELECT COUNT(*) c, AVG((price-prev_close)/prev_close*100) avg_pct,
    SUM(CASE WHEN price<prev_close THEN 1 ELSE 0 END) down_c, SUM(CASE WHEN price>prev_close THEN 1 ELSE 0 END) up_c
    FROM t118_inst WHERE market='stock' AND enabled=1 AND prev_close>0`).get();
  return { stocks: r.c || 0, avg_change_pct: r.avg_pct == null ? 0 : +r.avg_pct.toFixed(4),
    down: r.down_c || 0, up: r.up_c || 0, note: '指数口径=全部股票相对昨收涨跌幅均值（模拟）' };
}
function stabTier(idxPct) {
  if (idxPct <= cfgN('stab_drop_three_pct', -7)) return 3;
  if (idxPct <= cfgN('stab_drop_two_pct', -4)) return 2;
  if (idxPct <= cfgN('stab_drop_one_pct', -2)) return 1;
  return 0;
}
function stabRows() { return db.prepare('SELECT * FROM t118_stabilizer ORDER BY id').all(); }
function stabHoldings(stabId) {
  return db.prepare('SELECT * FROM t118_stab_pos WHERE stab_id=? AND qty>0 ORDER BY code').all(stabId).map(h => {
    const r = inst(h.code); const price = r ? r.price : h.avg_cost;
    return { ...h, name: r ? r.name : h.code, price, value_cents: Math.round(h.qty * price * 100),
      pnl_cents: Math.round(h.qty * (price - h.avg_cost) * 100) }; });
}
function stabilizerTotals() {
  const rows = stabRows();
  const holdValue = db.prepare(`SELECT COALESCE(SUM(p.qty*i.price*100),0) v FROM t118_stab_pos p
    JOIN t118_inst i ON i.code=p.code WHERE p.qty>0`).get().v;
  return { institutions: rows.length, enabled: rows.filter(x => x.enabled && !x.paused).length,
    fund_cap_cents: rows.reduce((s, x) => s + x.fund_cap_cents, 0),
    balance_cents: rows.reduce((s, x) => s + x.balance_cents, 0),
    holdings_value_cents: Math.round(holdValue), virtual: true };
}
function stabilizerOverview(adminView) {
  const idx = indexChange(); const tier = stabTier(idx.avg_change_pct);
  return { index: idx, tier, auto_on: !!cfgN('stab_on', 1), halt_all: !!cfgN('halt_all', 0),
    thresholds: { level_one_pct: cfgN('stab_drop_one_pct', -2), level_two_pct: cfgN('stab_drop_two_pct', -4),
      level_three_pct: cfgN('stab_drop_three_pct', -7), recover_pct: cfgN('stab_recover_pct', 1),
      sell_on_recover: !!cfgN('stab_sell_on_recover', 0), circuit_on: !!cfgN('stab_circuit_on', 0),
      circuit_pct: cfgN('stab_circuit_pct', -9) },
    totals: stabilizerTotals(),
    institutions: stabRows().map(s => ({ id: s.id, name: s.name, fund_cap_cents: s.fund_cap_cents,
      balance_cents: s.balance_cents, used_cents: s.fund_cap_cents - s.balance_cents,
      enabled: !!s.enabled, paused: !!s.paused,
      holdings: adminView ? stabHoldings(s.id) : stabHoldings(s.id).map(h => ({ code: h.code, name: h.name, qty: h.qty })) })),
    announcements: db.prepare("SELECT * FROM t118_ann WHERE title LIKE '%稳市%' ORDER BY id DESC LIMIT 20").all(),
    virtual: true, notice: VIRTUAL_NOTICE };
}
function stabLedger(stab, type, amount, code, qty, price, note) {
  const cur = db.prepare('SELECT balance_cents FROM t118_stabilizer WHERE id=?').get(stab.id);
  db.prepare(`INSERT INTO t118_stab_ledger(stab_id,type,amount_cents,balance_after,code,qty,price,note,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(stab.id, type, Math.round(amount), cur ? cur.balance_cents : 0,
    code || '', qty || 0, price || 0, note || '', now());
}
/* 单家承接买入：扣机构资金、记持仓(均价)/流水；资金不足按余额缩量，耗尽返回 exhausted */
function stabBuy(stab, code, budgetCents, why) {
  const r = inst(code); if (!r || r.halted) return { skipped: true, reason: '停牌或不存在', code };
  const fresh = db.prepare('SELECT * FROM t118_stabilizer WHERE id=?').get(stab.id);
  if (!fresh || !fresh.enabled || fresh.paused) return { skipped: true, reason: '机构已暂停', code };
  if (fresh.balance_cents <= 0) return { skipped: true, exhausted: true, reason: '资金耗尽', code, stab: fresh.name };
  const budget = Math.min(Math.floor(budgetCents), fresh.balance_cents);
  let qty = Math.floor((budget / 100) / r.price);
  if (qty < 1) return { skipped: true, reason: '预算不足买 1 股', code, stab: fresh.name };
  let cost = Math.round(qty * r.price * 100);
  const fee = Math.ceil(cost * (r.fee_bp || 5) / 10000);
  if (cost + fee > fresh.balance_cents) { qty = Math.floor(((fresh.balance_cents - fee) / 100) / r.price);
    if (qty < 1) return { skipped: true, exhausted: true, reason: '资金耗尽', code, stab: fresh.name };
    cost = Math.round(qty * r.price * 100); }
  const fee2 = Math.ceil(cost * (r.fee_bp || 5) / 10000);
  db.prepare('UPDATE t118_stabilizer SET balance_cents=balance_cents-?,updated_at=? WHERE id=? AND balance_cents>=?')
    .run(cost + fee2, now(), fresh.id, cost + fee2);
  const old = db.prepare('SELECT * FROM t118_stab_pos WHERE stab_id=? AND code=?').get(fresh.id, code);
  const newQty = (old ? old.qty : 0) + qty;
  const avg = old && old.qty > 0 ? (old.avg_cost * old.qty + r.price * qty) / newQty : r.price;
  db.prepare(`INSERT INTO t118_stab_pos(stab_id,code,qty,avg_cost,updated_at) VALUES(?,?,?,?,?)
    ON CONFLICT(stab_id,code) DO UPDATE SET qty=excluded.qty,avg_cost=excluded.avg_cost,updated_at=excluded.updated_at`)
    .run(fresh.id, code, newQty, avg, now());
  stabLedger(fresh, 'buy', -(cost + fee2), code, qty, r.price, (why || '分级承接') + ' 手续费' + (fee2 / 100).toFixed(2));
  return { stab_id: fresh.id, stab: fresh.name, code, name: r.name, qty, price: r.price,
    cost_cents: cost, fee_cents: fee2, balance_after: fresh.balance_cents - cost - fee2 };
}
function stabSell(stab, code, qtyWanted, why) {
  const r = inst(code); const h = db.prepare('SELECT * FROM t118_stab_pos WHERE stab_id=? AND code=?').get(stab.id, code);
  if (!r || !h || !(h.qty > 0)) return { skipped: true, reason: '无持仓', code };
  const qty = Math.min(h.qty, Math.max(0, Math.floor(qtyWanted)));
  if (qty < 1) return { skipped: true, reason: '数量不足', code };
  const gross = Math.round(qty * r.price * 100);
  const fee = Math.ceil(gross * (r.fee_bp || 5) / 10000);
  db.prepare('UPDATE t118_stab_pos SET qty=qty-?,updated_at=? WHERE stab_id=? AND code=?').run(qty, now(), stab.id, code);
  db.prepare('UPDATE t118_stabilizer SET balance_cents=balance_cents+?,updated_at=? WHERE id=?').run(gross - fee, now(), stab.id);
  stabLedger(stab, 'sell', gross - fee, code, qty, r.price, (why || '回暖减仓') + ' 手续费' + (fee / 100).toFixed(2));
  return { stab_id: stab.id, stab: stab.name, code, qty, price: r.price, proceeds_cents: gross - fee,
    pnl_cents: Math.round(qty * (r.price - h.avg_cost) * 100) - fee };
}
const stabLastAction = { tier: 0, at: 0, recover_at: 0 };
function stabAuto(opts) {
  opts = opts || {};
  if (!cfgN('stab_on', 1) && !opts.force) return { acted: false, reason: '稳市自动承接已关闭(cfg stab_on)' };
  const idx = indexChange();
  // 熔断联动：cfg 开启且跌幅触及熔断线 -> 全市场熔断 + 公告（默认关，避免误伤）
  if (cfgN('stab_circuit_on', 0) && idx.avg_change_pct <= cfgN('stab_circuit_pct', -9) && !cfgN('halt_all', 0)) {
    setCfg('halt_all', 1);
    ann1182('稳市公告：市场熔断', '模拟指数跌幅 ' + idx.avg_change_pct + '% 触及熔断线，已暂停交易，稳市机构待命。');
    audit1182('system', 'stab_circuit_halt', { index: idx });
    return { acted: true, circuit_halt: true, index: idx };
  }
  if (cfgN('halt_all', 0) && !cfgN('stab_buy_in_halt', 0) && !opts.force)
    return { acted: false, reason: '市场熔断中，稳市承接暂停（cfg stab_buy_in_halt 可改）', index: idx };
  const tier = opts.tier ? clampN(opts.tier, 1, 3, 1) : stabTier(idx.avg_change_pct);
  if (!tier) {
    // 回暖减仓（开关 cfg，默认关）
    if (cfgN('stab_sell_on_recover', 0) && idx.avg_change_pct >= cfgN('stab_recover_pct', 1)) {
      const cooldown = Math.max(0, cfgN('stab_cooldown_ms', 60000));
      if (!opts.ignore_cooldown && now() - stabLastAction.recover_at < cooldown)
        return { acted: false, reason: '回暖减仓冷却中', index: idx };
      const pct = clampN(cfgN('stab_sell_pct', 25), 1, 100, 25) / 100;
      const sells = [];
      T.withTxn(() => { for (const s of stabRows().filter(x => x.enabled && !x.paused))
        for (const h of stabHoldings(s.id)) { const out = stabSell(s, h.code, Math.max(1, Math.floor(h.qty * pct)), '回暖减仓');
          if (!out.skipped) sells.push(out); } });
      if (sells.length) { stabLastAction.recover_at = now();
        ann1182('稳市公告：回暖减仓', '模拟指数回暖至 ' + idx.avg_change_pct + '%，稳市机构按计划减仓 ' + sells.length + ' 笔，资金回笼待命。');
        audit1182(opts.actor || 'system', 'stab_recover_sell', { sells: sells.length, index: idx }); }
      return { acted: sells.length > 0, recover_sell: sells, index: idx };
    }
    return { acted: false, reason: '未触发分级阈值', index: idx, tier: 0 };
  }
  const cooldown = Math.max(0, cfgN('stab_cooldown_ms', 60000));
  if (!opts.ignore_cooldown && stabLastAction.tier === tier && now() - stabLastAction.at < cooldown)
    return { acted: false, reason: '同级承接冷却中（防秒级循环把资金打光）', index: idx, tier };
  const participants = stabRows().filter(x => x.enabled && !x.paused)
    .slice(0, tier === 1 ? 1 : tier === 2 ? 2 : 4); // 分级：L1 一家、L2 两家、L3 四家协同
  if (!participants.length) return { acted: false, reason: '四家机构均已暂停/禁用', index: idx, tier };
  const batchBp = tier === 1 ? cfgN('stab_batch_bp_one', 50) : tier === 2 ? cfgN('stab_batch_bp_two', 100) : cfgN('stab_batch_bp_three', 200);
  const targetN = Math.max(1, Math.floor(cfgN('stab_targets', 5)));
  const targets = db.prepare(`SELECT code FROM t118_inst WHERE market='stock' AND enabled=1 AND halted=0 AND prev_close>0
    ORDER BY (price-prev_close)/prev_close ASC LIMIT ?`).all(targetN).map(x => x.code);
  if (!targets.length) return { acted: false, reason: '无可承接股票标的', index: idx, tier };
  const buys = [], exhausted = [];
  T.withTxn(() => {
    for (const s of participants) {
      const batch = Math.floor(s.fund_cap_cents * batchBp / 10000); // 分批限额：单批占资金上限比例
      const perTarget = Math.floor(batch / targets.length);
      for (const code of targets) { const out = stabBuy(s, code, perTarget, 'L' + tier + ' 分级承接');
        if (out.skipped) { if (out.exhausted) exhausted.push(s.name); } else buys.push(out); }
    }
    // 承接的价格托底效应（模拟）：被承接标的小幅上修，仍受涨跌停带约束
    const impactBp = cfgN('stab_impact_bp', 5) * tier;
    if (impactBp > 0) for (const code of [...new Set(buys.map(b => b.code))]) { const r = inst(code);
      if (r) db.prepare('UPDATE t118_inst SET price=?,updated_at=? WHERE code=?')
        .run(clampToLimit(r, +(r.price * (1 + impactBp / 10000)).toFixed(6)), now(), code); }
  });
  stabLastAction.tier = tier; stabLastAction.at = now();
  const totalCost = buys.reduce((s, b) => s + b.cost_cents + b.fee_cents, 0);
  if (buys.length) ann1182('稳市公告：L' + tier + ' 协同承接',
    '模拟指数跌幅 ' + idx.avg_change_pct + '%，' + participants.map(p => p.name).join('、') +
    ' 分级承接买入 ' + buys.length + ' 笔，合计 ' + (totalCost / 100).toFixed(2) + ' 元（虚拟模拟）。' +
    (exhausted.length ? ' 其中 ' + [...new Set(exhausted)].join('、') + ' 资金已耗尽，暂停承接。' : ''));
  audit1182(opts.actor || 'system', 'stab_auto_buy', { tier, index: idx, buys: buys.length, total_cost_cents: totalCost, exhausted: [...new Set(exhausted)] });
  return { acted: buys.length > 0, tier, index: idx, participants: participants.map(p => p.name),
    buys, total_cost_cents: totalCost, exhausted: [...new Set(exhausted)], virtual: true };
}
function findStab(body) {
  if (body.stab_id || body.id) return db.prepare('SELECT * FROM t118_stabilizer WHERE id=?').get(Number(body.stab_id || body.id));
  if (body.name || body.stab) return db.prepare('SELECT * FROM t118_stabilizer WHERE name=?').get(String(body.name || body.stab));
  return null;
}
function stabAction(body, actor) {
  body = body || {};
  const action = String(body.action || '');
  const alias = { '协同': 'coordinate', coordinate: 'coordinate', '单增持': 'single', single: 'single',
    '增持': 'single', '注入': 'inject', inject: 'inject', '暂停': 'pause', pause: 'pause',
    '恢复': 'resume', resume: 'resume', '公告': 'announce', announce: 'announce',
    '减仓': 'sell', sell: 'sell' };
  const act = alias[action];
  if (!act) throw err1181('action 不合法：协同/单增持/注入/暂停/恢复/减仓/公告');
  let out;
  T.withTxn(() => {
    if (act === 'coordinate') out = stabAuto({ force: true, ignore_cooldown: true, tier: body.tier || body.level, actor });
    else if (act === 'announce') { const title = String(body.title || '稳市公告').slice(0, 80);
      ann1182(title.startsWith('稳市') ? title : '稳市公告：' + title, String(body.body || body.content || ''));
      out = { announced: true, title }; }
    else if (act === 'pause' || act === 'resume') {
      const s = findStab(body); const paused = act === 'pause' ? 1 : 0;
      if (s) db.prepare('UPDATE t118_stabilizer SET paused=?,updated_at=? WHERE id=?').run(paused, now(), s.id);
      else { db.prepare('UPDATE t118_stabilizer SET paused=?,updated_at=?').run(paused, now());
        if (body.global) setCfg('stab_on', paused ? 0 : 1); }
      out = { paused: !!paused, scope: s ? s.name : '全部四家', auto_on: !!cfgN('stab_on', 1) };
    } else if (act === 'inject') {
      const s = findStab(body); if (!s) throw err1181('请指定机构 stab_id 或 name', 404);
      const amt = Math.floor(Number(body.amount_cents)); if (!(amt > 0)) throw err1181('注入金额 amount_cents 不合法');
      db.prepare('UPDATE t118_stabilizer SET balance_cents=balance_cents+?,fund_cap_cents=fund_cap_cents+?,updated_at=? WHERE id=?')
        .run(amt, amt, now(), s.id);
      stabLedger(s, 'inject', amt, '', 0, 0, '站长注入稳市资金');
      ann1182('稳市公告：资金注入', s.name + ' 获注入 ' + (amt / 100).toFixed(2) + ' 元（虚拟模拟），承接能力恢复。');
      out = { stab: s.name, injected_cents: amt, balance_cents: s.balance_cents + amt, fund_cap_cents: s.fund_cap_cents + amt };
    } else if (act === 'single') {
      const s = findStab(body); if (!s) throw err1181('请指定机构 stab_id 或 name', 404);
      const code = String(body.code || ''); const r = inst(code); if (!r) throw err1181('标的不存在', 404);
      const budget = Number(body.amount_cents) > 0 ? Math.floor(Number(body.amount_cents))
        : Number(body.qty) > 0 ? Math.ceil(Number(body.qty) * r.price * 100 * 1.01) : 0;
      if (!(budget > 0)) throw err1181('请给 amount_cents 或 qty');
      out = stabBuy(s, code, budget, '站长指令单增持');
      if (out.skipped) throw err1181('增持未执行：' + out.reason);
      ann1182('稳市公告：单机构增持', s.name + ' 增持 ' + r.name + ' ' + out.qty + ' 股（虚拟模拟）。');
    } else if (act === 'sell') {
      const s = findStab(body); if (!s) throw err1181('请指定机构 stab_id 或 name', 404);
      out = stabSell(s, String(body.code || ''), Number(body.qty) || 0, '站长指令减仓');
      if (out.skipped) throw err1181('减仓未执行：' + out.reason);
    }
  });
  audit1182(actor || 'admin', 'stab_action_' + act, { action, result: JSON.stringify(out).slice(0, 300) });
  return { action: act, ...out, overview: stabilizerOverview(true), virtual: true };
}

/* ---------- 3) 信用融券做空 ---------- */
function creditCfgView() {
  return { on: !!cfgN('credit_on', 1), global_off: !!cfgN('credit_global_off', 0),
    min_cash_cents: cfgN('credit_min_cash_cents', 100000),
    margin_ratio_bp: cfgN('credit_margin_bp', 5000), interest_bp_day: cfgN('credit_interest_bp_day', 5),
    warn_ratio_bp: cfgN('credit_warn_bp', 13000), liq_ratio_bp: cfgN('credit_liq_bp', 11000),
    naked_on: !!cfgN('credit_naked_on', 0), daily_limit_cents: cfgN('credit_daily_limit_cents', 0), // 0=不限（默认）
    mood_on: !!cfgN('credit_mood_on', 0), mood_max_bp: cfgN('credit_mood_max_bp', 30), virtual: true };
}
function ensureBorrow(code) {
  let b = db.prepare('SELECT * FROM t118_borrow_stock WHERE code=?').get(code);
  if (!b) { db.prepare('INSERT INTO t118_borrow_stock(code,total_qty,borrowed_qty,paused,margin_ratio_bp,updated_at) VALUES(?,?,0,0,-1,?)')
      .run(code, Math.max(0, cfgN('credit_borrow_total_qty', 100000)), now());
    b = db.prepare('SELECT * FROM t118_borrow_stock WHERE code=?').get(code); }
  return b;
}
function borrowView(b) { const r = inst(b.code);
  return { code: b.code, name: r ? r.name : b.code, price: r ? r.price : 0, total_qty: b.total_qty,
    borrowed_qty: b.borrowed_qty, available_qty: Math.max(0, b.total_qty - b.borrowed_qty),
    paused: !!b.paused, margin_ratio_bp: b.margin_ratio_bp >= 0 ? b.margin_ratio_bp : cfgN('credit_margin_bp', 5000) }; }
function creditRow(uid) { return db.prepare('SELECT * FROM t118_credit WHERE user_id=?').get(uid); }
function creditOpen(uid) {
  if (!cfgN('credit_on', 1) || cfgN('credit_global_off', 0)) throw err1181('融券业务已暂停');
  const exist = creditRow(uid);
  if (exist) { if (exist.status === 'frozen') throw err1181('你的融券账户已被监管冻结');
    return { opened: true, already: true, account: exist }; }
  const minCash = cfgN('credit_min_cash_cents', 100000);
  const a = acc(uid);
  const equityCash = a.cash_cents + (a.frozen_cents || 0) - totalDebtCents(uid);
  if (equityCash < minCash)
    throw err1181('开通融券门槛：交易账户净现金（现金+冻结-欠款）需 ≥ ' + (minCash / 100).toFixed(2) + ' 元，当前 ' + (equityCash / 100).toFixed(2) + ' 元');
  db.prepare("INSERT INTO t118_credit(user_id,status,opened_at) VALUES(?,'active',?)").run(uid, now());
  ledger(uid, 'credit_open', 0, '', '开通信用融券账户');
  audit1182('user:' + uid, 'credit_open', { cash_cents: a.cash_cents });
  return { opened: true, account: creditRow(uid), cfg: creditCfgView() };
}
function projectedInterest(p, ts) {
  const elapsed = Math.max(0, (ts || now()) - (p.interest_last_at || p.opened_at));
  const add = Math.round(p.proceeds_cents * cfgN('credit_interest_bp_day', 5) / 10000 * elapsed / 86400000);
  return { accrued_cents: (p.interest_cents || 0) + add, add_cents: add };
}
function accrueShort(p, ts) {
  const { add_cents } = projectedInterest(p, ts);
  if (add_cents > 0) { db.prepare('UPDATE t118_short_pos SET interest_cents=interest_cents+?,interest_last_at=? WHERE id=?')
      .run(add_cents, ts || now(), p.id);
    db.prepare('UPDATE t118_credit SET total_interest_cents=total_interest_cents+? WHERE user_id=?').run(add_cents, p.user_id);
    p = db.prepare('SELECT * FROM t118_short_pos WHERE id=?').get(p.id); }
  return p;
}
function maintenanceRatio(p, price, ts) {
  const liability = Math.max(1, Math.round(p.qty * price * 100));
  const assets = p.margin_cents + p.proceeds_cents - projectedInterest(p, ts).accrued_cents;
  return { ratio: +(assets / liability).toFixed(4), ratio_bp: Math.round(assets / liability * 10000),
    assets_cents: assets, liability_cents: liability,
    warn: assets / liability * 10000 < cfgN('credit_warn_bp', 13000),
    liquidate: assets / liability * 10000 <= cfgN('credit_liq_bp', 11000) };
}
function shortView(p) { const r = inst(p.code); const price = r ? r.price : p.entry;
  const m = maintenanceRatio(p, price);
  return { ...p, name: r ? r.name : p.code, price, kind: 'short_credit',
    interest_accrued_cents: projectedInterest(p).accrued_cents,
    pnl_cents: p.status === 'open' ? Math.round(p.proceeds_cents - p.qty * price * 100) - projectedInterest(p).accrued_cents : p.pnl_cents,
    maintenance: m }; }
function creditShort(uid, body) {
  body = body || {};
  if (!cfgN('credit_on', 1) || cfgN('credit_global_off', 0)) throw err1181('融券业务已暂停（监管关闭）');
  if (cfgN('halt_all', 0)) throw err1181('市场熔断中，暂停融券卖出');
  const r = inst(String(body.code || ''));
  if (!r || !r.enabled) throw err1181('标的不存在或已下架', 404);
  if (r.halted) throw err1181('该标的停牌中');
  const qty = Number(body.qty); if (!validQty(qty)) throw err1181('融券数量 qty 不合法');
  let cr = creditRow(uid);
  if (!cr) { creditOpen(uid); cr = creditRow(uid); } // 达门槛自动开通
  if (cr.status === 'frozen') throw err1181('你的融券账户已被监管冻结');
  if (totalDebtCents(uid) > 0) throw err1181('有未还清欠款 ¥' + (totalDebtCents(uid) / 100).toFixed(2) + '，先抵扣还清再融券');
  const borrow = ensureBorrow(r.code);
  if (borrow.paused) throw err1181('该标的融券已被监管暂停');
  const naked = !!cfgN('credit_naked_on', 0);
  const available = borrow.total_qty - borrow.borrowed_qty;
  if (!naked && qty > available) throw err1181('券源不足：可借 ' + Math.max(0, available) + '，申请 ' + qty + '（裸卖空当前关闭）');
  const proceeds = Math.round(qty * r.price * 100);
  if (!safeCents(proceeds)) throw err1181('金额过大超出可结算范围（防溢出），请拆分下单');
  const day = new Date().toISOString().slice(0, 10);
  const dailyUsed = cr.daily_date === day ? cr.daily_short_cents : 0;
  const dailyLimit = cfgN('credit_daily_limit_cents', 0); // 默认不限，站长显式设 >0 才拦截
  if (dailyLimit > 0 && dailyUsed + proceeds > dailyLimit)
    throw err1181('超过单日融券限额 ' + (dailyLimit / 100).toFixed(2) + ' 元（今日已用 ' + (dailyUsed / 100).toFixed(2) + '）');
  const marginBp = borrow.margin_ratio_bp >= 0 ? borrow.margin_ratio_bp : cfgN('credit_margin_bp', 5000);
  const margin = Math.ceil(proceeds * marginBp / 10000);
  const fee = Math.ceil(proceeds * (r.fee_bp || 5) / 10000);
  const a = acc(uid);
  if (a.cash_cents < margin + fee)
    throw err1181('保证金不足：需冻结保证金 ' + (margin / 100).toFixed(2) + ' + 手续费 ' + (fee / 100).toFixed(2) + ' 元');
  db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-? WHERE user_id=? AND cash_cents>=?').run(margin + fee, uid, margin + fee);
  db.prepare('UPDATE t118_borrow_stock SET borrowed_qty=borrowed_qty+?,updated_at=? WHERE code=?').run(qty, now(), r.code);
  db.prepare('UPDATE t118_credit SET daily_date=?,daily_short_cents=? WHERE user_id=?').run(day, dailyUsed + proceeds, uid);
  const info = db.prepare(`INSERT INTO t118_short_pos(user_id,code,qty,entry,margin_cents,proceeds_cents,interest_cents,
    interest_last_at,status,opened_at,naked) VALUES(?,?,?,?,?,?,0,?,'open',?,?)`)
    .run(uid, r.code, qty, r.price, margin, proceeds, now(), now(), naked && qty > available ? 1 : 0);
  ledger(uid, 'credit_short', -(margin + fee), r.code,
    '融券卖出 ' + qty + ' @' + r.price + ' 保证金' + (margin / 100).toFixed(2) + ' 卖出款冻结' + (proceeds / 100).toFixed(2) + (naked && qty > available ? ' 裸卖空' : ''));
  audit1182('user:' + uid, 'credit_short', { code: r.code, qty, proceeds, margin });
  const pos = db.prepare('SELECT * FROM t118_short_pos WHERE id=?').get(Number(info.lastInsertRowid));
  return { position: shortView(pos), borrow: borrowView(ensureBorrow(r.code)), cfg: creditCfgView(), virtual: true };
}
function creditCoverInternal(uid, body, why) {
  body = body || {};
  let p = body.position_id
    ? db.prepare("SELECT * FROM t118_short_pos WHERE id=? AND status='open'" + (uid != null ? ' AND user_id=?' : ''))
        .get(...(uid != null ? [Number(body.position_id), uid] : [Number(body.position_id)]))
    : db.prepare("SELECT * FROM t118_short_pos WHERE user_id=? AND code=? AND status='open' ORDER BY id")
        .get(uid, String(body.code || ''));
  if (!p) throw err1181('融券空头持仓不存在', 404);
  p = accrueShort(p, now());
  const r = inst(p.code); const price = r ? r.price : p.entry;
  const qty = body.qty != null ? Math.min(p.qty, Number(body.qty)) : p.qty;
  if (!(qty > 0)) throw err1181('回补数量不合法');
  const frac = qty / p.qty;
  const marginShare = Math.round(p.margin_cents * frac);
  const proceedsShare = Math.round(p.proceeds_cents * frac);
  const interestShare = Math.round((p.interest_cents || 0) * frac);
  const cost = Math.round(qty * price * 100);
  const fee = Math.ceil(cost * ((r && r.fee_bp) || 5) / 10000);
  const back = marginShare + proceedsShare - cost - fee - interestShare;
  const pnl = proceedsShare - cost - fee - interestShare;
  acc(p.user_id);
  let debt = 0;
  if (back >= 0) settleCashDelta(p.user_id, back); // 回补流入先抵扣存量欠款
  else { const a = acc(p.user_id); const pay = Math.min(a.cash_cents, -back); debt = -back - pay;
    if (pay > 0) db.prepare('UPDATE t118_acc SET cash_cents=cash_cents-? WHERE user_id=?').run(pay, p.user_id);
    if (debt > 0) db.prepare('UPDATE t118_credit SET debt_cents=debt_cents+? WHERE user_id=?').run(debt, p.user_id); }
  db.prepare('UPDATE t118_borrow_stock SET borrowed_qty=MAX(0,borrowed_qty-?),updated_at=? WHERE code=?').run(qty, now(), p.code);
  if (qty >= p.qty - EPS) db.prepare("UPDATE t118_short_pos SET status='closed',closed_at=?,close_price=?,pnl_cents=? WHERE id=?")
    .run(now(), price, pnl, p.id);
  else db.prepare('UPDATE t118_short_pos SET qty=qty-?,margin_cents=margin_cents-?,proceeds_cents=proceeds_cents-?,interest_cents=interest_cents-? WHERE id=?')
    .run(qty, marginShare, proceedsShare, interestShare, p.id);
  ledger(p.user_id, why || 'credit_cover', back, p.code,
    '融券回补 ' + qty + ' @' + price + ' 利息' + (interestShare / 100).toFixed(2) + ' 手续费' + (fee / 100).toFixed(2) +
    (debt ? ' 欠款' + (debt / 100).toFixed(2) : ''));
  audit1182(why === 'credit_liquidate' ? 'system' : 'user:' + p.user_id, why || 'credit_cover',
    { position_id: p.id, code: p.code, qty, price, pnl_cents: pnl, debt_cents: debt });
  return { position_id: p.id, code: p.code, qty, price, cost_cents: cost, fee_cents: fee,
    interest_cents: interestShare, back_cents: back, pnl_cents: pnl, debt_cents: debt,
    closed: qty >= p.qty - EPS, remaining_qty: Math.max(0, p.qty - qty), virtual: true };
}
function creditCover(uid, body) { return creditCoverInternal(uid, body, 'credit_cover'); }
function shortPressure() {
  const rows = db.prepare(`SELECT s.code,SUM(s.qty) qty,SUM(s.qty*i.price*100) notional_cents,COUNT(DISTINCT s.user_id) users
    FROM t118_short_pos s JOIN t118_inst i ON i.code=s.code WHERE s.status='open' GROUP BY s.code ORDER BY notional_cents DESC`).all();
  const top = db.prepare(`SELECT s.user_id,SUM(s.qty*i.price*100) notional_cents FROM t118_short_pos s
    JOIN t118_inst i ON i.code=s.code WHERE s.status='open' GROUP BY s.user_id ORDER BY notional_cents DESC LIMIT 5`).all();
  const total = rows.reduce((s, x) => s + x.notional_cents, 0);
  const topShare = total > 0 && top.length ? top[0].notional_cents / total : 0;
  const maxBp = Math.max(0, cfgN('credit_mood_max_bp', 30));
  const ref = Math.max(1, cfgN('credit_mood_ref_cents', 10000000)); // 参考空头规模 10 万元对应满格抛压
  const moodDeltaBp = cfgN('credit_mood_on', 0) && total > 0
    ? -Math.max(1, Math.round(Math.min(maxBp, (total / ref) * maxBp * (0.5 + topShare)))) : 0;
  return { total_notional_cents: Math.round(total), by_code: rows.map(x => ({ ...x, notional_cents: Math.round(x.notional_cents) })),
    top_users: top.map(x => ({ user_id: x.user_id, notional_cents: Math.round(x.notional_cents),
      share: total ? +(x.notional_cents / total).toFixed(4) : 0 })),
    top_share: +topShare.toFixed(4), concentrated: topShare >= 0.5 && total > 0,
    mood_delta_bp: moodDeltaBp, mood_on: !!cfgN('credit_mood_on', 0), virtual: true,
    note: '大户集中做空（第一名占比≥50%）抛压权重更高；mood_delta_bp 在秒级循环内叠加到 tick 氛围(cfg credit_mood_on 开启时)' };
}
function creditTotals() {
  const r = db.prepare(`SELECT COUNT(*) c,COALESCE(SUM(s.qty*i.price*100),0) notional
    FROM t118_short_pos s JOIN t118_inst i ON i.code=s.code WHERE s.status='open'`).get();
  return { open_shorts: r.c, short_notional_cents: Math.round(r.notional),
    credit_accounts: db.prepare('SELECT COUNT(*) c FROM t118_credit').get().c,
    frozen_accounts: db.prepare("SELECT COUNT(*) c FROM t118_credit WHERE status='frozen'").get().c,
    borrow_codes: db.prepare('SELECT COUNT(*) c FROM t118_borrow_stock').get().c, virtual: true };
}
function creditAccountView(uid, code) {
  const cr = creditRow(uid); const a = acc(uid);
  const shorts = db.prepare("SELECT * FROM t118_short_pos WHERE user_id=? AND status='open' ORDER BY id DESC").all(uid).map(shortView);
  let sources;
  if (code) sources = [borrowView(ensureBorrow(String(code)))];
  else { // 券源总览：股票前 30 + 已建券源的标的
    const codes = new Set(db.prepare('SELECT code FROM t118_borrow_stock ORDER BY code LIMIT 100').all().map(x => x.code));
    db.prepare("SELECT code FROM t118_inst WHERE market='stock' AND enabled=1 ORDER BY code LIMIT 30").all().forEach(x => codes.add(x.code));
    sources = [...codes].slice(0, 60).map(c => borrowView(ensureBorrow(c))); }
  const equityC = a.cash_cents + (a.frozen_cents || 0) - totalDebtCents(uid);
  const minCash = cfgN('credit_min_cash_cents', 100000);
  let loginDays = 0; try { loginDays = db.prepare("SELECT COUNT(DISTINCT date(created_at/1000,'unixepoch','localtime')) c FROM credit_events WHERE user_id=?").get(uid).c; } catch {}
  return { opened: !!cr, account: cr, cash_cents: a.cash_cents,
    eligible: equityC >= minCash, debt_cents: totalDebtCents(uid),
    progress: [ {label:'资产达标', done: equityC>=minCash, detail:'净资产 ¥'+(equityC/100).toFixed(2)+' / 需 ¥'+(minCash/100).toFixed(2)},
      {label:'实名', done:true, detail:'账号已注册'},
      {label:'连续登录', done: loginDays>=3, detail: Math.min(loginDays,3)+'/3 天'} ],
    progress_note: equityC>=minCash ? '已满足开通条件' : '完成以上条件即可开通信用账户（融券做空），还差资产 ¥'+((minCash-equityC)/100).toFixed(2),
    shorts, borrow_sources: sources, pressure: shortPressure(), cfg: creditCfgView(), virtual: true,
    notice: VIRTUAL_NOTICE };
}
function creditMonitor() {
  const positions = db.prepare("SELECT * FROM t118_short_pos WHERE status='open' ORDER BY id DESC LIMIT 200").all().map(shortView);
  return { totals: creditTotals(), pressure: shortPressure(),
    at_risk: positions.filter(p => p.maintenance.warn),
    positions, borrow_sources: db.prepare('SELECT * FROM t118_borrow_stock ORDER BY code LIMIT 200').all().map(borrowView),
    accounts: db.prepare(`SELECT c.*,u.username,u.account FROM t118_credit c LEFT JOIN users u ON u.id=c.user_id
      ORDER BY c.opened_at DESC LIMIT 200`).all(),
    cfg: creditCfgView(), virtual: true };
}
function creditRegulate(body, actor) {
  body = body || {}; const applied = {};
  T.withTxn(() => {
    if (body.global_off != null) { setCfg('credit_global_off', body.global_off ? 1 : 0); applied.global_off = !!body.global_off; }
    if (body.naked_on != null) { setCfg('credit_naked_on', body.naked_on ? 1 : 0); applied.naked_on = !!body.naked_on; }
    if (body.margin_ratio_bp != null || body.margin_bp != null) {
      const bp = clampN(body.margin_ratio_bp != null ? body.margin_ratio_bp : body.margin_bp, 0, 50000, 5000);
      if (body.code) { ensureBorrow(String(body.code));
        db.prepare('UPDATE t118_borrow_stock SET margin_ratio_bp=?,updated_at=? WHERE code=?').run(bp, now(), String(body.code)); }
      else setCfg('credit_margin_bp', bp);
      applied.margin_ratio_bp = bp; applied.margin_scope = body.code ? String(body.code) : 'global'; }
    if (body.code && (body.code_paused != null || body.paused != null)) {
      ensureBorrow(String(body.code));
      const paused = (body.code_paused != null ? body.code_paused : body.paused) ? 1 : 0;
      db.prepare('UPDATE t118_borrow_stock SET paused=?,updated_at=? WHERE code=?').run(paused, now(), String(body.code));
      applied.code = String(body.code); applied.code_paused = !!paused; }
    if (body.code && body.borrow_total_qty != null) { const b = ensureBorrow(String(body.code));
      const total = Math.max(b.borrowed_qty, Number(body.borrow_total_qty) || 0);
      db.prepare('UPDATE t118_borrow_stock SET total_qty=?,updated_at=? WHERE code=?').run(total, now(), String(body.code));
      applied.borrow_total_qty = total; }
    const freezeUid = body.freeze_user != null ? body.freeze_user : body.user_id;
    if (freezeUid != null && (body.frozen != null || body.freeze_user != null)) {
      const uid = Number(freezeUid); const frozen = body.frozen === false || body.frozen === 0 ? 0 : 1;
      db.prepare(`INSERT INTO t118_credit(user_id,status,opened_at) VALUES(?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET status=excluded.status`)
        .run(uid, frozen ? 'frozen' : 'active', now());
      applied.freeze_user = uid; applied.frozen = !!frozen; }
    if (body.daily_limit_cents != null) { setCfg('credit_daily_limit_cents', Math.max(0, Math.floor(Number(body.daily_limit_cents) || 0)));
      applied.daily_limit_cents = cfgN('credit_daily_limit_cents', 0); }
  });
  audit1182(actor || 'admin', 'credit_regulate', applied);
  if (applied.global_off) ann1182('融券监管公告', '信用融券业务已暂停新增卖空，存量空头可正常回补（虚拟模拟）。');
  return { applied, monitor: creditMonitor(), virtual: true };
}
/* 维持担保比例巡检：预警（1 小时内不重复）+ 强平买入还券，循环内调用 */
function creditPatrol() {
  const out = { scanned: 0, warned: 0, liquidated: [] };
  const rows = db.prepare("SELECT * FROM t118_short_pos WHERE status='open'").all();
  for (const raw of rows) {
    try {
      out.scanned++;
      const p = accrueShort(raw, now());
      const r = inst(p.code); if (!r) continue;
      const m = maintenanceRatio(p, r.price);
      if (m.liquidate) { let res; T.withTxn(() => { res = creditCoverInternal(null, { position_id: p.id }, 'credit_liquidate'); });
        out.liquidated.push(res);
        ann1182('融券强平公告', r.name + ' 空头维持担保比例跌破强平线，已强制买入还券（虚拟模拟）。');
      } else if (m.warn) { const cr = creditRow(p.user_id);
        if (!cr || now() - (cr.warn_at || 0) > 3600000) {
          db.prepare('UPDATE t118_credit SET warn_at=? WHERE user_id=?').run(now(), p.user_id);
          ledger(p.user_id, 'credit_warn', 0, p.code, '维持担保比例 ' + m.ratio + ' 低于预警线，请补保证金或回补');
          audit1182('system', 'credit_warn', { user_id: p.user_id, code: p.code, ratio: m.ratio });
          out.warned++; } }
    } catch (e) { streamState.last_error = 'creditPatrol ' + raw.id + ': ' + e.message; }
  }
  return out;
}

/* ---------- 秒级循环：tick+增量缓存+patrol+稳市+融券强平+预计算 ---------- */
function runStreamCycle(opts) {
  opts = opts || {};
  if (streamState.running) return { skipped: true, reason: '上一轮未跑完，防重入跳过' };
  if (!cfgN('stream_on', 1) && !opts.force) return { skipped: true, reason: 'cfg stream_on=0' };
  streamState.running = true; const t0 = now();
  const result = { ok: true };
  try {
    // 空头抛压 -> tick mood（可选 cfg）：临时叠加 mood_bp，tick 后仅当未被后台改动才还原
    const pressure = shortPressure();
    const baseMood = cfgN('mood_bp', 0);
    const effMood = baseMood + (pressure.mood_delta_bp || 0);
    const tickWillRun = !cfgN('halt_all', 0) && !cfgN('tick_off', 0);
    try { if (effMood !== baseMood) setCfg('mood_bp', effMood);
      tick(); // 内部含 patrol（条件单/强平扫描）；tick_off/熔断时下面补 patrol
    } catch (e) { result.tick_error = e.message; streamState.errors++; }
    finally { if (effMood !== baseMood && cfgN('mood_bp', 0) === effMood) setCfg('mood_bp', baseMood); }
    if (!tickWillRun) { try { patrol(); } catch (e) { result.patrol_error = e.message; streamState.errors++; } }
    try { result.snapshot = snapshotStream(); } catch (e) { result.snapshot_error = e.message; streamState.errors++; }
    try { result.stabilizer = stabAuto({}); } catch (e) { result.stabilizer_error = e.message; streamState.errors++; }
    try { result.credit = creditPatrol(); } catch (e) { result.credit_error = e.message; streamState.errors++; }
    try { const ttl = Math.max(500, Math.floor(cfgN('perf_cache_ms', 5000)));
      if (!perfCache.data || now() - perfCache.at >= ttl) computePerfDashboard();
      result.perf_cache_age_ms = now() - perfCache.at;
    } catch (e) { result.perf_error = e.message; streamState.errors++; }
    if (matchQueue.length) processQueue().catch(() => {});
    result.pressure = { mood_delta_bp: pressure.mood_delta_bp, top_share: pressure.top_share };
  } finally {
    streamState.running = false; streamState.cycles++;
    streamState.last_cycle_at = now(); streamState.last_cycle_ms = now() - t0;
  }
  return result;
}
function startStreamLoop() {
  stopStreamLoop();
  const interval = clampN(cfgN('stream_interval_ms', 1000), 200, 60000, 1000);
  streamState.interval_ms = interval;
  streamState.timer = setInterval(() => {
    try {
      const want = clampN(cfgN('stream_interval_ms', 1000), 200, 60000, 1000);
      if (want !== streamState.interval_ms) { startStreamLoop(); return; } // cfg 改间隔自动重启定时器
      runStreamCycle({});
    } catch (e) { streamState.errors++; streamState.last_error = e.message; }
  }, interval);
  if (streamState.timer.unref) streamState.timer.unref(); // 不阻止进程退出
  return { started: true, interval_ms: interval };
}
function stopStreamLoop() {
  if (streamState.timer) { clearInterval(streamState.timer); streamState.timer = null; }
  return { stopped: true };
}
if (process.env.T118_NO_LOOP !== '1') { try { startStreamLoop(); } catch (e) { console.error('t118 stream loop', e.message); } }

/* ---------- v1.18.2 用户接口 ---------- */
router.post('/stream/subscribe', (req, res) => { try { ok(res, subscribeStream(req.userId, req.body.codes)); } catch (e) { fail(res, e); } });
router.get('/stream/poll', (req, res) => { try { ok(res, pollStream(req.userId, req.query.since, req.query.codes)); } catch (e) { fail(res, e); } });
router.get('/stream/stats', (req, res) => ok(res, streamStats()));
router.post('/queue/order', idemMiddleware('trade118:queue-order'), (req, res) => /* fix1301 补入口前统一 xc 幂等：同键回放、异参 409 */ { try { ok(res, enqueueOrder(req.userId, req.body)); } catch (e) { fail(res, e); } });
router.get('/queue/order/:queue_id', (req, res) => { try { ok(res, queueStatus(req.userId, req.params.queue_id)); } catch (e) { fail(res, e); } });
router.get('/queue/status', (req, res) => ok(res, queueStatus(req.userId)));
router.get('/stabilizer', (req, res) => ok(res, stabilizerOverview(false)));
router.get('/credit', (req, res) => { try { ok(res, creditAccountView(req.userId, req.query.code)); } catch (e) { fail(res, e); } });
router.post('/credit/open', (req, res) => { try { let out; T.withTxn(() => { out = creditOpen(req.userId); }); ok(res, out); } catch (e) { fail(res, e); } });
router.post('/credit/short', (req, res) => { try { let out; T.withTxn(() => { out = creditShort(req.userId, req.body); }); ok(res, out); } catch (e) { fail(res, e); } });
router.post('/credit/cover', (req, res) => { try { let out; T.withTxn(() => { out = creditCover(req.userId, req.body); }); ok(res, out); } catch (e) { fail(res, e); } });

/* ---------- v1.18.2 后台接口 ---------- */
admin.get('/perf/dashboard', (req, res) => { try { ok(res, perfDashboard(req.query.refresh === '1')); } catch (e) { fail(res, e); } });
admin.get('/stabilizer', (req, res) => ok(res, { ...stabilizerOverview(true),
  recent_ledger: db.prepare(`SELECT l.*,s.name FROM t118_stab_ledger l JOIN t118_stabilizer s ON s.id=l.stab_id
    ORDER BY l.id DESC LIMIT 50`).all(),
  audit: db.prepare("SELECT * FROM t118_audit1182 WHERE type LIKE 'stab%' ORDER BY id DESC LIMIT 20").all() }));
admin.post('/stabilizer/action', (req, res) => { try {
  const out = stabAction(req.body, 'admin:' + (req.admin && req.admin.id));
  writeLog(req.admin.id, 'trade118_stabilizer_action', 'trade118', 0, { detail: String(req.body.action || '') }, req.ip);
  ok(res, out); } catch (e) { fail(res, e); } });
admin.get('/credit/monitor', (req, res) => ok(res, creditMonitor()));
admin.post('/credit/regulate', (req, res) => { try {
  const out = creditRegulate(req.body, 'admin:' + (req.admin && req.admin.id));
  writeLog(req.admin.id, 'trade118_credit_regulate', 'trade118', 0, { detail: JSON.stringify(out.applied).slice(0, 200) }, req.ip);
  ok(res, out); } catch (e) { fail(res, e); } });
admin.get('/stream/stats', (req, res) => ok(res, { ...streamStats(), queue: queueStatus(null) }));
admin.post('/stream/cycle', (req, res) => { try { ok(res, runStreamCycle({ force: true })); } catch (e) { fail(res, e); } });


module.exports = { userRouter: router, adminRouter: admin, tick, patrol,
  _test: { inst, acc, openPos, closePos, posPnl, boardOf, limitPrices, clampToLimit, validateLimitPrice,
    tPlusOf, canClose, assertCloseable, createBookOrder, matchBook, cancelBookOrder, runAuction, bookDepth, orderView,
    ilPct, poolRow, poolView, lpView, myLp, ammAdd, ammRemove, ammSwap, ammClaim, poolRealizableCents, bookPriceBand, validateBookPrice,
    ieoCreate, ieoSubscribe, ieoDraw, fundingRateBp, fundingInfo, settleFunding,
    optionPremium, openCombo, closeComboInternal, nextContractMonth, contractExpiry, deliverFutures, rollPosition,
    parsePeriod, genKlines, computeIndicators,
    snapshotStream, subscribeStream, pollStream, streamStats, runStreamCycle, startStreamLoop, stopStreamLoop,
    enqueueOrder, processQueue, queueStatus, computePerfDashboard, perfDashboard,
    indexChange, stabTier, seedStabilizers, stabilizerOverview, stabilizerTotals, stabAuto, stabAction, stabBuy, stabSell,
    creditCfgView, ensureBorrow, borrowView, creditOpen, creditShort, creditCover, creditCoverInternal,
    creditPatrol, creditAccountView, creditMonitor, creditRegulate, creditTotals, shortPressure,
    maintenanceRatio, projectedInterest, accrueShort, shortView, cfgN, setCfg,
    parseTrail, assertTradeOpen, needsBorrow, planBorrow, releaseBorrow, totalDebtCents, offsetDebts, settleCashDelta } };
