/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 本轮 f29：彩票（大乐透式/双色球式/刮刮乐）+ 成长 100 级 + 成长加速包 + 速度包/下载限速 + 存储配额。
   红线：开奖纯随机、全站同一套规则；后台只定全站统一奖池/奖金/票价/上限并公示，
   不做指定用户必中/必赚。会员差异只有明示的奖金加成（VIP +5%、SVIP +10%）与普通用户中奖上限（三等奖）。
   全部金额为站内演示币。
   (1.11·F) 彩票保证金：独立科目账户 lottery_margin_accounts（与股票保证金 stock_accounts 科目隔离、
   互不挪用——同为「保证金」概念但账本/余额完全分开）。钱包→保证金充值验支付密码一次，之后购票
   从保证金秒扣不再输密码；中奖税后净额默认入保证金（可验密提回钱包）；全部服务端事务 +
   lottery_margin_ledger 流水审计 + idempotency_key 幂等 + 条件扣减防并发双花。
   中奖税走全站统一税率 utils/tax（site_settings.tax_rate_bp，默认 20%），不再用彩票独立税率。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { vipLevel } = require('../utils/vip');
const { debit, credit, walletOf, debitFailMsg, verifyPayAuth, payAuthFail } = require('./wallet');
const { pwOrFace } = require('./features46'); // (38·AC1) 钱包直付通道仍强制验密；保证金秒购通道已在充值时验密
const taxMod = require('../utils/tax');
const rtpGuard = require('../utils/rtp-guard'); // 统一返奖率护栏 30%–85% // (1.11·F) 全站统一税率（默认 20%）
const { tierOf, quotaOf } = require('../utils/speed');
const BLESSINGS = require('../data/blessings');
const router = express.Router();
const { wrapResult, unwrapResult } = require('../utils/idempotency1289');
router.use(auth);

const now = () => Date.now();
const DAY = 86400000;
const addCol = (t, c, def) => { try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`).run(); } catch {} };
addCol('users', 'growth_boost_until', 'INTEGER DEFAULT 0');
addCol('users', 'growth_boost_mult', 'INTEGER DEFAULT 1');
addCol('users', 'storage_quota_override', 'INTEGER');


db.exec(`
CREATE TABLE IF NOT EXISTS lottery_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, type TEXT NOT NULL,
  numbers TEXT DEFAULT '{}', period TEXT DEFAULT '', status TEXT DEFAULT 'pending',
  tier INTEGER DEFAULT 0, prize_cents INTEGER DEFAULT 0, tax_cents INTEGER DEFAULT 0,
  capped INTEGER DEFAULT 0, reduced INTEGER DEFAULT 0, bonus_bp INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL, drawn_at INTEGER DEFAULT 0, claimed_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_lottery_tickets_user ON lottery_tickets(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_lottery_tickets_draw ON lottery_tickets(type, period, status);
CREATE TABLE IF NOT EXISTS lottery_draws (
  id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, period TEXT NOT NULL,
  numbers TEXT DEFAULT '{}', drawn_at INTEGER NOT NULL, auto INTEGER DEFAULT 0,
  UNIQUE(type, period)
);
CREATE TABLE IF NOT EXISTS lottery_bigwins (
  id INTEGER PRIMARY KEY AUTOINCREMENT, nickname TEXT DEFAULT '', avatar TEXT DEFAULT '',
  type TEXT DEFAULT '', tier INTEGER DEFAULT 0, prize_cents INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
`);
addCol('lottery_tickets', 'draw_at', 'INTEGER DEFAULT 0');      // 本票开奖时刻（购票 +60s，新制）
addCol('lottery_tickets', 'win_numbers', "TEXT DEFAULT ''");    // 本票开奖号码（逐票开奖落库，重启不丢）
addCol('lottery_tickets', 'seen', 'INTEGER DEFAULT 1');         // 开奖结果用户侧已看标记：存量票默认已看，新购逐票票写 0，开奖弹窗展示后回写 1
db.exec('CREATE INDEX IF NOT EXISTS idx_lottery_tickets_due ON lottery_tickets(status, draw_at)');
/* (1.11·F) 彩票保证金独立科目：账户 + 流水（审计/幂等）。与股票保证金（stock_accounts/
   stock_margin_ledger）完全隔离：本表余额不能买股票，股票保证金也不能买彩票，互不挪用。 */
db.exec(`
CREATE TABLE IF NOT EXISTS lottery_margin_accounts (
  user_id INTEGER PRIMARY KEY,
  balance_cents INTEGER NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS lottery_margin_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  balance_after_cents INTEGER NOT NULL,
  ref TEXT DEFAULT '',
  idem_key TEXT,
  note TEXT DEFAULT '',
  result_json TEXT DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, idem_key)
);
CREATE INDEX IF NOT EXISTS idx_lottery_margin_ledger_user ON lottery_margin_ledger(user_id, id);
CREATE INDEX IF NOT EXISTS idx_lottery_margin_ledger_type ON lottery_margin_ledger(type, id);
`);

/* ---------------- 配置（site_settings.lottery_cfg，全站统一并公示） ---------------- */
/* 开奖制：按 1 分钟期次统一开奖——同一 (玩法,期号) 只摇一组号码，先落 lottery_draws
   再逐票按同一组号码结算，公示与每票 win_numbers 一致（旧逐票独立摇奖已废弃）；
   购票落入当前分钟期，期满（≤60 秒）开奖。最高奖封顶 ¥1,000,000（奖池与单票头奖口径
   都不得超过）；各奖级概率为真实组合概率（全站统一、页面公示），返奖率靠奖表定在
   税前约 60%-66%（普通用户封顶三等后约 55%-62%，SVIP 加成后 ≤72%），扣税后更低。 */
const DRAW_DELAY_MS = 60000;
const MAX_PRIZE_CENTS = 100000000; // ¥1,000,000 硬封顶
const DEFAULT_CFG = {
  enabled: 1, price_cents: 200, daily_limit: 0, // (v1.23.5) 购买彩票无上限：0=不限
  tax_bp: 2000, pool_cents: 100000000, // 奖池种子 ¥1,000,000（旧版此行被注释吞掉导致奖池从 0 起、奖金被封顶）
  margin_max_cents: 10000000,          // 彩票保证金余额上限 ¥100,000（0=不限；奖金入账可超限，只拦充值）
  margin_deposit_single_max_cents: 5000000, // 单次充值保证金上限 ¥50,000（0=不限）
  max_prize_cents: MAX_PRIZE_CENTS, win_boost_bp: 0, // 统一真开奖后概率不可上调，恒 0（兼容旧字段）
  games: { // 票价 ¥2；税前返奖率 daletou 65.4% / shuangseqiu 65.5% / guaguale 61.9%（未计封顶/加成）
    daletou: { on: 1, prizes: { 1: 100000000, 2: 10000000, 3: 500000, 4: 30000, 5: 1400 } },
    shuangseqiu: { on: 1, prizes: { 1: 100000000, 2: 10000000, 3: 500000, 4: 80000, 5: 10000 } },
    guaguale: { on: 1, prizes: { 1: 50000, 2: 10000, 3: 2500, 4: 700, 5: 250 } },
  },
};
/* 真实组合概率（按命中组合数精确计算，全站公示口径）：
   大乐透总组合 C(35,5)×C(12,2)=21,425,712；双色球总组合 C(33,6)×16=17,721,088。 */
const TIER_COMBOS = {
  daletou: { total: 21425712, counts: { 1: 1, 2: 20, 3: 195, 4: 14100, 5: 1414881 } },
  shuangseqiu: { total: 17721088, counts: { 1: 1, 2: 15, 3: 162, 4: 7695, 5: 137475 } },
};
function oddsFor(type, cfg) {
  const t = TIER_COMBOS[type]; if (!t) return [];
  return [1, 2, 3, 4, 5].map(tier => ({ tier, pct: t.counts[tier] / t.total * 100 }));
}
/* 税前返奖率（单票口径）：opts.capped=普通用户一/二等按三等封顶，opts.bonusBp=VIP 加成 */
function rtpFor(cfg, type, opts) {
  opts = opts || {};
  const prizes = (cfg.games[type] && cfg.games[type].prizes) || {};
  const pay = tier => prizes[opts.capped && tier < 3 ? 3 : tier] || 0;
  let ev = 0;
  if (type === 'guaguale') for (const p of SCRATCH_PROBS) ev += p.pct / 100 * pay(p.tier);
  else { const t = TIER_COMBOS[type]; if (!t) return null;
    for (let tier = 1; tier <= 5; tier++) ev += t.counts[tier] / t.total * pay(tier); }
  ev = Math.min(cfg.max_prize_cents || MAX_PRIZE_CENTS, ev * (10000 + (opts.bonusBp || 0)) / 10000);
  return cfg.price_cents > 0 ? ev / cfg.price_cents : null;
}
function winChance(type, cfg) { return oddsFor(type, cfg).reduce((s, o) => s + o.pct, 0); }
/* ---------------- 刮刮乐（即买即开，概率公示；已按站长口径在原概率上整体 +10%） ---------------- */
const SCRATCH_PROBS = [
  { tier: 1, pct: 0.011 }, { tier: 2, pct: 0.11 }, { tier: 3, pct: 1.1 }, { tier: 4, pct: 5.5 }, { tier: 5, pct: 16.5 },
];
function rollScratch() {
  const r = crypto.randomInt(0, 1000000) / 10000; // 百分比，4 位小数精度
  let acc = 0;
  for (const p of SCRATCH_PROBS) { acc += p.pct; if (r < acc) return p.tier; }
  return 0;
}
const GAME_TYPES = ['daletou', 'shuangseqiu', 'guaguale'];
const GAME_NAMES29 = { daletou: '大乐透', shuangseqiu: '双色球', guaguale: '刮刮乐' };
const DAILY_GAMES = ['daletou', 'shuangseqiu'];
function getCfg() {
  let cfg = structuredClone(DEFAULT_CFG);
  try {
    const r = db.prepare("SELECT value FROM site_settings WHERE key='lottery_cfg'").get();
    if (r && r.value) {
      const saved = JSON.parse(r.value);
      cfg = { ...cfg, ...saved, games: { ...cfg.games } };
      for (const g of GAME_TYPES) if (saved.games && saved.games[g]) {
        cfg.games[g] = { on: saved.games[g].on != null ? saved.games[g].on : cfg.games[g].on, prizes: { ...cfg.games[g].prizes, ...(saved.games[g].prizes || {}) } };
      }
    }
  } catch {}
  /* (v1.23.5) 购买无上限迁移：存量每日50张上限一次性清除，后台仍可改回有限 */
  try { if (!db.prepare("SELECT value FROM site_settings WHERE key='lot_unlimited1235'").get()) { cfg.daily_limit = 0; db.prepare("INSERT OR REPLACE INTO site_settings(key,value) VALUES('lot_unlimited1235','1')").run(); saveCfg(cfg); } } catch {}
  cfg.tax_bp = taxMod.taxRateBp(); // (1.11·F) 税率以全站统一配置为准，彩票_cfg 里旧 tax_bp 不再生效（历史流水不追溯）
  cfg.margin_max_cents = Math.max(0, Math.floor(Number(cfg.margin_max_cents)) || 0);
  cfg.margin_deposit_single_max_cents = Math.max(0, Math.floor(Number(cfg.margin_deposit_single_max_cents)) || 0);
  cfg.max_prize_cents = Math.min(MAX_PRIZE_CENTS, Math.max(100, Math.floor(Number(cfg.max_prize_cents)) || MAX_PRIZE_CENTS));
  cfg.pool_cents = Math.min(MAX_PRIZE_CENTS, Math.max(0, Math.floor(Number(cfg.pool_cents)) || 0));
  cfg.win_boost_bp = 0; // 统一真开奖：概率=真实组合概率，不再上调（旧 +10% 已废弃）
  /* P0 返奖率迁移（一次性）：存量奖表返奖率不在 55%-75%（含 SVIP 加成口径）则重置为新奖表，
     区间内后台自定义保留 */
  try {
    if (!db.prepare("SELECT value FROM site_settings WHERE key='lot_rtp_fix_v1'").get()) {
      let changed = false;
      for (const g of GAME_TYPES) {
        const base = rtpFor(cfg, g), svip = rtpFor(cfg, g, { bonusBp: 1000 });
        if (base == null || base < 0.55 || svip > 0.75) {
          cfg.games[g].prizes = { ...DEFAULT_CFG.games[g].prizes }; changed = true;
        }
      }
      cfg.win_boost_bp = 0;
      db.prepare("INSERT OR REPLACE INTO site_settings(key,value) VALUES('lot_rtp_fix_v1','1')").run();
      if (changed) saveCfg(cfg);
    }
  } catch {}
  return cfg;
}
function saveCfg(cfg) {
  db.prepare("INSERT INTO site_settings(key, value) VALUES ('lottery_cfg', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(cfg));
}
const clampInt = (v, min, max, dft) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dft; };
function setCfg(patch) {
  const cfg = getCfg();
  if (patch.enabled != null) cfg.enabled = patch.enabled ? 1 : 0;
  if (patch.price_cents != null) cfg.price_cents = clampInt(patch.price_cents, 1, 100000, cfg.price_cents);
  if (patch.daily_limit != null) cfg.daily_limit = clampInt(patch.daily_limit, 0, 100000, cfg.daily_limit);
  if (patch.tax_bp != null) cfg.tax_bp = taxMod.setTaxRateBp(clampInt(patch.tax_bp, 0, 10000, cfg.tax_bp)); // 改彩票税率=改全站统一税率
  if (patch.margin_max_cents != null) cfg.margin_max_cents = clampInt(patch.margin_max_cents, 0, 1000000000, cfg.margin_max_cents);
  if (patch.margin_deposit_single_max_cents != null) cfg.margin_deposit_single_max_cents = clampInt(patch.margin_deposit_single_max_cents, 0, 1000000000, cfg.margin_deposit_single_max_cents);
  if (patch.max_prize_cents != null) cfg.max_prize_cents = clampInt(patch.max_prize_cents, 100, MAX_PRIZE_CENTS, cfg.max_prize_cents);
  if (patch.win_boost_bp != null) cfg.win_boost_bp = 0; // 统一真开奖后不可上调概率，忽略该项
  if (patch.pool_cents != null) cfg.pool_cents = Math.min(MAX_PRIZE_CENTS, Math.max(0, Math.floor(Number(patch.pool_cents)) || 0));
  if (patch.games) for (const g of GAME_TYPES) {
    const pg = patch.games[g]; if (!pg) continue;
    if (pg.on != null) cfg.games[g].on = pg.on ? 1 : 0;
    if (pg.prizes) for (let t = 1; t <= 5; t++) {
      const v = pg.prizes[t] != null ? pg.prizes[t] : pg.prizes[String(t)];
      if (v != null) cfg.games[g].prizes[t] = Math.max(0, Math.floor(Number(v)) || 0);
    }
  }
  /* 统一返奖率护栏：启用中的玩法保存前回算（票价/奖表/封顶任一改动都算），
   * 普通封顶、基础、SVIP+10%加成三口径均须在 30%–85%，超界拒绝且整批不落库。
   * 全站停用或单玩法关闭时允许保存（止血），再次开启时重新校验。 */
  if (cfg.enabled) for (const g of GAME_TYPES) {
    if (!cfg.games[g] || !cfg.games[g].on) continue;
    rtpGuard.assertReturnRate('彩票「' + GAME_NAMES29[g] + '」普通用户封顶口径', rtpFor(cfg, g, { capped: true }));
    rtpGuard.assertReturnRate('彩票「' + GAME_NAMES29[g] + '」基础口径', rtpFor(cfg, g));
    rtpGuard.assertReturnRate('彩票「' + GAME_NAMES29[g] + '」SVIP加成口径', rtpFor(cfg, g, { bonusBp: 1000 }));
  }
  saveCfg(cfg);
  return cfg;
}
function addPool(amountCents) {
  const cfg = getCfg();
  cfg.pool_cents = Math.min(MAX_PRIZE_CENTS, Math.max(0, cfg.pool_cents + Math.floor(Number(amountCents) || 0)));
  saveCfg(cfg);
  return cfg.pool_cents;
}

/* ---------------- 号码：生成 / 校验 / 中奖判定 ---------------- */
function sampleNums(max, k) {
  const pool = Array.from({ length: max }, (_, i) => i + 1);
  const out = [];
  for (let i = 0; i < k; i++) out.push(pool.splice(crypto.randomInt(pool.length), 1)[0]);
  return out.sort((a, b) => a - b);
}
function genNumbers(type) {
  if (type === 'daletou') return { front: sampleNums(35, 5), back: sampleNums(12, 2) };
  return { red: sampleNums(33, 6), blue: [crypto.randomInt(16) + 1] };
}
function validSet(arr, k, max) {
  if (!Array.isArray(arr) || arr.length !== k) return null;
  const nums = arr.map(Number);
  if (nums.some(n => !Number.isInteger(n) || n < 1 || n > max)) return null;
  if (new Set(nums).size !== k) return null;
  return nums.sort((a, b) => a - b);
}
function validateNumbers(type, numbers) {
  if (!numbers || typeof numbers !== 'object') return null;
  if (type === 'daletou') {
    const front = validSet(numbers.front, 5, 35), back = validSet(numbers.back, 2, 12);
    return front && back ? { front, back } : null;
  }
  if (type === 'shuangseqiu') {
    const red = validSet(numbers.red, 6, 33), blue = validSet(numbers.blue, 1, 16);
    return red && blue ? { red, blue } : null;
  }
  return null;
}
const hits = (a, b) => a.filter(x => b.includes(x)).length;
function matchTier(type, mine, win) {
  if (type === 'daletou') {
    const f = hits(mine.front, win.front), b = hits(mine.back, win.back);
    if (f === 5 && b === 2) return 1;
    if (f === 5 && b === 1) return 2;
    if ((f === 5 && b === 0) || (f === 4 && b === 2)) return 3;
    if ((f === 4 && b === 1) || (f === 4 && b === 0) || (f === 3 && b === 2)) return 4;
    if ((f === 3 && b === 1) || (f === 2 && b === 2) || (f === 3 && b === 0) || (f === 1 && b === 2) || (f === 2 && b === 1) || (f === 0 && b === 2)) return 5;
    return 0;
  }
  const r = hits(mine.red, win.red), bl = mine.blue[0] === win.blue[0] ? 1 : 0;
  if (r === 6 && bl) return 1;
  if (r === 6) return 2;
  if (r === 5 && bl) return 3;
  if ((r === 5 && !bl) || (r === 4 && bl)) return 4;
  if ((r === 4 && !bl) || (r === 3 && bl)) return 5;
  return 0;
}
// 明示优待：VIP 奖金 +5%、SVIP +10%（奖池出）；普通用户最高按三等奖发放（capped 标记）
// 任何口径下单票奖金不得超过最高奖封顶（cfg.max_prize_cents，硬顶 ¥1,000,000）
function prizeFor(cfg, type, tier, uid) {
  const lv = vipLevel(uid);
  let payTier = tier, capped = 0;
  if (lv === 0 && tier > 0 && tier < 3) { payTier = 3; capped = 1; }
  const bonusBp = [0, 500, 1000][lv] || 0;
  const base = (cfg.games[type] && cfg.games[type].prizes[payTier]) || 0;
  const prize = Math.min(cfg.max_prize_cents || MAX_PRIZE_CENTS, Math.floor(base * (10000 + bonusBp) / 10000));
  return { prize, capped, bonus_bp: bonusBp, pay_tier: payTier };
}

/* ---------------- 期次与开奖结算（新制：逐票开奖，购票 +1 分钟） ---------------- */
function periodOf(d) { return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0'); }
/* 期次 = 1 分钟桶 YYYYMMDD-HHmm：同期全部票共用一组开奖号，桶满即开（≤60 秒）。
   该期已开奖（后台提前开奖）则新票自动顺延下一桶，防公示后照号购票。 */
function bucketOf(t) {
  const d = new Date(t);
  return periodOf(d) + '-' + String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
}
function bucketEnd(t) { return Math.floor(t / DRAW_DELAY_MS) * DRAW_DELAY_MS + DRAW_DELAY_MS; }
function salePeriod(type, t) {
  let at = t == null ? now() : t;
  for (let i = 0; i < 3; i++) {
    const period = bucketOf(at);
    const drawn = db.prepare('SELECT id FROM lottery_draws WHERE type=? AND period=?').get(type, period);
    if (!drawn) return { period, draw_at: bucketEnd(at) };
    at = bucketEnd(at);
  }
  return { period: bucketOf(at), draw_at: bucketEnd(at) };
}
function nextPeriod() { return bucketOf(now()); }

/* 全期统一开奖号：同一 (type,period) 只摇一组，先落 lottery_draws 再结算；
   已有记录永不重摇（后台录入号与自动摇号同表），公示与每票 win_numbers 一致。 */
function getOrCreateDrawNumbers(type, period, forcedNumbers, auto) {
  const row = db.prepare('SELECT * FROM lottery_draws WHERE type=? AND period=?').get(type, period);
  if (row) { try { return { numbers: JSON.parse(row.numbers), existed: true }; } catch {} }
  const numbers = forcedNumbers || genNumbers(type);
  try {
    db.prepare('INSERT INTO lottery_draws (type, period, numbers, drawn_at, auto) VALUES (?,?,?,?,?)')
      .run(type, period, JSON.stringify(numbers), now(), auto ? 1 : 0);
  } catch {
    const again = db.prepare('SELECT * FROM lottery_draws WHERE type=? AND period=?').get(type, period);
    if (again) { let nums; try { nums = JSON.parse(again.numbers); } catch { nums = []; } return { numbers: Array.isArray(nums) ? nums : [], existed: true }; }
    throw new Error('开奖号落库失败');
  }
  return { numbers, existed: false };
}
/* (v1.23.5) 中奖自动到账钱包：刮刮乐/双色球/大乐透中奖后税后净额直接入钱包，不用手动领取。
   状态条件更新防重复入账；存量 won 未领票由 settleDueTickets 扫一遍补发。 */
function autoPayPrize29(ticketId) {
  const t = db.prepare('SELECT * FROM lottery_tickets WHERE id=?').get(Number(ticketId));
  if (!t || t.status !== 'won' || !(t.prize_cents > 0)) return null;
  const tx = taxMod.taxOn(t.prize_cents);
  const upd = db.prepare("UPDATE lottery_tickets SET status='claimed', tax_cents=?, claimed_at=? WHERE id=? AND status='won'")
    .run(tx.tax_cents, now(), t.id);
  if (!upd.changes) return null;
  credit(t.user_id, tx.net_cents, 'lottery_prize', 0, 'L' + t.id,
    `彩票中奖自动到账 ${GAME_NAMES29[t.type] || t.type} ${t.tier}等奖 税前${yuan29(tx.gross_cents)} 税${yuan29(tx.tax_cents)} 税后${yuan29(tx.net_cents)}`);
  taxMod.recordTax(t.user_id, 'lottery', 'L' + t.id, tx.gross_cents, tx.tax_cents, tx.rate_bp);
  try { require('../utils/platform').record('lottery', -1, tx.net_cents, t.user_id, 'L' + t.id, '彩票中奖税后自动入钱包'); } catch {}
  return { gross_cents: tx.gross_cents, tax_cents: tx.tax_cents, net_cents: tx.net_cents, credited_to: 'wallet' };
}
/* 结算单张票：winNums 必须是该期统一开奖号（getOrCreateDrawNumbers），按真实命中定奖级 */
function settleTicket(cfg, t, winNums) {
  const type = t.type;
  let mine = {};
  try { mine = JSON.parse(t.numbers || '{}'); } catch {}
  const tier = matchTier(type, mine, winNums);
  if (!tier) {
    db.prepare("UPDATE lottery_tickets SET status='lost', tier=0, prize_cents=0, drawn_at=?, win_numbers=? WHERE id=?")
      .run(now(), JSON.stringify(winNums), t.id);
    return { won: false, prize: 0 };
  }
  const pf = prizeFor(cfg, type, tier, t.user_id);
  let prize = pf.prize, reduced = pf.prize > 0 && cfg.pool_cents < pf.prize ? 1 : 0;
  if (prize > cfg.pool_cents) prize = cfg.pool_cents; // 奖池不足按余额封顶发放，永不透支
  cfg.pool_cents -= prize;
  db.prepare("UPDATE lottery_tickets SET status='won', tier=?, prize_cents=?, capped=?, reduced=?, bonus_bp=?, drawn_at=?, win_numbers=? WHERE id=?")
    .run(tier, prize, pf.capped, reduced, pf.bonus_bp, now(), JSON.stringify(winNums), t.id);
  if (tier <= 2 && prize > 0) {
    const u = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(t.user_id);
    const bw = { nickname: u ? u.username : '神秘彩民', avatar: u ? (u.avatar || '') : '', type, tier, prize_cents: prize, created_at: now() };
    db.prepare('INSERT INTO lottery_bigwins (nickname, avatar, type, tier, prize_cents, created_at) VALUES (?,?,?,?,?,?)')
      .run(bw.nickname, bw.avatar, bw.type, bw.tier, bw.prize_cents, bw.created_at);
    try { const io = require('../utils/io').getIo(); if (io) io.emit('lottery:bigwin', bw); } catch {}
  }
  const paid = autoPayPrize29(t.id); // (v1.23.5) 中奖自动税后入钱包
  return { won: true, prize, tier, net_cents: paid ? paid.net_cents : 0, credited_to: 'wallet' };
}
/* 结算全部到期票：按 (type,period) 分组，每组先取/摇统一开奖号落库，再逐票同号结算。
   历史遗留 draw_at=0 的待开奖票一并结算（其 period 同样只摇一组）。重启不丢：draw_at 落库。 */
function settleDueTickets() {
  const cfg = getCfg();
  const out = { settled: 0, winners: 0, paid_cents: 0 };
  if (!cfg.enabled) return out;
  for (const w of db.prepare("SELECT id FROM lottery_tickets WHERE status='won' AND prize_cents>0 ORDER BY id ASC LIMIT 500").all()) autoPayPrize29(w.id);
  const due = db.prepare("SELECT * FROM lottery_tickets WHERE status='pending' AND type IN ('daletou','shuangseqiu') AND (draw_at=0 OR draw_at<=?) ORDER BY id ASC LIMIT 500").all(now());
  const groups = new Map();
  for (const t of due) {
    if (!cfg.games[t.type] || !cfg.games[t.type].on) continue;
    const key = t.type + '|' + (t.period || '');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  for (const tickets of groups.values()) {
    const { numbers } = getOrCreateDrawNumbers(tickets[0].type, tickets[0].period || bucketOf(now()), null, 1);
    for (const t of tickets) {
      const r = settleTicket(cfg, t, numbers);
      out.settled++;
      if (r.won) { out.winners++; out.paid_cents += r.prize; }
    }
  }
  if (out.settled) saveCfg(cfg);
  return out;
}
/* 兼容旧导出名：server.js 定时器调用 */
function runDueDraws() { return settleDueTickets(); }
/* 后台开奖：该玩法待开奖票按期分组，每期一组统一号码结算；给了号码则该期以录入号为准，
   但该期已开奖（已有统一号）时复用已公示号、不重摇，保证同期同号。 */
function drawGame(type, period, forcedNumbers, auto) {
  const cfg = getCfg();
  if (!DAILY_GAMES.includes(type)) return { error: '玩法不存在' };
  let numbers = null;
  if (forcedNumbers) { numbers = validateNumbers(type, forcedNumbers); if (!numbers) return { error: '开奖号码不合法' }; }
  let tickets = db.prepare("SELECT * FROM lottery_tickets WHERE type=? AND status='pending'").all(type);
  if (period) tickets = tickets.filter(t => t.period === period);
  const groups = new Map();
  for (const t of tickets) {
    const key = t.period || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  if (!groups.size && period) groups.set(period, []); // 无待开奖票也录入/公示该期号码
  let winners = 0, paid = 0, mainNumbers = null, ignoredForced = false;
  for (const [per, list] of groups) {
    const got = getOrCreateDrawNumbers(type, per || bucketOf(now()), numbers, auto);
    if (numbers && got.existed && JSON.stringify(got.numbers) !== JSON.stringify(numbers)) ignoredForced = true;
    if (per === (period || (tickets[0] && tickets[0].period))) mainNumbers = got.numbers;
    if (!mainNumbers) mainNumbers = got.numbers;
    for (const t of list) {
      const r = settleTicket(cfg, t, got.numbers);
      if (r.won) { winners++; paid += r.prize; }
    }
  }
  saveCfg(cfg);
  const p = period || (tickets[0] && tickets[0].period) || bucketOf(now());
  return { type, period: p, numbers: mainNumbers, settled: { tickets: tickets.length, winners, paid_cents: paid },
    pool_cents: cfg.pool_cents, ...(ignoredForced ? { ignored_forced_numbers: true, note: '该期已开奖，复用已公示统一开奖号' } : {}) };
}
function adminDraw(type, numbers, period) {
  if (!DAILY_GAMES.includes(type)) return { error: '玩法不存在' };
  return drawGame(type, period || null, numbers || null, 0);
}

/* ---------------- (1.11·F) 彩票保证金（独立科目，与股票保证金隔离） ----------------
   设计：lottery_margin_accounts 一人一行余额；lottery_margin_ledger 只追加流水
   （deposit 充值 / withdraw 提回 / buy 秒购扣款 / prize 中奖入账），每行落 balance_after 对账；
   (user_id, idem_key) 唯一约束做幂等——同 key 重放直接返回首次结果，不重复动钱；
   扣款一律条件 UPDATE（balance>=amount）+ BEGIN IMMEDIATE 事务，防并发双花、永不扣成负数。 */
function withTxn29(fn) {
  if (db.isTransaction) {
    db.exec('SAVEPOINT xc_lz_sp');
    try { const r = fn(); db.exec('RELEASE xc_lz_sp'); return r; }
    catch (e) { try { db.exec('ROLLBACK TO xc_lz_sp'); db.exec('RELEASE xc_lz_sp'); } catch {} throw e; }
  }
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
function marginAccount(uid) {
  let a = db.prepare('SELECT * FROM lottery_margin_accounts WHERE user_id=?').get(uid);
  if (!a) {
    db.prepare('INSERT OR IGNORE INTO lottery_margin_accounts(user_id, balance_cents, updated_at) VALUES (?,0,?)').run(uid, now());
    a = db.prepare('SELECT * FROM lottery_margin_accounts WHERE user_id=?').get(uid);
  }
  return a;
}
const marginBalance = uid => marginAccount(uid).balance_cents;
function marginLedger(uid, type, amount, ref, idemKey, note, result, fpBody) {
  const bal = marginBalance(uid);
  const info = db.prepare(`INSERT INTO lottery_margin_ledger
    (user_id, type, amount_cents, balance_after_cents, ref, idem_key, note, result_json, created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(uid, type, amount, bal, ref || '', idemKey || null, note || '', result ? JSON.stringify(fpBody ? wrapResult(result, fpBody) : result) : '', now());
  return Number(info.lastInsertRowid);
}
function marginIdemReplay(uid, idemKey, expected) {
  if (!idemKey) return null;
  const row = db.prepare('SELECT * FROM lottery_margin_ledger WHERE user_id=? AND idem_key=?').get(uid, idemKey);
  if (!row) return null;
  if (expected && expected.types && !expected.types.includes(row.type)) {
    const e = new Error('幂等键已用于不同参数，请刷新后重试'); e.status = 409; throw e;
  }
  if (expected && expected.type && (row.type !== expected.type || row.amount_cents !== expected.amount_cents)) {
    const e = new Error('幂等键已用于不同参数，请刷新后重试'); e.status = 409; throw e;
  }
  let result = null;
  try { result = row.result_json ? unwrapResult(JSON.parse(row.result_json), expected && expected.fpBody) : null; } catch (e) { if (e.status === 409) throw e; }
  return result ? { ...result, duplicated: true } : { ok: true, duplicated: true, margin_balance_cents: marginBalance(uid) };
}
const idemKeyOf = req => {
  const k = String(req.headers['idempotency-key'] || (req.body || {}).idem_key || (req.body || {}).idempotency_key || (req.body || {}).idem || '').trim(); /* fix1297 头键优先三字段全认 */
  return k ? k.slice(0, 80) : null;
};
/* 条件扣保证金：不足返回 false（不扣、不写流水），调用方据此报差额 */
function debitMargin(uid, amount) {
  marginAccount(uid);
  const info = db.prepare('UPDATE lottery_margin_accounts SET balance_cents=balance_cents-?, updated_at=? WHERE user_id=? AND balance_cents>=?')
    .run(amount, now(), uid, amount);
  return !!info.changes;
}
function creditMargin(uid, amount) {
  marginAccount(uid);
  db.prepare('UPDATE lottery_margin_accounts SET balance_cents=balance_cents+?, updated_at=? WHERE user_id=?').run(amount, now(), uid);
}
function marginView(uid, cfg) {
  return {
    balance_cents: marginBalance(uid),
    wallet_balance_cents: walletOf(uid).balance_cents,
    margin_max_cents: cfg.margin_max_cents,
    margin_deposit_single_max_cents: cfg.margin_deposit_single_max_cents,
    note: '彩票保证金是独立科目账户，与股票保证金分开、互不挪用；充值时验一次支付密码，之后购票从保证金秒扣不再输密码；中奖税后净额默认入保证金，可提回钱包。',
  };
}
const yuan29 = c => '¥' + (c / 100).toFixed(2);

/* ---------------- 用户接口 ---------------- */
function publicCfg(cfg) {
  return {
    enabled: cfg.enabled, price_cents: cfg.price_cents, daily_limit: cfg.daily_limit, tax_bp: cfg.tax_bp,
    margin_max_cents: cfg.margin_max_cents, margin_deposit_single_max_cents: cfg.margin_deposit_single_max_cents,
    max_prize_cents: cfg.max_prize_cents, win_boost_bp: cfg.win_boost_bp, draw_delay_sec: Math.round(DRAW_DELAY_MS / 1000),
    games: Object.fromEntries(GAME_TYPES.map(g => [g, { on: cfg.games[g].on, prizes: cfg.games[g].prizes }])),
    odds: { daletou: oddsFor('daletou', cfg), shuangseqiu: oddsFor('shuangseqiu', cfg) },
    return_rates: Object.fromEntries(GAME_TYPES.map(g => [g, rtpFor(cfg, g)])),
    win_chance: { daletou: winChance('daletou', cfg), shuangseqiu: winChance('shuangseqiu', cfg) },
  };
}
const parseNums = s => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
const ticketOut = t => ({ ...t, numbers: parseNums(t.numbers), win_numbers: t.win_numbers ? parseNums(t.win_numbers) : null });

router.get('/state', (req, res) => {
  settleDueTickets(); // 查状态时顺带结算已到点的票，进页面即见结果
  const cfg = getCfg();
  const page = Math.max(1, parseInt(req.query.page || '1') || 1);
  const size = Math.min(50, Math.max(1, parseInt(req.query.size || '20') || 20));
  const total = db.prepare('SELECT COUNT(*) c FROM lottery_tickets WHERE user_id=?').get(req.userId).c;
  const mine = db.prepare('SELECT * FROM lottery_tickets WHERE user_id=? ORDER BY id DESC LIMIT ? OFFSET ?').all(req.userId, size, (page - 1) * size).map(ticketOut);
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const todayBought = db.prepare('SELECT COUNT(*) c FROM lottery_tickets WHERE user_id=? AND created_at>=?').get(req.userId, dayStart.getTime()).c;
  const draws = db.prepare("SELECT type, period, numbers, drawn_at FROM lottery_draws WHERE type IN ('daletou','shuangseqiu') AND period NOT LIKE '%#%' ORDER BY drawn_at DESC, id DESC LIMIT 6").all()
    .map(d => ({ ...d, numbers: parseNums(d.numbers) }));
  const bigwins = db.prepare('SELECT nickname, avatar, type, tier, prize_cents, created_at FROM lottery_bigwins ORDER BY id DESC LIMIT 10').all();
  res.json({
    config: publicCfg(cfg), pool_cents: cfg.pool_cents, today_bought: todayBought,
    next_period: nextPeriod(), next_draw_at: bucketEnd(now()), draw_delay_sec: Math.round(DRAW_DELAY_MS / 1000),
    server_now: now(),
    my_tickets: { total, page, size, list: mine }, recent_draws: draws, bigwins, scratch_probs: SCRATCH_PROBS,
    margin: marginView(req.userId, cfg),
  });
});


/* (1.11·F) 保证金余额 / 流水 / 充值（验密一次）/ 提回（验密） */
router.get('/margin', (req, res) => {
  res.json({ ok: true, margin: marginView(req.userId, getCfg()) });
});
router.get('/margin/ledger', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page || '1') || 1);
  const size = Math.min(50, Math.max(1, parseInt(req.query.size || '20') || 20));
  const total = db.prepare('SELECT COUNT(*) c FROM lottery_margin_ledger WHERE user_id=?').get(req.userId).c;
  const list = db.prepare('SELECT id, type, amount_cents, balance_after_cents, ref, note, created_at FROM lottery_margin_ledger WHERE user_id=? ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(req.userId, size, (page - 1) * size);
  res.json({ ok: true, total, page, size, list, margin: marginView(req.userId, getCfg()) });
});
router.post('/margin/deposit', (req, res) => {
  if (require('../utils/teen').teenBlocked(req.userId)) return res.status(403).json({ msg: '青少年模式：22:30–06:00 休息时间，彩票保证金与购票已暂停', code: 'TEEN_QUIET' });
  const cfg = getCfg();
  if (!cfg.enabled) return res.status(400).json({ msg: '彩票功能已关闭' });
  const amount = Math.floor(Number((req.body || {}).amount_cents) || 0);
  if (!Number.isInteger(amount) || amount <= 0) return res.status(400).json({ msg: '充值金额不正确' });
  const idemKey = idemKeyOf(req);
  const replay = marginIdemReplay(req.userId, idemKey, { type: 'deposit', amount_cents: amount });
  if (replay) return res.json(replay);
  if (cfg.margin_deposit_single_max_cents > 0 && amount > cfg.margin_deposit_single_max_cents) {
    return res.status(400).json({ msg: `单次充值保证金上限 ${yuan29(cfg.margin_deposit_single_max_cents)}，本次 ${yuan29(amount)}`, code: 'MARGIN_DEPOSIT_CAP' });
  }
  if (cfg.margin_max_cents > 0 && marginBalance(req.userId) + amount > cfg.margin_max_cents) {
    return res.status(400).json({ msg: `彩票保证金余额上限 ${yuan29(cfg.margin_max_cents)}：当前 ${yuan29(marginBalance(req.userId))}，最多再充 ${yuan29(Math.max(0, cfg.margin_max_cents - marginBalance(req.userId)))}`, code: 'MARGIN_CAP' });
  }
  /* 充值验支付密码一次（永不免密）；之后秒购不再输密码 */
  { const pw = verifyPayAuth(req.userId, amount, req, { allowExempt: false }); if (!pw.ok) return payAuthFail(res, pw); }
  try {
    const out = withTxn29(() => {
      const again = marginIdemReplay(req.userId, idemKey, { type: 'deposit', amount_cents: amount }); // 事务内再查幂等，防并发同 key 双充
      if (again) return again;
      if (cfg.margin_max_cents > 0 && marginBalance(req.userId) + amount > cfg.margin_max_cents) {
        const e = new Error('彩票保证金余额已达上限'); e.code = 'MARGIN_CAP'; throw e;
      }
      if (!debit(req.userId, amount, 'lottery_margin_deposit', 0, '', '充值彩票保证金（钱包→彩票保证金）')) {
        const e = new Error(debitFailMsg(req.userId, amount, 'lottery_margin_deposit')); e.code = 'WALLET_DEBIT'; throw e;
      }
      creditMargin(req.userId, amount);
      const result = { ok: true, amount_cents: amount, margin_balance_cents: marginBalance(req.userId), wallet_balance_cents: walletOf(req.userId).balance_cents, balance_cents: walletOf(req.userId).balance_cents };
      marginLedger(req.userId, 'deposit', amount, '', idemKey, '充值保证金（钱包→彩票保证金，已验支付密码）', result);
      return result;
    });
    res.json(out);
  } catch (e) { res.status(400).json({ msg: e.message, code: e.code || 'MARGIN_DEPOSIT_FAIL' }); }
});
router.post('/margin/withdraw', (req, res) => {
  if (require('../utils/teen').teenBlocked(req.userId)) return res.status(403).json({ msg: '青少年模式：22:30–06:00 休息时间，彩票保证金与购票已暂停', code: 'TEEN_QUIET' });
  const amount = Math.floor(Number((req.body || {}).amount_cents) || 0);
  if (!Number.isInteger(amount) || amount <= 0) return res.status(400).json({ msg: '提回金额不正确' });
  const idemKey = idemKeyOf(req);
  const replay = marginIdemReplay(req.userId, idemKey, { type: 'withdraw', amount_cents: -amount });
  if (replay) return res.json(replay);
  const bal = marginBalance(req.userId);
  if (bal < amount) {
    return res.status(400).json({ msg: `彩票保证金不足：可用 ${yuan29(bal)}，本次提回 ${yuan29(amount)}，差 ${yuan29(amount - bal)}`, code: 'MARGIN_INSUFFICIENT', margin_balance_cents: bal, need_cents: amount, shortfall_cents: amount - bal });
  }
  { const pw = verifyPayAuth(req.userId, amount, req, { allowExempt: false }); if (!pw.ok) return payAuthFail(res, pw); }
  try {
    const out = withTxn29(() => {
      const again = marginIdemReplay(req.userId, idemKey, { type: 'withdraw', amount_cents: -amount });
      if (again) return again;
      if (!debitMargin(req.userId, amount)) {
        const b2 = marginBalance(req.userId);
        const e = new Error(`彩票保证金不足：可用 ${yuan29(b2)}，本次提回 ${yuan29(amount)}，差 ${yuan29(amount - b2)}`);
        e.code = 'MARGIN_INSUFFICIENT'; throw e;
      }
      credit(req.userId, amount, 'lottery_margin_withdraw', 0, '', '彩票保证金提回钱包');
      const result = { ok: true, amount_cents: amount, margin_balance_cents: marginBalance(req.userId), wallet_balance_cents: walletOf(req.userId).balance_cents, balance_cents: walletOf(req.userId).balance_cents };
      marginLedger(req.userId, 'withdraw', -amount, '', idemKey, '提回钱包（彩票保证金→钱包，已验支付密码）', result);
      return result;
    });
    res.json(out);
  } catch (e) { res.status(400).json({ msg: e.message, code: e.code || 'MARGIN_WITHDRAW_FAIL' }); }
});

router.post('/buy', (req, res) => {
  if (require('../utils/teen').teenBlocked(req.userId)) return res.status(403).json({ msg: '青少年模式：22:30–06:00 休息时间，彩票保证金与购票已暂停', code: 'TEEN_QUIET' });
  const cfg = getCfg();
  if (!cfg.enabled) return res.status(400).json({ msg: '彩票功能已关闭' });
  const type = String((req.body || {}).type || '');
  const game = cfg.games[type];
  if (!game || !game.on) return res.status(400).json({ msg: '该玩法未开启' });
  /* (v1.17.4) count 显式校验：负数/0/超大/非整数 400，不钳制误扣（未传默认 1） */
  const rawCount = (req.body || {}).count;
  const count = rawCount === undefined || rawCount === null ? 1 : Number(rawCount);
  if (!Number.isInteger(count) || count < 1) return res.status(400).json({ msg: '购票张数须为正整数（无上限）', code: 'COUNT_INVALID' }); // (v1.23.5) 购买无上限
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const bought = db.prepare('SELECT COUNT(*) c FROM lottery_tickets WHERE user_id=? AND created_at>=?').get(req.userId, dayStart.getTime()).c;
  if (cfg.daily_limit > 0 && bought + count > cfg.daily_limit) {
    return res.status(400).json({ msg: `今日购彩已达上限（${cfg.daily_limit} 张）`, code: 'DAILY_LIMIT' });
  }
  /* fix1288 先按余额校验再分配数组，超大 count 不再内存 DoS；单次上限 10 万张可分多次买 */
  if (count > 100000) return res.status(400).json({ msg: '单次最多买 10 万张，请分多次购买', code: 'COUNT_TOO_LARGE' });
  { const total0 = cfg.price_cents * count;
    const afford = Math.max(marginBalance(req.userId), walletOf(req.userId).balance_cents);
    if (total0 > afford) return res.status(400).json({ msg: '余额不足：本次需 ' + yuan29(total0) + '，可用 ' + yuan29(afford), code: 'INSUFFICIENT', need_cents: total0 }); }
  let numbersList;
  if (type === 'guaguale') numbersList = Array.from({ length: count }, () => ({}));
  else if (req.body.numbers) {
    const v = validateNumbers(type, req.body.numbers);
    if (!v) return res.status(400).json({ msg: '选号不合法（注数/范围/重复请检查）' });
    numbersList = Array.from({ length: count }, () => v);
  } else numbersList = Array.from({ length: count }, () => genNumbers(type));
  const total = cfg.price_cents * count;
  /* (1.11·F) 支付通道：默认保证金秒购（充值时已验密，购票不再输密码）；
     显式 pay_source='wallet' 或旧客户端带支付密码/扫脸凭证时走钱包直付（仍强制验密，兼容旧版）。 */
  const body = req.body || {};
  const hasPwCredential = !!(body.pay_password || body.payPassword || body.face_proof || body.face_ticket);
  const paySource = body.pay_source === 'wallet' || body.pay_source === 'margin'
    ? body.pay_source : (hasPwCredential ? 'wallet' : 'margin');
  const idemKey = idemKeyOf(req);
  const fpBody = { scope: 'f29:buy', type, count, numbers: body.numbers || null };
  let replay; try { replay = marginIdemReplay(req.userId, idemKey, { types: ['buy', 'buy_wallet'], fpBody }); } catch (e) { return res.status(e.status || 400).json({ msg: e.message }); }
  if (replay) return res.json(replay);
  if (paySource === 'margin') {
    const bal = marginBalance(req.userId);
    if (bal < total) {
      return res.status(400).json({
        msg: `彩票保证金不足：可用 ${yuan29(bal)}，本次购票需 ${yuan29(total)}，还差 ${yuan29(total - bal)}。请先充值保证金（充值时验一次支付密码，之后购票秒扣不再输密码）`,
        code: 'MARGIN_INSUFFICIENT', need_cents: total, margin_balance_cents: bal, shortfall_cents: total - bal,
      });
    }
  } else {
    const pw = verifyPayAuth(req.userId, total, req);
    if (!pw.ok) { try { require('../utils/sec24').audit(req.userId, 'pay_pw_blocked', 'lottery_buy 无有效支付凭证拒付'); } catch {} return payAuthFail(res, pw); }
  }
  try {
    const out = withTxn29(() => {
      const again = marginIdemReplay(req.userId, idemKey, { types: ['buy', 'buy_wallet'], fpBody }); // 事务内再查幂等
      if (again) return again;
      /* 日上限事务内复检（防并发超买） */
      const bought2 = db.prepare('SELECT COUNT(*) c FROM lottery_tickets WHERE user_id=? AND created_at>=?').get(req.userId, dayStart.getTime()).c;
      if (cfg.daily_limit > 0 && bought2 + count > cfg.daily_limit) {
        const e = new Error(`今日购彩已达上限（${cfg.daily_limit} 张）`); e.code = 'DAILY_LIMIT'; throw e;
      }
      if (paySource === 'margin') {
        if (!debitMargin(req.userId, total)) {
          const bal = marginBalance(req.userId);
          const e = new Error(`彩票保证金不足：可用 ${yuan29(bal)}，本次购票需 ${yuan29(total)}，还差 ${yuan29(total - bal)}。请先充值保证金`);
          e.code = 'MARGIN_INSUFFICIENT'; e.extra = { need_cents: total, margin_balance_cents: bal, shortfall_cents: total - bal };
          throw e;
        }
      } else if (!debit(req.userId, total, 'lottery_buy', 0, '', '购买彩票')) {
        const e = new Error(debitFailMsg(req.userId, total, 'lottery_buy')); e.code = 'WALLET_DEBIT'; throw e;
      }
      cfg.pool_cents = Math.min(MAX_PRIZE_CENTS, cfg.pool_cents + Math.floor(total * 0.5)); // 票款 50% 入奖池（奖池封顶 ¥1,000,000）
      const sale = type === 'guaguale' ? null : salePeriod(type);
      const period = type === 'guaguale' ? 'S' + periodOf(new Date()) : sale.period;
      const drawAt = sale ? sale.draw_at : now() + DRAW_DELAY_MS; // 本分钟期满统一开奖（≤60 秒）
      const tickets = [];
      for (const numbers of numbersList) {
        if (type === 'guaguale') {
          const tier = rollScratch();
          let status = 'lost', prize = 0, capped = 0, reduced = 0, bonusBp = 0;
          if (tier) {
            const pf = prizeFor(cfg, 'guaguale', tier, req.userId);
            prize = pf.prize; capped = pf.capped; bonusBp = pf.bonus_bp;
            if (prize > cfg.pool_cents) { prize = cfg.pool_cents; reduced = 1; }
            cfg.pool_cents -= prize;
            status = 'won';
          }
          const r = db.prepare(`INSERT INTO lottery_tickets (user_id, type, numbers, period, status, tier, prize_cents, capped, reduced, bonus_bp, created_at, drawn_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(req.userId, type, '{}', period, status, tier, prize, capped, reduced, bonusBp, now(), now());
          const paidG = status === 'won' ? autoPayPrize29(Number(r.lastInsertRowid)) : null; // (v1.23.5) 刮刮乐中奖自动入钱包
          tickets.push({ id: Number(r.lastInsertRowid), type, period, status: paidG ? 'claimed' : status, tier, prize_cents: prize, net_cents: paidG ? paidG.net_cents : 0, credited_to: paidG ? 'wallet' : null, capped, reduced });
        } else {
          const r = db.prepare(`INSERT INTO lottery_tickets (user_id, type, numbers, period, status, created_at, draw_at, seen) VALUES (?,?,?,?,?,?,?,0)`)
            .run(req.userId, type, JSON.stringify(numbers), period, 'pending', now(), drawAt);
          tickets.push({ id: Number(r.lastInsertRowid), type, period, numbers, status: 'pending', draw_at: drawAt });
        }
      }
      saveCfg(cfg);
      const result = {
        ok: true, tickets, period, draw_at: type === 'guaguale' ? null : drawAt,
        pay_source: paySource, total_cents: total,
        margin_balance_cents: marginBalance(req.userId),
        wallet_balance_cents: walletOf(req.userId).balance_cents,
        balance_cents: walletOf(req.userId).balance_cents, pool_cents: cfg.pool_cents,
      };
      if (paySource === 'margin') {
        marginLedger(req.userId, 'buy', -total, tickets.map(t => t.id).join(','), idemKey,
          `保证金秒购彩票 ${count} 张（${GAME_NAMES29[type] || type}，不再输支付密码）`, result, fpBody);
      } else if (idemKey) {
        /* 钱包直付也落一条 0 金额幂等锚点流水（保证金余额不变），同 key 重放不重复购票 */
        marginLedger(req.userId, 'buy_wallet', 0, tickets.map(t => t.id).join(','), idemKey, '钱包直付购票（保证金未动）', result, fpBody);
      }
      return result;
    });
    res.json(out);
  } catch (e) {
    res.status(e.status || 400).json({ msg: e.message, code: e.code || 'LOTTERY_BUY_FAIL', ...(e.extra || {}) });
  }
});

router.post('/claim', (req, res) => {
  const t = db.prepare('SELECT * FROM lottery_tickets WHERE id=? AND user_id=?').get(Number((req.body || {}).ticket_id), req.userId);
  if (!t) return res.status(404).json({ msg: '彩票不存在' });
  if (t.status === 'claimed') return res.json({ ok: true, already: true, prize_cents: t.prize_cents, tax_cents: t.tax_cents, net_cents: t.prize_cents - (t.tax_cents || 0), credited_to: 'wallet', wallet_balance_cents: walletOf(req.userId).balance_cents, note: '奖金已自动到账钱包' });
  if (t.status !== 'won') return res.status(400).json({ msg: '该彩票未中奖，无法领取' });
  const paidNow = autoPayPrize29(t.id);
  if (paidNow) return res.json({ ok: true, ...paidNow, wallet_balance_cents: walletOf(req.userId).balance_cents, note: '奖金已自动到账钱包' });
  /* (1.11·F) 中奖结算：全站统一税率扣税（默认 20%），税后净额默认入彩票保证金（可提回钱包）；
     税前/税额/税后全部明示并落税务档案。事务 + 状态条件更新防并发重复领奖。 */
  const tx = taxMod.taxOn(t.prize_cents);
  try {
    const out = withTxn29(() => {
      const upd = db.prepare("UPDATE lottery_tickets SET status='claimed', tax_cents=?, claimed_at=?, seen=1 WHERE id=? AND user_id=? AND status='won'")
        .run(tx.tax_cents, now(), t.id, req.userId);
      if (!upd.changes) { const e = new Error('奖金已领取，请勿重复领取'); e.code = 'ALREADY_CLAIMED'; throw e; }
      creditMargin(req.userId, tx.net_cents);
      const result = {
        ok: true, prize_cents: tx.gross_cents, gross_cents: tx.gross_cents,
        tax_cents: tx.tax_cents, tax_bp: tx.rate_bp, tax_name: '个人偶然所得税',
        net_cents: tx.net_cents, credited_to: 'lottery_margin',
        margin_balance_cents: marginBalance(req.userId),
        wallet_balance_cents: walletOf(req.userId).balance_cents,
        balance_cents: walletOf(req.userId).balance_cents,
        note: `税前奖金 ${yuan29(tx.gross_cents)}，扣个人偶然所得税 ${(tx.rate_bp / 100).toFixed(0)}% 共 ${yuan29(tx.tax_cents)}，税后 ${yuan29(tx.net_cents)} 已入彩票保证金（可提回钱包）`,
      };
      marginLedger(req.userId, 'prize', tx.net_cents, 'L' + t.id, null,
        `彩票中奖 ${t.tier} 等奖入保证金：税前 ${yuan29(tx.gross_cents)}，扣税 ${(tx.rate_bp / 100).toFixed(0)}% ${yuan29(tx.tax_cents)}，税后 ${yuan29(tx.net_cents)}`, result);
      taxMod.recordTax(req.userId, 'lottery', 'L' + t.id, tx.gross_cents, tx.tax_cents, tx.rate_bp);
      /* 平台彩票账户镜像：派奖净额付出（与旧钱包入账镜像口径一致，税额留平台） */
      try { require('../utils/platform').record('lottery', -1, tx.net_cents, req.userId, 'L' + t.id, '彩票中奖税后入保证金'); } catch {}
      return result;
    });
    res.json(out);
  } catch (e) { res.status(400).json({ msg: e.message, code: e.code || 'CLAIM_FAIL' }); }
});

/* 开奖结果弹窗数据：未看的已开奖逐票票（离线补弹用）。先结算到期票再查，保证到点必有结果 */
router.get('/results/unseen', (req, res) => {
  settleDueTickets();
  const cfg = getCfg();
  const rows = db.prepare("SELECT * FROM lottery_tickets WHERE user_id=? AND seen=0 AND status IN ('won','lost') AND type IN ('daletou','shuangseqiu') ORDER BY drawn_at ASC LIMIT 20").all(req.userId).map(t => {
    const o = ticketOut(t);
    if (o.status === 'won') {
      o.tax_cents_est = taxMod.taxOn(o.prize_cents).tax_cents;
      o.net_cents_est = o.prize_cents - o.tax_cents_est;
    }
    o.tax_bp = cfg.tax_bp;
    return o;
  });
  res.json({ list: rows });
});
/* 开奖弹窗看过后回写已看标记（只许标记自己的票） */
router.post('/results/seen', (req, res) => {
  const ids = (Array.isArray((req.body || {}).ids) ? req.body.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 50);
  if (!ids.length) return res.json({ ok: true, marked: 0 });
  const info = db.prepare(`UPDATE lottery_tickets SET seen=1 WHERE user_id=? AND id IN (${ids.map(() => '?').join(',')})`).run(req.userId, ...ids);
  res.json({ ok: true, marked: info.changes });
});

router.get('/blessing', (req, res) => {
  res.json({ text: BLESSINGS[crypto.randomInt(BLESSINGS.length)], total: BLESSINGS.length });
});
router.get('/bigwins', (req, res) => {
  res.json(db.prepare('SELECT nickname, avatar, type, tier, prize_cents, created_at FROM lottery_bigwins ORDER BY id DESC LIMIT 10').all());
});

/* ---------------- 成长 100 级 ---------------- */
const cum = n => 25 * n * (n + 1);
const MASCOTS = [[10, '⭐', '星星'], [20, '🌙', '月亮'], [30, '☀️', '太阳'], [40, '👑', '皇冠'], [50, '🐧', '企鹅'], [60, '🐱', '猫咪'], [70, '🎀', 'Hello Kitty'], [80, '💎', '钻石'], [90, '🏆', '王者'], [100, '🔥', '传说']];
function mascotFor(level) { for (const [max, emoji, name] of MASCOTS) if (level <= max) return { emoji, name }; return { emoji: '🔥', name: '传说' }; }
function levelInfo(growth) {
  growth = Math.max(0, Math.floor(Number(growth) || 0));
  let level = Math.floor((Math.sqrt(1 + 0.16 * growth) - 1) / 2);
  level = Math.max(0, Math.min(100, level));
  while (level < 100 && cum(level + 1) <= growth) level++;
  while (level > 0 && cum(level) > growth) level--;
  const cur = cum(level), nxt = level >= 100 ? cur : cum(level + 1);
  return {
    growth, level, mascot: mascotFor(level),
    next_need: level >= 100 ? 0 : nxt - growth,
    progress: level >= 100 ? 1 : (growth - cur) / (nxt - cur),
  };
}
function levelOfUser(uid) {
  const u = db.prepare('SELECT growth_value, growth_boost_until, growth_boost_mult FROM users WHERE id=?').get(uid);
  if (!u) return null;
  const info = levelInfo(u.growth_value || 0);
  info.boost = { active: (u.growth_boost_until || 0) > now(), mult: u.growth_boost_mult || 1, until: u.growth_boost_until || 0 };
  return info;
}
router.get('/level/me', (req, res) => {
  const info = levelOfUser(req.userId);
  if (!info) return res.status(404).json({ msg: '用户不存在' });
  res.json(info);
});
router.get('/level/user/:id', (req, res) => {
  const info = levelOfUser(Number(req.params.id));
  if (!info) return res.status(404).json({ msg: '用户不存在' });
  const { boost, ...pub } = info;
  res.json(pub);
});
router.get('/level/friends', (req, res) => {
  const rows = db.prepare(`SELECT u.id, u.username, u.avatar, u.growth_value FROM friends f JOIN users u ON u.id=f.friend_id WHERE f.user_id=?`).all(req.userId);
  const me = db.prepare('SELECT id, username, avatar, growth_value FROM users WHERE id=?').get(req.userId);
  const all = [...rows.map(r => ({ ...r, is_me: 0 })), ...(me ? [{ ...me, is_me: 1 }] : [])];
  const list = all.map(r => ({ user_id: r.id, username: r.username, avatar: r.avatar || '', is_me: !!r.is_me, ...levelInfo(r.growth_value || 0) }))
    .sort((a, b) => b.growth - a.growth);
  res.json({ list });
});
const GROWTH_PACKS = { 7: 1500, 30: 5000, 90: 12800 };
router.post('/growth-pack/buy', (req, res) => {
  const days = Number((req.body || {}).days);
  const price = GROWTH_PACKS[days];
  if (!price) return res.status(400).json({ msg: '加速包规格不存在（7/30/90 天）' });
  { const pw = verifyPayAuth(req.userId, price, req); if (!pw.ok) { try { require('../utils/sec24').audit(req.userId, 'pay_pw_blocked', 'growth_pack 无有效支付凭证拒付'); } catch {} return payAuthFail(res, pw); } }
  if (!debit(req.userId, price, 'growth_pack', 0, '', `成长加速包 ${days} 天（×2）`)) {
    return res.status(400).json({ msg: debitFailMsg(req.userId, price, 'growth_pack') });
  }
  const u = db.prepare('SELECT growth_boost_until FROM users WHERE id=?').get(req.userId);
  const until = Math.max(now(), (u && u.growth_boost_until) || 0) + days * DAY;
  db.prepare('UPDATE users SET growth_boost_until=?, growth_boost_mult=2 WHERE id=?').run(until, req.userId);
  res.json({ ok: true, days, price_cents: price, mult: 2, until, balance_cents: walletOf(req.userId).balance_cents });
});

/* ---------------- 速度包 / 存储 ---------------- */
const SPEED_PACKS = {
  tisu1: { name: '提速包', label: '提速包 · 1 天', days: 1, price_cents: 200, rate_kbps: 2048, perf: 0 },
  tisu3: { name: '提速包', label: '提速包 · 3 天', days: 3, price_cents: 500, rate_kbps: 2048, perf: 0 },
  tisu7: { name: '提速包', label: '提速包 · 7 天', days: 7, price_cents: 990, rate_kbps: 2048, perf: 0 },
  jiasu30: { name: '加速包', label: '加速包 · 30 天', days: 30, price_cents: 2900, rate_kbps: 5120, perf: 0 },
  perf30: { name: '性能包', label: '性能包 · 30 天', days: 30, price_cents: 5900, rate_kbps: 10240, perf: 1 },
};
router.get('/speed/packs', (req, res) => {
  const mine = db.prepare('SELECT * FROM speed_packs WHERE user_id=? AND until>? ORDER BY until DESC').all(req.userId, now());
  res.json({ catalog: Object.entries(SPEED_PACKS).map(([kind, p]) => ({ kind, ...p })), mine });
});
router.get('/speed/me', (req, res) => {
  res.json({ ...tierOf(req.userId), storage: quotaOf(req.userId) });
});
router.post('/speed-pack/buy', (req, res) => {
  const kind = String((req.body || {}).kind || '');
  const p = SPEED_PACKS[kind];
  if (!p) return res.status(400).json({ msg: '速度包规格不存在' });
  { const pw = verifyPayAuth(req.userId, p.price_cents, req); if (!pw.ok) { try { require('../utils/sec24').audit(req.userId, 'pay_pw_blocked', 'speed_pack 无有效支付凭证拒付'); } catch {} return payAuthFail(res, pw); } }
  if (!debit(req.userId, p.price_cents, 'speed_pack', 0, '', p.label)) {
    return res.status(400).json({ msg: debitFailMsg(req.userId, p.price_cents, 'speed_pack') });
  }
  const until = now() + p.days * DAY;
  const r = db.prepare('INSERT INTO speed_packs (user_id, kind, rate_kbps, until, perf_flag, created_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, kind, p.rate_kbps, until, p.perf, now());
  res.json({ ok: true, id: Number(r.lastInsertRowid), kind, label: p.label, rate_kbps: p.rate_kbps, until, tier: tierOf(req.userId), balance_cents: walletOf(req.userId).balance_cents });
});
router.get('/storage/me', (req, res) => res.json(quotaOf(req.userId)));

/* ---------------- 后台辅助（admin.js 调用） ---------------- */
function lotteryStats() {
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const sales = (where, params) => db.prepare(`SELECT COALESCE(SUM(-amount_cents),0) s FROM wallet_txns WHERE type='lottery_buy' ${where}`).get(...params).s
    + db.prepare(`SELECT COALESCE(SUM(-amount_cents),0) s FROM lottery_margin_ledger WHERE type='buy' ${where.replace('created_at', 'created_at')}`).get(...params).s; // 钱包直付 + 保证金秒购
  const tickets = (where, params) => db.prepare(`SELECT COUNT(*) c FROM lottery_tickets ${where}`).get(...params).c;
  return {
    today: { tickets: tickets('WHERE created_at>=?', [dayStart.getTime()]), sales_cents: sales('AND created_at>=?', [dayStart.getTime()]) },
    total: { tickets: tickets('', []), sales_cents: sales('', []) },
    paid_out_cents: db.prepare("SELECT COALESCE(SUM(prize_cents),0) s FROM lottery_tickets WHERE status IN ('won','claimed')").get().s,
    claimed_cents: db.prepare("SELECT COALESCE(SUM(prize_cents - tax_cents),0) s FROM lottery_tickets WHERE status='claimed'").get().s,
    pending_claims: db.prepare("SELECT COUNT(*) c, COALESCE(SUM(prize_cents),0) s FROM lottery_tickets WHERE status='won'").get(),
    pool_cents: getCfg().pool_cents,
    margin: {
      accounts: db.prepare('SELECT COUNT(*) c FROM lottery_margin_accounts WHERE balance_cents>0').get().c,
      total_balance_cents: db.prepare('SELECT COALESCE(SUM(balance_cents),0) s FROM lottery_margin_accounts').get().s,
      ledger_rows: db.prepare('SELECT COUNT(*) c FROM lottery_margin_ledger').get().c,
      deposits_cents: db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM lottery_margin_ledger WHERE type='deposit'").get().s,
      withdrawals_cents: db.prepare("SELECT COALESCE(SUM(-amount_cents),0) s FROM lottery_margin_ledger WHERE type='withdraw'").get().s,
      buys_cents: db.prepare("SELECT COALESCE(SUM(-amount_cents),0) s FROM lottery_margin_ledger WHERE type='buy'").get().s,
      prizes_cents: db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM lottery_margin_ledger WHERE type='prize'").get().s,
    },
    draws: db.prepare("SELECT type, period, numbers, drawn_at FROM lottery_draws WHERE type IN ('daletou','shuangseqiu') AND period NOT LIKE '%#%' ORDER BY drawn_at DESC, id DESC LIMIT 10").all()
      .map(d => ({ ...d, numbers: parseNums(d.numbers) })),
  };
}
function lotteryWins(userId, page, size) {
  const cond = userId ? 't.user_id=? AND ' : '';
  const params = userId ? [userId] : [];
  const total = db.prepare(`SELECT COUNT(*) c FROM lottery_tickets t WHERE ${cond} t.status IN ('won','claimed')`).get(...params).c;
  const rows = db.prepare(`SELECT t.*, u.username FROM lottery_tickets t LEFT JOIN users u ON u.id=t.user_id
    WHERE ${cond} t.status IN ('won','claimed') ORDER BY t.id DESC LIMIT ? OFFSET ?`)
    .all(...params, size, (page - 1) * size).map(ticketOut);
  return { total, rows };
}

/* (1.11·F) 后台查彩票保证金流水：?user_id=&type=&page=&size=（admin.js 调用） */
function lotteryMarginLedger(userId, type, page, size) {
  const cond = [], params = [];
  if (userId) { cond.push('l.user_id=?'); params.push(userId); }
  if (type) { cond.push('l.type=?'); params.push(type); }
  const where = cond.length ? ' WHERE ' + cond.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM lottery_margin_ledger l${where}`).get(...params).c;
  const rows = db.prepare(`SELECT l.id, l.user_id, u.username, u.account, l.type, l.amount_cents, l.balance_after_cents, l.ref, l.note, l.created_at
    FROM lottery_margin_ledger l LEFT JOIN users u ON u.id=l.user_id${where} ORDER BY l.id DESC LIMIT ? OFFSET ?`)
    .all(...params, size, (page - 1) * size);
  return { total, rows };
}

module.exports = router;
module.exports.getCfg = getCfg;
module.exports.setCfg = setCfg;
module.exports.addPool = addPool;
module.exports.adminDraw = adminDraw;
module.exports.runDueDraws = runDueDraws;
module.exports.settleDueTickets = settleDueTickets;
module.exports.oddsFor = oddsFor;
module.exports.rtpFor = rtpFor;
module.exports.salePeriod = salePeriod;
module.exports.bucketOf = bucketOf;
module.exports.DRAW_DELAY_MS = DRAW_DELAY_MS;
module.exports.MAX_PRIZE_CENTS = MAX_PRIZE_CENTS;
module.exports.drawGame = drawGame;
module.exports.lotteryStats = lotteryStats;
module.exports.lotteryWins = lotteryWins;
module.exports.lotteryMarginLedger = lotteryMarginLedger;
module.exports.marginBalance = marginBalance;
module.exports.levelInfo = levelInfo;
