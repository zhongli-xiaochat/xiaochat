/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 5.0.175 钱包全表密文结算安全迁移灰度
// 阶段: 密文影子表全量回填 -> 触发器脏队列捕获所有直写 -> 中央 credit/debit 同事务同步密文
//       -> 灰度用户读路径走密文解密(校验哈希) -> 不一致自动回退明文+审计+重同步(可 pct=0 一键回滚)
// 明文主表暂保留作结算真源与回滚, 全量切密文结算待灰度审计零不一致后单独版本下线明文列。
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();

db.exec(`CREATE TABLE IF NOT EXISTS wallet_enc175(
  user_id INTEGER PRIMARY KEY, balance_enc TEXT NOT NULL, frozen_enc TEXT NOT NULL, pending_enc TEXT NOT NULL,
  src_hash TEXT NOT NULL, src_updated_at INTEGER DEFAULT 0, version INTEGER DEFAULT 1, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS wallet_enc_dirty175(user_id INTEGER PRIMARY KEY, queued_at INTEGER);
CREATE TABLE IF NOT EXISTS wallet_txn_enc_dirty175(id INTEGER PRIMARY KEY, queued_at INTEGER);
CREATE TABLE IF NOT EXISTS wallet_enc_audit175(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, kind TEXT, detail TEXT, created_at INTEGER);`);
try { db.exec(`ALTER TABLE wallets ADD COLUMN pending_enc TEXT DEFAULT ''`); } catch {}
// 触发器: 任何路径直写余额都进脏队列, 不靠各调用点自觉双写
db.exec(`DROP TRIGGER IF EXISTS trg_wallet_enc_ins175; DROP TRIGGER IF EXISTS trg_wallet_enc_upd175;
DROP TRIGGER IF EXISTS trg_wallet_txn_enc_ins175;
CREATE TRIGGER trg_wallet_enc_ins175 AFTER INSERT ON wallets BEGIN
  INSERT OR REPLACE INTO wallet_enc_dirty175(user_id,queued_at) VALUES(NEW.user_id, CAST(strftime('%s','now') AS INTEGER)*1000); END;
CREATE TRIGGER trg_wallet_enc_upd175 AFTER UPDATE OF balance_cents,frozen_cents,pending_cents ON wallets BEGIN
  INSERT OR REPLACE INTO wallet_enc_dirty175(user_id,queued_at) VALUES(NEW.user_id, CAST(strftime('%s','now') AS INTEGER)*1000); END;
CREATE TRIGGER trg_wallet_txn_enc_ins175 AFTER INSERT ON wallet_txns BEGIN
  INSERT OR REPLACE INTO wallet_txn_enc_dirty175(id,queued_at) VALUES(NEW.id, CAST(strftime('%s','now') AS INTEGER)*1000); END;`);

const master = () => crypto.createHash('sha256').update('xc166-master:' + String(process.env.JWT_SECRET || 'dev')).digest();
function enc(p) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', master(), iv);
  const e = Buffer.concat([c.update(String(p), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), e].map(b => b.toString('base64url')).join('.'); }
function dec(s) { const [iv, tag, e] = String(s).split('.').map(x => Buffer.from(x, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', master(), iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(e), d.final()]).toString(); }
const srcHash = (b, f, p) => crypto.createHash('sha256').update(b + '|' + f + '|' + p).digest('hex');
function audit(uid, kind, detail) { try { db.prepare('INSERT INTO wallet_enc_audit175(user_id,kind,detail,created_at) VALUES(?,?,?,?)').run(uid || 0, kind, String(detail || '').slice(0, 200), Date.now()); } catch {} }

function syncUser(uid) {
  const w = db.prepare(`SELECT CAST(balance_cents AS TEXT) b, CAST(COALESCE(frozen_cents,0) AS TEXT) f,
    CAST(COALESCE(pending_cents,0) AS TEXT) p, COALESCE(updated_at,0) u FROM wallets WHERE user_id=?`).get(uid);
  if (!w) { db.prepare('DELETE FROM wallet_enc_dirty175 WHERE user_id=?').run(uid); return false; }
  const be = enc(w.b), fe = enc(w.f), pe = enc(w.p);
  db.prepare(`INSERT INTO wallet_enc175(user_id,balance_enc,frozen_enc,pending_enc,src_hash,src_updated_at,version,updated_at)
    VALUES(?,?,?,?,?,?,1,?) ON CONFLICT(user_id) DO UPDATE SET balance_enc=excluded.balance_enc,
    frozen_enc=excluded.frozen_enc, pending_enc=excluded.pending_enc, src_hash=excluded.src_hash,
    src_updated_at=excluded.src_updated_at, version=wallet_enc175.version+1, updated_at=excluded.updated_at`)
    .run(uid, be, fe, pe, srcHash(w.b, w.f, w.p), w.u, Date.now());
  try { db.prepare('UPDATE wallets SET balance_enc=?,frozen_enc=?,pending_enc=? WHERE user_id=?').run(be, fe, pe, uid); } catch {}
  db.prepare('DELETE FROM wallet_enc_dirty175 WHERE user_id=?').run(uid);
  return true;
}
function syncTxn(id) {
  const t = db.prepare('SELECT CAST(amount_cents AS TEXT) a, note FROM wallet_txns WHERE id=?').get(id);
  if (t) { try { db.prepare('UPDATE wallet_txns SET amount_enc=?,note_enc=? WHERE id=?').run(enc(t.a), enc(t.note || ''), id); } catch {} }
  db.prepare('DELETE FROM wallet_txn_enc_dirty175 WHERE id=?').run(id);
}
function syncDirty(limit) {
  let n = 0;
  for (const r of db.prepare('SELECT user_id FROM wallet_enc_dirty175 ORDER BY queued_at LIMIT ?').all(limit || 500)) { try { if (syncUser(r.user_id)) n++; } catch (e) { audit(r.user_id, 'sync_fail', e.message); } }
  for (const r of db.prepare('SELECT id FROM wallet_txn_enc_dirty175 ORDER BY queued_at LIMIT ?').all(limit || 500)) { try { syncTxn(r.id); } catch {} }
  return n;
}
function backfillAll() {
  let n = 0;
  for (;;) { const rows = db.prepare(`SELECT w.user_id FROM wallets w LEFT JOIN wallet_enc175 e ON e.user_id=w.user_id
    WHERE e.user_id IS NULL LIMIT 1000`).all(); if (!rows.length) break;
    for (const r of rows) { syncUser(r.user_id); n++; } }
  // 存量流水密文全量
  for (;;) { const rows = db.prepare("SELECT id FROM wallet_txns WHERE amount_enc IS NULL OR length(amount_enc)=0 LIMIT 1000").all();
    if (!rows.length) break; for (const r of rows) syncTxn(r.id); }
  syncDirty(2000);
  return n;
}
function grayPct() {
  if (process.env.XC_WALLET_ENC_GRAY_PCT != null) return Math.max(0, Math.min(100, Number(process.env.XC_WALLET_ENC_GRAY_PCT) || 0));
  try { const r = db.prepare("SELECT value FROM site_settings WHERE key='wallet_enc_gray_pct'").get();
    if (r) return Math.max(0, Math.min(100, Number(r.value) || 0)); } catch {}
  return 10; // 默认灰度 10%, 后台 site_settings.wallet_enc_gray_pct 可调/置0回滚
}
const inGray = uid => grayPct() > 0 && (Number(uid) % 100) < grayPct();
// 灰度读: 返回解密余额; 不在灰度/不一致返回 null(调用方用明文), 不一致审计+重同步
function readCipher(uid) {
  if (!inGray(uid)) return null;
  try {
    if (db.prepare('SELECT 1 FROM wallet_enc_dirty175 WHERE user_id=?').get(uid)) syncUser(uid);
    let e = db.prepare('SELECT * FROM wallet_enc175 WHERE user_id=?').get(uid);
    if (!e) { syncUser(uid); e = db.prepare('SELECT * FROM wallet_enc175 WHERE user_id=?').get(uid); }
    if (!e) return null;
    const b = dec(e.balance_enc), f = dec(e.frozen_enc), p = dec(e.pending_enc);
    if (srcHash(b, f, p) !== e.src_hash) { audit(uid, 'hash_mismatch', 'fallback-plaintext'); syncUser(uid); return null; }
    /* 与明文真源比对：脏队列丢失/同步失败时密文可能是旧值，只验自洽哈希
       查不出「旧但自洽」，会让灰度用户看到过期余额。不一致回退明文+重同步。 */
    const cur = db.prepare(`SELECT CAST(balance_cents AS TEXT) b, CAST(COALESCE(frozen_cents,0) AS TEXT) f,
      CAST(COALESCE(pending_cents,0) AS TEXT) p FROM wallets WHERE user_id=?`).get(uid);
    if (!cur || cur.b !== b || cur.f !== f || cur.p !== p) { audit(uid, 'stale_cipher', 'fallback-plaintext'); syncUser(uid); return null; }
    return { balance_text: b, frozen_text: f, pending_text: p, source: 'ciphertext175' };
  } catch (err) { audit(uid, 'read_fail', err.message); try { syncUser(uid); } catch {} return null; }
}
function status(uid) {
  const total = db.prepare('SELECT COUNT(*) c FROM wallets').get().c;
  const covered = db.prepare('SELECT COUNT(*) c FROM wallet_enc175').get().c;
  const dirty = db.prepare('SELECT COUNT(*) c FROM wallet_enc_dirty175').get().c;
  const txnTotal = db.prepare('SELECT COUNT(*) c FROM wallet_txns').get().c;
  const txnCovered = db.prepare("SELECT COUNT(*) c FROM wallet_txns WHERE length(amount_enc)>0").get().c;
  const mismatches = db.prepare("SELECT COUNT(*) c FROM wallet_enc_audit175 WHERE kind IN ('hash_mismatch','read_fail','sync_fail') AND created_at>?").get(Date.now() - 864e5).c;
  // 抽样一致性: 解密影子 vs 明文
  let checked = 0, bad = 0;
  for (const r of db.prepare(`SELECT CAST(w.balance_cents AS TEXT) b, e.balance_enc FROM wallets w
    JOIN wallet_enc175 e ON e.user_id=w.user_id ORDER BY w.user_id LIMIT 500`).all()) {
    checked++; try { if (dec(r.balance_enc) !== r.b) bad++; } catch { bad++; } }
  return { grayPct: grayPct(), inGray: uid ? inGray(uid) : undefined,
    wallets: { total, covered, dirty }, txns: { total: txnTotal, covered: txnCovered },
    sample: { checked, bad }, mismatches24h: mismatches,
    stage: 'shadow-ciphertext+gray-read', rollback: 'site_settings wallet_enc_gray_pct=0' };
}
router.get('/wallet175/status', auth, (req, res) => { syncDirty(200); res.json({ ok: true, ...status(req.userId) }); });
router.post('/wallet175/sync', auth, (req, res) => { syncUser(req.userId); res.json({ ok: true, cipher: readCipher(req.userId) || { source: 'plaintext-fallback' } }); });

try { const t = setInterval(() => { try { syncDirty(500); } catch {} }, 5000); t.unref(); } catch {}
try { const t2 = setTimeout(() => { try { backfillAll(); } catch (e) { audit(0, 'backfill_fail', e.message); } }, 4000); t2.unref(); } catch {}
module.exports = { router, syncUser, syncDirty, backfillAll, readCipher, inGray, grayPct, status };
