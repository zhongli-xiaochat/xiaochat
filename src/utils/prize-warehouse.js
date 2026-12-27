/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.14.2) 中奖仓库 + 兑换码核心
 * - 转盘中奖先进仓库（未领取），用户点「领取」直接到账，或点「立即使用」
 *   生成个人兑换码，输入兑换码核销到账；两种路径只发一次奖。
 * - 后台可添加/批量生成兑换码（奖励类型/数量/有效期/限领/启停），
 *   核销防重复/过期/伪造，全部写审计表 redeem_audit。
 * - 可延期发放类型：coins(分)/points(点券)/growth/svip_days/vip_days；
 *   lottery/stock/speedpack 等复杂奖品仍即时发放，仓库记为已领取。 */
const crypto = require('crypto');
const db = require('../db');

const REWARD_TYPES = ['coins', 'points', 'growth', 'svip_days', 'vip_days', 'item'];
const DEFERRABLE = new Set(['coins', 'points', 'growth', 'svip_days', 'vip_days']);
const EXPIRE_DAYS = 90;

function init() {
  db.exec(`CREATE TABLE IF NOT EXISTS prize_warehouse (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
    source TEXT DEFAULT '', source_ref TEXT DEFAULT '', prize_key TEXT DEFAULT '',
    label TEXT DEFAULT '', reward_type TEXT DEFAULT 'item', amount INTEGER DEFAULT 0,
    quantity INTEGER DEFAULT 1, status TEXT DEFAULT 'unclaimed',
    redeem_code_id INTEGER DEFAULT 0, detail TEXT DEFAULT '{}',
    created_at INTEGER NOT NULL, claimed_at INTEGER DEFAULT 0, used_at INTEGER DEFAULT 0,
    expires_at INTEGER DEFAULT 0);
  CREATE INDEX IF NOT EXISTS idx_prize_wh_user ON prize_warehouse(user_id, status, id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_prize_wh_ref ON prize_warehouse(source_ref) WHERE source_ref<>'';
  CREATE TABLE IF NOT EXISTS redeem_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE,
    label TEXT DEFAULT '', reward_type TEXT DEFAULT 'coins', amount INTEGER DEFAULT 0,
    total_limit INTEGER DEFAULT 1, used_count INTEGER DEFAULT 0,
    per_user_limit INTEGER DEFAULT 1, enabled INTEGER DEFAULT 1,
    expires_at INTEGER DEFAULT 0, source TEXT DEFAULT 'admin',
    warehouse_id INTEGER DEFAULT 0, owner_user_id INTEGER DEFAULT 0,
    created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_redeem_codes_created ON redeem_codes(created_at);
  CREATE TABLE IF NOT EXISTS redeem_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT, code_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    reward_type TEXT DEFAULT '', amount INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_redeem_records_code ON redeem_records(code_id, user_id);
  CREATE TABLE IF NOT EXISTS redeem_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, actor_type TEXT DEFAULT 'user', actor_id INTEGER DEFAULT 0,
    action TEXT DEFAULT '', code_id INTEGER DEFAULT 0, warehouse_id INTEGER DEFAULT 0,
    detail TEXT DEFAULT '{}', ip TEXT DEFAULT '', created_at INTEGER NOT NULL);`);
}
init();

function audit(actorType, actorId, action, codeId, warehouseId, detail, ip) {
  try {
    db.prepare('INSERT INTO redeem_audit(actor_type, actor_id, action, code_id, warehouse_id, detail, ip, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(actorType, actorId || 0, action, codeId || 0, warehouseId || 0,
        JSON.stringify(detail || {}).slice(0, 1000), ip || '', Date.now());
  } catch {}
}

/* 发放奖励（调用方应在事务内）。item 类型只记账不发货币。 */
function grantReward(uid, type, amount, label) {
  const n = Math.max(0, Math.floor(Number(amount) || 0));
  switch (type) {
    case 'coins':
      if (n > 0) require('../routes/wallet').credit(uid, n, 'prize_warehouse', 0, '', '奖品仓库领取 ' + (label || '金币'));
      return { coins_cents: n, balance_cents: require('../routes/wallet').walletOf(uid).balance_cents };
    case 'points': {
      const bal = require('./wheel-shared').creditPoints(uid, n, '奖品仓库领取 ' + (label || '点券'), 'prize_warehouse');
      return { points: n, points_balance: bal };
    }
    case 'growth':
      if (n > 0) require('./growth').addGrowth(uid, n);
      return { growth: n };
    case 'svip_days': {
      if (n <= 0) return { svip_days: 0 }; const until = require('../routes/membership').grantVip(uid, 2, n);
      return { svip_days: n, vip_until: until };
    }
    case 'vip_days': {
      if (n <= 0) return { vip_days: 0 }; const until = require('../routes/membership').grantVip(uid, 1, n);
      return { vip_days: n, vip_until: until };
    }
    default:
      return { item: label || '' };
  }
}

/* 中奖入仓库。defer=true 未领取待领；defer=false 已即时发放记已领取。 */
function addPrize(uid, p) {
  const now = Date.now();
  const status = p.defer ? 'unclaimed' : 'claimed';
  const info = db.prepare(`INSERT OR IGNORE INTO prize_warehouse
    (user_id, source, source_ref, prize_key, label, reward_type, amount, quantity, status, detail, created_at, claimed_at, expires_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(uid, p.source || '', p.source_ref || '', p.prize_key || '',
    String(p.label || '').slice(0, 80), p.reward_type || 'item', Math.floor(Number(p.amount) || 0),
    Math.max(1, Math.floor(Number(p.quantity) || 1)), status,
    JSON.stringify(p.detail || {}).slice(0, 1500), now, p.defer ? 0 : now,
    p.defer ? now + EXPIRE_DAYS * 86400000 : 0);
  return Number(info.lastInsertRowid) || 0;
}

function refreshExpired(uid) {
  db.prepare("UPDATE prize_warehouse SET status='expired' WHERE user_id=? AND status='unclaimed' AND expires_at>0 AND expires_at<?")
    .run(uid, Date.now());
}
function itemOut(r) {
  let detail = {};
  try { detail = JSON.parse(r.detail || '{}'); } catch {}
  return { id: r.id, source: r.source, prize_key: r.prize_key, label: r.label,
    reward_type: r.reward_type, amount: r.amount, quantity: r.quantity, status: r.status,
    status_text: { unclaimed: '未领取', claimed: '已领取', used: '已使用', expired: '已过期' }[r.status] || r.status,
    detail, created_at: r.created_at, claimed_at: r.claimed_at, used_at: r.used_at, expires_at: r.expires_at };
}

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function genCode() {
  const seg = () => Array.from({ length: 4 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
  return 'XC-' + seg() + '-' + seg() + '-' + seg();
}
function createCode(opts) {
  for (let i = 0; i < 20; i++) {
    const code = opts.code || genCode();
    try {
      const info = db.prepare(`INSERT INTO redeem_codes
        (code, label, reward_type, amount, total_limit, per_user_limit, enabled, expires_at, source, warehouse_id, owner_user_id, created_by, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(code, String(opts.label || '').slice(0, 80),
        opts.reward_type, Math.floor(Number(opts.amount) || 0),
        Math.max(1, Math.floor(Number(opts.total_limit) || 1)),
        Math.max(1, Math.floor(Number(opts.per_user_limit) || 1)),
        opts.enabled === 0 ? 0 : 1, Math.floor(Number(opts.expires_at) || 0),
        opts.source || 'admin', opts.warehouse_id || 0, opts.owner_user_id || 0,
        opts.created_by || 0, Date.now());
      return { id: Number(info.lastInsertRowid), code };
    } catch (e) {
      if (opts.code) throw e; // 指定码重复直接报错
    }
  }
  throw new Error('兑换码生成失败，请重试');
}

module.exports = { init, REWARD_TYPES, DEFERRABLE, EXPIRE_DAYS, audit, grantReward, addPrize, refreshExpired, itemOut, genCode, createCode };
