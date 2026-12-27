/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (1.11·F) 全站统一税制：所有「税」只读一个配置 site_settings.tax_rate_bp（基点，默认 2000 = 20%）。
   覆盖：彩票中奖（个人偶然所得税）、转账/赠与税（只对单笔超过 ¥200 的部分计税，付款方承担）、
   拍卖成交税。站长在后台改 tax_rate_bp 后三处一致生效；历史流水不追溯（tax_records.rate_bp 落当时税率）。
   注意区分：年度汇算返还 30% 是「返还比例」（全年纳税 ≥¥500，次年返还已纳税额的 30%），不是税率，保留不变。
   非税扣点不在此列：直播平台抽成/提现手续费、股票佣金/印花/过户等交易成本，各有独立配置。
   site_settings tax_enabled='0' 可整体关税（默认开）。 */
const db = require('../db');

db.exec(`CREATE TABLE IF NOT EXISTS tax_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  ref TEXT DEFAULT '',
  amount_cents INTEGER NOT NULL,
  tax_cents INTEGER NOT NULL,
  rate_bp INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tax_settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  year INTEGER NOT NULL,
  tax_total_cents INTEGER NOT NULL,
  refund_cents INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, year)
);
CREATE INDEX IF NOT EXISTS idx_tax_user ON tax_records(user_id, created_at);`);

const DEFAULT_TAX_RATE_BP = 2000;          // 20%
const TRANSFER_EXEMPT_CENTS = 20000;       // 转账/赠与：单笔 ¥200 以内免税，只税超出部分
const REFUND_RATE_BP = 3000;               // 年度汇算返还比例 30%（返还比例 ≠ 税率）
const REFUND_MIN_TAX_CENTS = 50000;        // 全年纳税 ≥¥500 才可汇算返还

function taxEnabled() {
  try { const r = db.prepare("SELECT value FROM site_settings WHERE key='tax_enabled'").get(); return !r || r.value !== '0'; } catch { return true; }
}
/* 统一税率（基点）：未配置/不合法 → 默认 2000（20%）；合法区间 0–10000 */
function taxRateBp() {
  try {
    const r = db.prepare("SELECT value FROM site_settings WHERE key='tax_rate_bp'").get();
    if (!r || r.value === '' || r.value == null) return DEFAULT_TAX_RATE_BP;
    const n = Math.floor(Number(r.value));
    return Number.isFinite(n) ? Math.min(10000, Math.max(0, n)) : DEFAULT_TAX_RATE_BP;
  } catch { return DEFAULT_TAX_RATE_BP; }
}
function setTaxRateBp(bp) {
  const n = Math.floor(Number(bp));
  const v = Number.isFinite(n) ? Math.min(10000, Math.max(0, n)) : DEFAULT_TAX_RATE_BP;
  db.prepare("INSERT INTO site_settings(key, value) VALUES ('tax_rate_bp', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(v));
  return v;
}
/* 通用计税（彩票中奖/拍卖成交等全额计税）：返回税前/税额/税后，明示结算用 */
function taxOn(amountCents) {
  const gross = Math.max(0, Math.floor(Number(amountCents) || 0));
  const rateBp = taxRateBp();
  const tax = taxEnabled() ? Math.floor(gross * rateBp / 10000) : 0;
  return { gross_cents: gross, tax_cents: tax, net_cents: gross - tax, rate_bp: rateBp, enabled: taxEnabled() };
}
/* 转账/赠与税：统一税率，只对超过 ¥200 的部分计税（小额免税口径保留），付款方承担、转账时即时扣除。
   返回结构兼容旧调用方（wallet.js 读 tax_cents/rate_bp）。 */
/* v1.23.16 转账手续费累进（与中奖/拍卖20%所得税分离）：0-200免，200-5000收0.1%，5000-50000收0.3%，5万以上0.5%（均只对该档内金额） */
function calcTransferTax(cents) {
  const a = Math.max(0, Math.floor(Number(cents) || 0));
  /* 验收口径：200 元免额，超过部分按所在档费率计（1000→80分，50000→14940分，100000→49900分） */
  const bp = a <= 20000 ? 0 : a <= 500000 ? 10 : a <= 5000000 ? 30 : 50;
  return Math.floor(Math.max(0, a - 20000) * bp / 10000);
}
function transferTax(amountCents) {
  const amount = Math.max(0, Math.floor(Number(amountCents) || 0));
  const tax = taxEnabled() ? calcTransferTax(amount) : 0;
  return { tax_cents: tax, fee_cents: tax, rate_bp: amount ? Math.round(tax / amount * 10000) : 0,
    taxable_cents: Math.max(0, amount - TRANSFER_EXEMPT_CENTS), exempt_cents: TRANSFER_EXEMPT_CENTS,
    brackets: '0-200元免手续费；200-5000元0.1%；5000-50000元0.3%；5万元以上0.5%' };
}
function recordTax(uid, kind, ref, amountCents, taxCents, rateBp) {
  if (taxCents > 0) db.prepare('INSERT INTO tax_records (user_id, kind, ref, amount_cents, tax_cents, rate_bp, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(uid, kind, ref || '', amountCents, taxCents, rateBp, Date.now());
}
module.exports = {
  taxEnabled, taxRateBp, setTaxRateBp, taxOn, transferTax, calcTransferTax, recordTax,
  DEFAULT_TAX_RATE_BP, TRANSFER_EXEMPT_CENTS, REFUND_RATE_BP, REFUND_MIN_TAX_CENTS,
};
