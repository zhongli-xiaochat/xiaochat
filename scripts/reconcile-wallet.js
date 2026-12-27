/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (39) 钱包对账自检：逐用户核对「钱包余额 == 账本流水之和」+ 账本哈希链完整性。
 * 用法：node scripts/reconcile-wallet.js [db路径]（默认 data/chat.db，可用 env XC_DB 指定）
 * 只读打开，不写库。退出码 0=全平，1=发现差异（差异明细打印到 stdout）。
 * 哈希链口径与 src/routes/wallet.js 的 txnHash 完全一致（密钥取 JWT_SECRET env，缺省 'xc'）。 */
const path = require('path');
const crypto = require('crypto');

const dbPath = process.argv[2] || process.env.XC_DB || path.join(__dirname, '..', 'data', 'chat.db');
let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); }
catch { console.error('需要 Node >= 22（node:sqlite）'); process.exit(2); }
const db = new DatabaseSync(dbPath, { readOnly: true });

function txnHash(prev, uid, type, amount, ts) {
  return crypto.createHash('sha256').update(String(process.env.JWT_SECRET || 'xc') + '|' + prev + '|' + uid + '|' + type + '|' + amount + '|' + ts).digest('hex');
}

let bad = 0, users = 0, txns = 0;
const wcols = db.prepare('PRAGMA table_info(wallets)').all().map(r => r.name);
const hasBuckets = wcols.includes('frozen_cents') && wcols.includes('pending_cents');
const wallets = db.prepare('SELECT user_id, balance_cents' + (hasBuckets ? ', frozen_cents, pending_cents' : '') + ' FROM wallets').all();
const hasBucketLedger = !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='vpay_bucket_ledger'").get();
for (const w of wallets) {
  users++;
  const rows = db.prepare('SELECT id, type, amount_cents, created_at, prev_hash, hash FROM wallet_txns WHERE user_id=? ORDER BY id ASC').all(w.user_id);
  let sum = 0, prev = 'GENESIS', chainBad = 0;
  for (const r of rows) {
    txns++;
    sum += r.amount_cents;
    if (r.hash) {
      if (r.prev_hash !== prev) chainBad++;
      else if (txnHash(r.prev_hash, w.user_id, r.type, r.amount_cents, r.created_at) !== r.hash) chainBad++;
      prev = r.hash;
    }
  }
  if (sum !== w.balance_cents) { bad++; console.log(`❌ 用户 ${w.user_id} 账实不符：余额 ${w.balance_cents} 分，账本合计 ${sum} 分，差 ${w.balance_cents - sum} 分`); }
  if (chainBad) { bad++; console.log(`❌ 用户 ${w.user_id} 哈希链断裂 ${chainBad} 处（账本可能被篡改或旧数据无哈希）`); }
  if (hasBuckets && hasBucketLedger) {
    for (const bucket of ['frozen', 'pending']) {
      const bal = bucket === 'frozen' ? w.frozen_cents : w.pending_cents;
      const ledger = db.prepare('SELECT COALESCE(SUM(delta_cents),0) s FROM vpay_bucket_ledger WHERE user_id=? AND bucket=?').get(w.user_id, bucket).s;
      const holds = db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM vpay_holds WHERE user_id=? AND bucket=? AND status='active'").get(w.user_id, bucket).s;
      if (bal !== ledger || bal !== holds) { bad++; console.log(`❌ 用户 ${w.user_id} ${bucket} 账实不符：余额 ${bal} 分，桶账本 ${ledger} 分，active holds ${holds} 分`); }
    }
  }
}
console.log(`对账完成：${users} 个钱包 / ${txns} 笔流水，异常 ${bad} 处`);
process.exit(bad ? 1 : 0);
