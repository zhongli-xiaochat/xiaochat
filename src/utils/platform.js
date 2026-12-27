/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 平台实时分账（F）：凡是流经平台的钱，按资金域镜像记入 platform_ledger。
// 口径：以钱包账本 wallet_txns 为唯一源头，在 wallet.txn() 落账时同步镜像——不另起一套账，
// 两套账永远对得上（对账测试按 src_txn_id 逐笔核）。platform_ledger 只追加：
// DB 触发器拦截 UPDATE/DELETE，后台只有查看/导出接口，没有改账入口（站长明确要求「这个钱没法更改」）。
// 余额不落库，永远由流水汇总（SUM(direction*amount))得出，无可篡改的余额字段。
const crypto = require('crypto');
const db = require('../db');

const ACCOUNTS = [
  ['food', '食品收款专项账户'],
  ['lottery', '彩票账户'],
  ['mall', '商城账户'],
  ['membership', '会员账户'],
  ['live', '直播账户'],
  ['loan', '贷款账户'],
  ['stock', '股票金池托管账户'],
  ['traffic', '流量推广账户'],
  ['deposit', '商家保证金托管账户'],
  ['auction', '拍卖行账户'],
  ['vpay_fee', '虚拟支付手续费账户'],
  ['vpay_pool', '虚拟支付资金池（冻结划入）'],
];

// wallet_txns.type → [账户, 方向]。方向口径：平台收为 +1、平台付为 -1。
// 用户间转账/红包等 P2P 流水不在此表（不是平台的钱）；商家店货款进商家钱包，也不记平台账。
function mappingFor(txnRow) {
  const { type, amount_cents: amt, peer_id: peer } = txnRow;
  const out = amt < 0; // 钱包流水：负数=用户支出
  switch (type) {
    case 'food': // 外卖/团购付款：peer_id=0 是平台自营店（钱进平台食品账户）；peer>0 是商家店（进商家钱包，不记）
      return out && peer === 0 ? ['food', 1] : null;
    case 'food_back': // 团购立减返还/拼团差价返还：平台付出
      return !out ? ['food', -1] : null;
    case 'food_refund': // 退款到账（用户侧入账）：平台自营店的退款由平台付出；商家店退款是商家出钱（商家侧有 food_refund_out 流水）
      return !out && peer === 0 ? ['food', -1] : null;
    case 'lottery_buy': return out ? ['lottery', 1] : null;
    case 'lottery_win': return !out ? ['lottery', -1] : null;
    case 'lottery_margin_deposit': return out ? ['lottery', 1] : null; // 钱包→彩票保证金：平台代管（独立科目）
    case 'lottery_margin_withdraw': return !out ? ['lottery', -1] : null; // 保证金提回钱包：平台付出
    case 'shop_buy': return out ? ['mall', 1] : null;
    case 'growth_pack': case 'speed_pack': return out ? ['mall', 1] : null; // 增值服务并入商城账户（报告已注明）
    case 'vip_buy': case 'vip_gift': case 'vip_renew': return out ? ['membership', 1] : null;
    case 'points_buy': return out ? ['live', 1] : null;   // 点券兑换：钱进直播账户
    case 'live_withdraw': return !out ? ['live', -1] : null; // 主播提现：平台付出
    case 'loan_in': return !out ? ['loan', -1] : null;    // 放款：平台付出
    case 'loan_repay': return out ? ['loan', 1] : null;   // 还款：平台收回
    case 'stock_in': return out ? ['stock', 1] : null;    // 入金：平台代管
    case 'stock_out': return !out ? ['stock', -1] : null; // 出金：平台付出
    case 'boost_pay': return out ? ['traffic', 1] : null;  // 视频加热/商家推流：只买分发权重，费用进流量账户
    case 'ad_pay': return out ? ['traffic', 1] : null;     // 商家广告投放费
    case 'boost_refund': return !out ? ['traffic', -1] : null; // 投放单被后台停止时的余款退回
    case 'verify_deposit': return out ? ['deposit', 1] : null; // 商家认证保证金：平台代管
    case 'verify_deposit_back': return !out ? ['deposit', -1] : null; // 保证金退还
    case 'transfer_fee': case 'vpay_fee': return out ? ['vpay_fee', 1] : null; // 虚拟支付手续费入池
    case 'vpay_fee_refund': return !out ? ['vpay_fee', -1] : null; // 退款退手续费出池
    case 'transfer_fee_refund': return !out ? ['vpay_fee', -1] : null; // 转账过期退手续费
    default: return null;
  }
}

function record(account, direction, amountCents, userId, ref, note, srcTxnId) {
  const ts = Date.now();
  const last = db.prepare('SELECT hash FROM platform_ledger ORDER BY id DESC LIMIT 1').get();
  const prev = last ? last.hash : 'GENESIS';
  const hash = crypto.createHash('sha256')
    .update(String(process.env.JWT_SECRET || 'xc') + '|PLAT|' + prev + '|' + account + '|' + direction + '|' + amountCents + '|' + ts).digest('hex');
  db.prepare('INSERT INTO platform_ledger(account, direction, amount_cents, user_id, ref, note, src_txn_id, prev_hash, hash, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(account, direction, Math.abs(amountCents), userId || 0, ref || '', note || '', srcTxnId || 0, prev, hash, ts);
}

// 由钱包流水镜像（wallet.txn 落账后调用；失败绝不影响主账）
function mirrorFromTxn(txnRow) {
  try {
    const m = mappingFor(txnRow);
    if (!m) return;
    record(m[0], m[1], typeof txnRow.amount_cents === 'bigint' ? (txnRow.amount_cents < 0n ? -txnRow.amount_cents : txnRow.amount_cents) : Math.abs(txnRow.amount_cents), txnRow.user_id, txnRow.ref || '', txnRow.note || '', txnRow.id || 0);
  } catch {}
}

function balances() {
  const rows = db.prepare('SELECT account, COALESCE(SUM(direction * amount_cents),0) bal, COUNT(*) cnt FROM platform_ledger GROUP BY account').all();
  const map = {}; rows.forEach(r => { map[r.account] = r; });
  return ACCOUNTS.map(([key, name]) => ({ key, name, balance_cents: map[key] ? map[key].bal : 0, entries: map[key] ? map[key].cnt : 0 }));
}

module.exports = { ACCOUNTS, record, mirrorFromTxn, balances, mappingFor };
