/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.9.0) 存储统计 / 云端清理 / 扫码配对传输 / 云备份（服务端只存密文）/ 二次验证。
   范式对齐 mascot.js：用户侧 auth（aud=xiaochat-user）、后台 adminAuth（aud=xiaochat-admin，
   普通用户令牌一律拒绝）+ system 细粒度权限（站长恒放行，hasPerm 内含 owner 判定）+
   配置走 site_settings + 配置中心版本（utils/config.setSetting，可回滚）+ 审计留痕。
   安全要点：
   - 云端清理只写 per-user chat_clears（与 f28 软清空、messages 历史查询同一口径），
     绝不删消息本体，对方/群成员视图不受影响；未读计算已适配（messages.js 等）。
   - 配对仅同账号：join 校验 token userId 与创建者一致，异账号 403；6 位码只存哈希、
     5 分钟过期、一次性（join 成功即消费）、错 5 次作废。服务端不生成/不接触明文密钥，
     只透传双方 pubkey；中转 chunk 存的是前端密文，完成后清理。
   - 云备份只存密文：data/backups/<userId>/<服务端uuid>.bin，元数据入 cloud_backups；
     后台只有占用统计与配置，绝不提供明文（也没有明文可提供）。
   - 导入落库只进导入者自己参与的会话，且对其他参与者 msg_hidden（恢复/传输不惊动对方、
     不把已删消息在对方那边复活）；client_msg_id 幂等去重。
   审计：用户侧动作记 security_events（f22 同表），后台配置记 admin_logs 哈希链。 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const cfg = require('../utils/config');
const { auth, JWT_SECRET } = require('../middleware/auth');
const { adminAuth, hasPerm, permDeniedMsg, isOwner } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');

const MB = 1024 * 1024;
const BACKUP_ROOT = path.join(__dirname, '../../data/backups');
const TRANSFER_MAX_BYTES = 200 * MB;   // 中转密文总上限（单配对）
const CHUNK_MAX_BYTES = 64 * MB;       // 单 chunk 解码后上限
const EXPORT_MAX = 50000;              // 单次导出/导入条数上限
const PAIR_TTL = 5 * 60 * 1000;        // 配对码有效期
const PAIR_SESSION_TTL = 30 * 60 * 1000; // 确认后传输会话有效期（自确认起）
const VERIFY_TTL = 10 * 60;            // verifyToken 秒

db.exec(`
CREATE TABLE IF NOT EXISTS chat_clears (
  user_id INTEGER NOT NULL, conv_kind TEXT NOT NULL, conv_id INTEGER NOT NULL, cleared_at INTEGER NOT NULL,
  UNIQUE(user_id, conv_kind, conv_id)
);
CREATE TABLE IF NOT EXISTS msg_hidden (
  user_id INTEGER, kind TEXT, msg_id INTEGER,
  PRIMARY KEY (user_id, kind, msg_id)
);
CREATE TABLE IF NOT EXISTS security_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, type TEXT, detail TEXT DEFAULT '', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS upload_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, url TEXT, size INTEGER, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS cloud_backups (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL, msg_count INTEGER NOT NULL DEFAULT 0, sha256 TEXT NOT NULL DEFAULT '',
  kdf_salt TEXT NOT NULL DEFAULT '', iv TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, restored_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cloud_backups_user ON cloud_backups(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_security_events_type_time ON security_events(type, created_at);
CREATE INDEX IF NOT EXISTS idx_security_events_user ON security_events(user_id, id);
CREATE TABLE IF NOT EXISTS transfer_pairs (
  pair_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, code_hash TEXT NOT NULL,
  creator_device TEXT DEFAULT '', joiner_device TEXT DEFAULT '',
  creator_pubkey TEXT DEFAULT '', joiner_pubkey TEXT DEFAULT '',
  creator_token_hash TEXT DEFAULT '', joiner_token_hash TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'waiting', attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  joined_at INTEGER NOT NULL DEFAULT 0, confirmed_at INTEGER NOT NULL DEFAULT 0,
  completed_at INTEGER NOT NULL DEFAULT 0, upload_complete INTEGER NOT NULL DEFAULT 0,
  total_chunks INTEGER NOT NULL DEFAULT 0, msg_count INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT DEFAULT '', bytes INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS transfer_chunks (
  pair_id TEXT NOT NULL, seq INTEGER NOT NULL, total INTEGER NOT NULL DEFAULT 0,
  data BLOB NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (pair_id, seq)
);
CREATE TABLE IF NOT EXISTS transfer_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, pair_id TEXT NOT NULL, from_role TEXT NOT NULL,
  type TEXT NOT NULL, payload TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transfer_signals ON transfer_signals(pair_id, id);
CREATE INDEX IF NOT EXISTS idx_transfer_pairs_user_status ON transfer_pairs(user_id, status, expires_at);
CREATE TABLE IF NOT EXISTS imported_msgs (
  user_id INTEGER NOT NULL, client_msg_id TEXT NOT NULL, kind TEXT NOT NULL,
  msg_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, client_msg_id)
);`);
/* (排查 M2) 自动备份标记：满额时只自动淘汰最旧的自动份，手动/快照永不淘汰 */
try { db.exec('ALTER TABLE cloud_backups ADD COLUMN auto INTEGER NOT NULL DEFAULT 0'); } catch {}

/* ---------------- 通用 ---------------- */
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data, ...(data && typeof data === 'object' && !Array.isArray(data) ? data : {}) });
const fail = (res, status, msg, extra) => res.status(status).json({ code: status, msg, ...(extra || {}) });
const now = () => Date.now();
const sha256hex = buf => crypto.createHash('sha256').update(buf).digest('hex');
const cleanStr = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function audit(uid, type, detail) {
  try {
    db.prepare('INSERT INTO security_events(user_id, type, detail, created_at) VALUES (?,?,?,?)')
      .run(uid || 0, type, JSON.stringify(detail || {}).slice(0, 1000), now());
  } catch {}
}
/* 简易限流（沿用现有内存计数范式）：key=用户+动作 */
const rlHits = new Map();
function rateLimit(action, windowMs, max) {
  return (req, res, next) => {
    const key = (req.userId || req.ip) + ':' + action;
    const arr = (rlHits.get(key) || []).filter(t => now() - t < windowMs);
    if (arr.length >= max) return fail(res, 429, '操作过于频繁，请稍后再试');
    arr.push(now());
    rlHits.set(key, arr);
    next();
  };
}

/* ---------------- 后台可配项（site_settings + 配置中心版本） ---------------- */
const CFG_DEFS = {
  maxBackupsPerUser:            { key: 'backup_max_per_user',       dflt: 5,           min: 1,      max: 100 },
  perUserCapacityBytes:         { key: 'backup_user_capacity',      dflt: 500 * MB,    min: MB,     max: 100 * 1024 * MB },
  maxPackageBytes:              { key: 'backup_max_package',        dflt: 100 * MB,    min: MB,     max: 110 * MB },
  cacheLimitBytes:              { key: 'backup_cache_limit',        dflt: 500 * MB,    min: 10 * MB, max: 100 * 1024 * MB },
  cacheAutoCleanThresholdBytes: { key: 'backup_cache_clean_at',     dflt: 400 * MB,    min: 10 * MB, max: 100 * 1024 * MB },
  maxExportMb:                  { key: 'backup_max_export_mb',      dflt: 100,         min: 1,      max: 1024 },
};
function readConfig() {
  const out = {};
  for (const [field, def] of Object.entries(CFG_DEFS)) {
    const v = Number(cfg.getSetting(def.key));
    out[field] = Number.isFinite(v) && v >= def.min && v <= def.max ? Math.floor(v) : def.dflt;
  }
  out.autoBackupEnabled = cfg.getSetting('backup_auto_enabled') !== '0';
  /* U盘/文件导出策略：默认允许导出且强制加密，单包上限 maxExportMb */
  out.allowExport = cfg.getSetting('backup_allow_export') !== '0';
  out.forceEncryption = cfg.getSetting('backup_force_encryption') !== '0';
  const vs = cfg.getSetting('backup_verify_strength');
  out.verifyStrength = ['off', 'password', 'always'].includes(vs) ? vs : 'password';
  return out;
}

/* ---------------- 二次验证 ----------------
   verifyStrength: off=敏感接口不验；password=带 verifyToken 或 password 均可（默认）；
   always=每次操作必须直接带 password（verifyToken 不够）。
   例外：clear-chats scope=all 无论强度如何都要验（password 或 verifyToken，always 时只要 password）。 */
const VERIFY_PURPOSES = ['storage', 'clear-all', 'clear-chats', 'backup-download', 'backup-delete', 'transfer-create', 'backup-import', 'backup-export', 'backup-upload'];
async function checkPassword(uid, password) {
  const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(uid);
  if (!u || !password) return false;
  try { return await require('../utils/crypto1279').verifyPassword(String(password), u.password_hash); } catch { return false; }
}
function issueVerifyToken(uid, purpose) {
  /* (排查 L2) 绑定 token_version：改密/强退后旧 verifyToken 立即失效 */
  const u = db.prepare('SELECT token_version FROM users WHERE id=?').get(uid);
  return jwt.sign({ uid, purpose, tv: u ? (u.token_version || 0) : 0, iss: 'xiaochat', aud: 'xiaochat-verify', jti: crypto.randomBytes(8).toString('hex') },
    JWT_SECRET, { algorithm: 'HS256', expiresIn: VERIFY_TTL });
}
function teenGuard(req, res) {
  /* (排查 M5) 青少年模式休息时段：敏感写/导出与钱包同口径拦截，只读统计/列表不受影响 */
  if (require('../utils/teen').teenBlocked(req.userId)) {
    fail(res, 403, '青少年模式：22:30–06:00 休息时间，备份/导出/清理/传输已暂停', { code: 'TEEN_QUIET' });
    return false;
  }
  return true;
}
/* 返回 true=通过；false=已写响应 */
async function requireVerify(req, res, purpose, opts = {}) {
  const strength = readConfig().verifyStrength;
  if (strength === 'off' && !opts.force) return true;
  const body = req.body || {};
  const password = body.password || body.verifyPassword || req.headers['x-verify-password'] || '';
  if (password) {
    if (await checkPassword(req.userId, password)) return true;
    audit(req.userId, 'storage_verify_fail', { purpose, ip: req.ip });
    fail(res, 401, '登录密码不正确', { code: 'VERIFY_FAILED' });
    return false;
  }
  if (strength !== 'always') {
    /* (排查 L2) verifyToken 只走 body/header，绝不走 query（防日志/历史泄露） */
    const token = body.verifyToken || req.headers['x-verify-token'] || '';
    if (token) {
      try {
        const p = jwt.verify(String(token), JWT_SECRET, { algorithms: ['HS256'] });
        const u = db.prepare('SELECT token_version FROM users WHERE id=?').get(req.userId);
        if (p.iss === 'xiaochat' && p.aud === 'xiaochat-verify' && p.uid === req.userId &&
            (p.tv || 0) === (u ? (u.token_version || 0) : 0) &&
            (p.purpose === purpose || p.purpose === 'storage')) return true;
      } catch {}
      audit(req.userId, 'storage_verify_fail', { purpose, ip: req.ip, via: 'token' });
      fail(res, 401, '二次验证已过期或不适用于此操作，请重新验证', { code: 'NEED_VERIFY' });
      return false;
    }
  }
  fail(res, 401, '需要先验证身份：请输入登录密码确认后再继续',
    { code: 'NEED_VERIFY', verifyStrength: strength });
  return false;
}

/* ---------------- 会话枚举（私聊伙伴 + 所在群） ---------------- */
function myConversations(uid) {
  const privates = db.prepare(`
    SELECT p.partner_id AS id, u.username AS name, u.avatar AS avatar,
      (SELECT COUNT(*) FROM messages m WHERE ((m.from_id=? AND m.to_id=p.partner_id) OR (m.from_id=p.partner_id AND m.to_id=?))
        AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private' AND conv_id=p.partner_id), 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)) AS message_count,
      (SELECT MAX(m.created_at) FROM messages m WHERE ((m.from_id=? AND m.to_id=p.partner_id) OR (m.from_id=p.partner_id AND m.to_id=?))
        AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private' AND conv_id=p.partner_id), 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)) AS last_time,
      (SELECT COUNT(*) FROM messages m WHERE m.from_id=p.partner_id AND m.to_id=? AND m.is_read=0
        AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private' AND conv_id=p.partner_id), 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)) AS unread
    FROM (SELECT partner_id FROM (SELECT to_id AS partner_id FROM messages WHERE from_id=? UNION SELECT from_id AS partner_id FROM messages WHERE to_id=?)) p
    LEFT JOIN users u ON u.id = p.partner_id
  `).all(uid, uid, uid, uid, uid, uid, uid, uid, uid, uid, uid, uid, uid);
  const groups = db.prepare(`
    SELECT g.id AS id, g.name AS name, g.avatar AS avatar,
      (SELECT COUNT(*) FROM messages_group m WHERE m.group_id=g.id
        AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='group' AND conv_id=g.id), 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=m.id)) AS message_count,
      (SELECT MAX(m.created_at) FROM messages_group m WHERE m.group_id=g.id
        AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='group' AND conv_id=g.id), 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=m.id)) AS last_time,
      (SELECT COUNT(*) FROM messages_group m WHERE m.group_id=g.id AND m.from_id != ?
        AND m.id > COALESCE((SELECT last_read_id FROM group_reads WHERE user_id=? AND group_id=g.id), 0)
        AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='group' AND conv_id=g.id), 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=m.id)) AS unread
    FROM groups g JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=?
  `).all(uid, uid, uid, uid, uid, uid, uid, uid, uid);
  const map = (kind) => r => ({
    id: r.id, conversationId: kind + ':' + r.id, kind, type: kind,
    name: r.name || (kind === 'group' ? '群' + r.id : '用户' + r.id), avatar: r.avatar || '',
    messageCount: r.message_count || 0, count: r.message_count || 0,
    lastTime: r.last_time || 0, lastMessageAt: r.last_time || 0, unread: r.unread || 0,
  });
  return [...privates.map(map('private')), ...groups.map(map('group'))]
    .sort((a, b) => b.lastTime - a.lastTime);
}
/* conversationIds 兼容三种写法：123（默认私聊）/ "private:123"|"group:5" / {kind|type, id} */
function parseConversationIds(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const item of list.slice(0, 1000)) {
    if (typeof item === 'number' && Number.isInteger(item) && item > 0) out.push({ kind: 'private', id: item });
    else if (typeof item === 'string') {
      const m = /^(private|group):(\d+)$/.exec(item.trim());
      if (m) out.push({ kind: m[1], id: Number(m[2]) });
      else if (/^\d+$/.test(item.trim())) out.push({ kind: 'private', id: Number(item) });
      else return null;
    } else if (item && typeof item === 'object') {
      const kind = item.kind || item.type;
      const id = Number(item.id);
      if ((kind === 'private' || kind === 'group') && Number.isInteger(id) && id > 0) out.push({ kind, id });
      else return null;
    } else return null;
  }
  return out;
}
function convVisibleCount(uid, kind, id, afterTs, uptoTs) {
  if (kind === 'private') {
    return db.prepare(`SELECT COUNT(*) c FROM messages m
      WHERE ((m.from_id=? AND m.to_id=?) OR (m.from_id=? AND m.to_id=?))
        AND m.created_at > ? AND m.created_at <= ?
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)`)
      .get(uid, id, id, uid, afterTs, uptoTs, uid).c;
  }
  return db.prepare(`SELECT COUNT(*) c FROM messages_group m
    WHERE m.group_id=? AND m.created_at > ? AND m.created_at <= ?
      AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=m.id)`)
    .get(id, afterTs, uptoTs, uid).c;
}
function convAccessible(uid, kind, id) {
  if (kind === 'private') return id === uid || !!db.prepare('SELECT id FROM users WHERE id=?').get(id);
  return !!db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(id, uid);
}

const router = express.Router();
/* 只对本模块前缀鉴权：挂在 /api 上若全局 auth，会误拦后续公开路由（mascot/扫码登录等）
   与 /api/admin/backup（后台令牌 aud 不同）。非本模块路径直接放行给后续路由。 */
router.use((req, res, next) => {
  if (/^\/(storage|transfer|backup)(\/|$)/.test(req.path)) return auth(req, res, next);
  next();
});

/* ================= 1. 存储统计 ================= */
router.get('/storage/stats', (req, res) => {
  const uid = req.userId;
  /* 消息：当前用户可见口径（未被自己清理/隐藏）；bytes 为估算（正文字符数 + 附件 file_size） */
  const priv = db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(LENGTH(COALESCE(m.content,'')) + COALESCE(m.file_size,0)),0) b
    FROM messages m WHERE (m.from_id=? OR m.to_id=?)
      AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private'
        AND conv_id=CASE WHEN m.from_id=? THEN m.to_id ELSE m.from_id END), 0)
      AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)`)
    .get(uid, uid, uid, uid, uid);
  const grp = db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(LENGTH(COALESCE(m.content,'')) + COALESCE(m.file_size,0)),0) b
    FROM messages_group m JOIN group_members gm ON gm.group_id=m.group_id AND gm.user_id=?
    WHERE m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='group' AND conv_id=m.group_id), 0)
      AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=m.id)`)
    .get(uid, uid, uid);
  const media = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(size),0) b FROM upload_ledger WHERE user_id=?').get(uid);
  const backups = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(size),0) b FROM cloud_backups WHERE user_id=?').get(uid);
  const convs = myConversations(uid);
  const config = readConfig();
  ok(res, {
    messages: { count: priv.c + grp.c, bytes: priv.b + grp.b, privateCount: priv.c, groupCount: grp.c },
    media: { count: media.c, bytes: media.b },
    backups: { count: backups.c, bytes: backups.b },
    conversations: convs.length,
    limits: {
      maxBackupsPerUser: config.maxBackupsPerUser, perUserCapacityBytes: config.perUserCapacityBytes,
      maxPackageBytes: config.maxPackageBytes, cacheLimitBytes: config.cacheLimitBytes,
      cacheAutoCleanThresholdBytes: config.cacheAutoCleanThresholdBytes,
    },
    autoBackupEnabled: config.autoBackupEnabled,
    verifyStrength: config.verifyStrength,
  });
});
router.get('/storage/config', (req, res) => ok(res, { config: readConfig(), ...readConfig() }));
/* 导出策略：前端执行 U盘/文件导出导入前先拉取（是否允许/强制加密/单包上限）。
   默认 allowExport=true、forceEncryption=true（后台可关，关后不加密导出走前端强警告）。 */
function exportPolicy() {
  const c = readConfig();
  return { allowExport: c.allowExport, forceEncryption: c.forceEncryption,
    allowPlainExport: c.allowExport && !c.forceEncryption, defaultEncrypted: true,
    verifyStrength: c.verifyStrength, autoBackupEnabled: c.autoBackupEnabled,
    maxExportMb: c.maxExportMb, maxExportBytes: c.maxExportMb * MB, maxPackageBytes: c.maxPackageBytes };
}
router.get('/storage/export-policy', (req, res) => ok(res, { policy: exportPolicy(), ...exportPolicy() }));
/* 导出/导入审计：只记类型/条数/字节/是否加密，绝不记内容与文件名/路径 */
const EXPORT_EVENT_TYPES = ['usb-export', 'usb-import', 'file-export', 'file-import', 'cloud-export', 'cloud-import'];
router.post('/storage/export-event', rateLimit('export-event', 60000, 60), (req, res) => {
  const body = req.body || {};
  const type = cleanStr(body.type, 32);
  if (!EXPORT_EVENT_TYPES.includes(type)) {
    return fail(res, 400, 'type 需为 ' + EXPORT_EVENT_TYPES.join('/'));
  }
  const detail = {
    type,
    encrypted: body.encrypted === true,
    success: body.success !== false,
    msgCount: Math.max(0, Math.min(10000000, Math.floor(Number(body.msgCount) || 0))),
    mediaCount: Math.max(0, Math.floor(Number(body.mediaCount) || 0)),
    mediaFailed: Math.max(0, Math.floor(Number(body.mediaFailed) || 0)),
    bytes: Math.max(0, Math.min(10 * 1024 * MB, Math.floor(Number(body.bytes) || 0))),
    crossAccount: body.crossAccount === true,
    ip: req.ip,
  };
  const policy = exportPolicy();
  if (type.endsWith('export') && !policy.allowExport) {
    audit(req.userId, 'storage_export_blocked', detail);
    return fail(res, 403, '后台已关闭导出功能', { code: 'EXPORT_DISABLED' });
  }
  if (type.endsWith('export') && policy.forceEncryption && !detail.encrypted) {
    audit(req.userId, 'storage_export_blocked', detail);
    return fail(res, 403, '后台已开启强制加密，禁止不加密导出', { code: 'FORCE_ENCRYPTION' });
  }
  /* (排查 H4) 审计以服务端策略快照为准；条数/字节/加密标记是客户端自报，仅作参考标注 */
  audit(req.userId, detail.success ? 'export_event' : 'storage_export_failed',
    { type: detail.type, success: detail.success, ip: detail.ip,
      clientReported: { encrypted: detail.encrypted, msgCount: detail.msgCount, mediaCount: detail.mediaCount,
        mediaFailed: detail.mediaFailed, bytes: detail.bytes, crossAccount: detail.crossAccount },
      policySnapshot: { allowExport: policy.allowExport, forceEncryption: policy.forceEncryption,
        maxExportMb: policy.maxExportMb, verifyStrength: policy.verifyStrength },
      policyAllowExport: policy.allowExport, policyForceEncryption: policy.forceEncryption,
      serverRecordedAt: now() });
  ok(res, { recorded: true, type, msgCount: detail.msgCount, bytes: detail.bytes, encrypted: detail.encrypted, policy });
});
router.get('/storage/conversations-summary', (req, res) => {
  const conversations = myConversations(req.userId);
  ok(res, { conversations, list: conversations });
});

/* ================= 6. 二次验证 ================= */
router.post('/storage/verify', rateLimit('verify', 10 * 60 * 1000, 10), async (req, res) => {
  const purpose = cleanStr((req.body || {}).purpose, 32) || 'storage';
  if (!VERIFY_PURPOSES.includes(purpose)) return fail(res, 400, 'purpose 不支持：' + VERIFY_PURPOSES.join('/'));
  if (!(await checkPassword(req.userId, (req.body || {}).password))) {
    audit(req.userId, 'storage_verify_fail', { purpose, ip: req.ip, via: 'verify-endpoint' });
    return fail(res, 401, '登录密码不正确', { code: 'VERIFY_FAILED' });
  }
  audit(req.userId, 'storage_verify_ok', { purpose, ip: req.ip });
  ok(res, { verifyToken: issueVerifyToken(req.userId, purpose), purpose, expiresAt: now() + VERIFY_TTL * 1000, expiresIn: VERIFY_TTL });
});

/* ================= 2. 云端清理（只清自己视图） ================= */
router.post('/storage/clear-chats', rateLimit('clear', 60000, 30), async (req, res) => {
  if (!teenGuard(req, res)) return;
  const body = req.body || {};
  if (body.mode !== undefined && body.mode !== 'cloud') {
    return fail(res, 400, 'mode 只支持 cloud（本地清理在前端完成，不调此接口）');
  }
  const scope = body.scope;
  if (!['conversations', 'before', 'all'].includes(scope)) return fail(res, 400, 'scope 需为 conversations/before/all');
  /* (排查 H4) 全部 scope 都要二次验证（按 verifyStrength；all 无论强度如何都要验） */
  if (!(await requireVerify(req, res, scope === 'all' ? 'clear-all' : 'clear-chats', { force: scope === 'all' }))) return;

  let targets;
  let cutoff = now();
  if (scope === 'conversations') {
    targets = parseConversationIds(body.conversationIds || body.conversations);
    if (!targets || !targets.length) return fail(res, 400, 'conversationIds 必填（[123] / ["group:5"] / [{kind,id}]）');
  } else {
    targets = myConversations(req.userId).map(c => ({ kind: c.kind, id: c.id }));
    if (scope === 'before') {
      const before = Number(body.before);
      if (!Number.isFinite(before) || before <= 0) return fail(res, 400, 'before 需为毫秒时间戳');
      cutoff = Math.min(Math.floor(before), now());
    }
  }
  let clearedConversations = 0, clearedMessages = 0;
  const upsert = db.prepare(`INSERT INTO chat_clears(user_id, conv_kind, conv_id, cleared_at) VALUES (?,?,?,?)
    ON CONFLICT(user_id, conv_kind, conv_id) DO UPDATE SET cleared_at=MAX(cleared_at, excluded.cleared_at)`);
  for (const t of targets) {
    if (!convAccessible(req.userId, t.kind, t.id)) continue; // 非本人会话/非群成员：跳过，不越权
    const prev = db.prepare('SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind=? AND conv_id=?')
      .get(req.userId, t.kind, t.id);
    const prevTs = prev ? prev.cleared_at : 0;
    if (cutoff > prevTs) clearedMessages += convVisibleCount(req.userId, t.kind, t.id, prevTs, cutoff);
    upsert.run(req.userId, t.kind, t.id, cutoff);
    clearedConversations++;
  }
  audit(req.userId, 'storage_clear', { scope, clearedConversations, clearedMessages, ip: req.ip });
  try {
    const io = require('../utils/io').getIo();
    if (io) io.to('room:user:' + req.userId).emit('storage:cleared', { scope, clearedConversations, clearedMessages });
  } catch {}
  ok(res, { clearedConversations, clearedMessages, scope });
});

/* ================= 3. 配对传输（同账号多设备） =================
   设备角色：create 返回 creatorToken、join 返回 joinerToken（只回给本设备，服务端只存哈希）。
   后续 status/chunk/signal/confirm 建议带 deviceToken（header X-Transfer-Device-Token 或
   body/query.deviceToken）绑定角色；不带时按 body/query.role 判定（默认 creator）——
   同账号校验始终生效，带 token 时角色不可伪造。 */
function pairRow(pairId) {
  return typeof pairId === 'string' && pairId.length <= 64
    ? db.prepare('SELECT * FROM transfer_pairs WHERE pair_id=?').get(pairId) : null;
}
function expirePairIfNeeded(p) {
  if (p && ['waiting', 'joined', 'confirmed'].includes(p.status) && p.expires_at <= now()) {
    db.prepare("UPDATE transfer_pairs SET status='expired' WHERE pair_id=?").run(p.pair_id);
    db.prepare('DELETE FROM transfer_chunks WHERE pair_id=?').run(p.pair_id);
    db.prepare('DELETE FROM transfer_signals WHERE pair_id=?').run(p.pair_id);
    p.status = 'expired';
  }
  return p;
}
/* 校验配对归属并判定角色；失败写响应返回 null */
function pairAccess(req, res, pairId) {
  const p = expirePairIfNeeded(pairRow(pairId));
  if (!p) { fail(res, 404, '配对不存在'); return null; }
  if (p.user_id !== req.userId) { fail(res, 403, '配对不属于当前账号'); return null; }
  /* (排查 H7) deviceToken 必填：无令牌/不匹配一律拒绝角色操作，不再按 role 自报判定 */
  const token = req.headers['x-transfer-device-token'] || (req.body && req.body.deviceToken) || '';
  if (!token) { fail(res, 403, '缺少设备令牌，请在发起/加入配对的设备上操作', { code: 'DEVICE_TOKEN_REQUIRED' }); return null; }
  const h = sha256hex(String(token));
  let role = null;
  if (p.creator_token_hash && h === p.creator_token_hash) role = 'creator';
  else if (p.joiner_token_hash && h === p.joiner_token_hash) role = 'joiner';
  else { fail(res, 403, '设备令牌与配对不匹配'); return null; }
  const claimed = (req.body && req.body.role) || (req.query && req.query.role);
  if (claimed && claimed !== role) { fail(res, 403, '设备角色与令牌不匹配'); return null; }
  return { pair: p, role };
}
function pairStatusView(p, role) {
  return {
    pairId: p.pair_id, status: p.status, role,
    peerDeviceName: role === 'creator' ? (p.joiner_device || '') : (p.creator_device || ''),
    peerPubkey: role === 'creator' ? (p.joiner_pubkey || '') : (p.creator_pubkey || ''),
    creatorDeviceName: p.creator_device || '', joinerDeviceName: p.joiner_device || '',
    expiresAt: p.expires_at, createdAt: p.created_at,
    uploadComplete: !!p.upload_complete, totalChunks: p.total_chunks, msgCount: p.msg_count,
    msgCountSource: 'client-reported', serverBytes: p.bytes || 0,
    receivedChunks: db.prepare('SELECT COUNT(*) c FROM transfer_chunks WHERE pair_id=?').get(p.pair_id).c,
  };
}

router.post('/transfer/pair/create', rateLimit('pair-create', 60000, 20), async (req, res) => {
  if (!teenGuard(req, res)) return;
  if (!(await requireVerify(req, res, 'transfer-create'))) return;
  const deviceName = cleanStr((req.body || {}).deviceName, 64) || '未知设备';
  const pubkey = cleanStr((req.body || {}).pubkey, 4096);
  const pairId = crypto.randomUUID();
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const creatorToken = crypto.randomBytes(24).toString('base64url');
  const expiresAt = now() + PAIR_TTL;
  db.prepare(`INSERT INTO transfer_pairs(pair_id, user_id, code_hash, creator_device, creator_pubkey,
      creator_token_hash, status, created_at, expires_at) VALUES (?,?,?,?,?,?, 'waiting', ?, ?)`)
    .run(pairId, req.userId, sha256hex(pairId + ':' + code), deviceName, pubkey, sha256hex(creatorToken), now(), expiresAt);
  audit(req.userId, 'transfer_pair_create', { pairId, deviceName, ip: req.ip });
  ok(res, {
    pairId, code, creatorToken, deviceToken: creatorToken, expiresAt, status: 'waiting',
    qrPayload: JSON.stringify({ type: 'xc-transfer', pairId, code, expiresAt }),
  });
});

router.post('/transfer/pair/join', rateLimit('pair-join', 60000, 30), (req, res) => {
  if (!teenGuard(req, res)) return;
  const body = req.body || {};
  const p = expirePairIfNeeded(pairRow(body.pairId));
  if (!p) return fail(res, 404, '配对不存在');
  if (p.user_id !== req.userId) {
    audit(req.userId, 'transfer_pair_join_denied', { pairId: p.pair_id, reason: 'cross-account', ip: req.ip });
    return fail(res, 403, '只能与自己账号的另一台设备配对');
  }
  if (p.status === 'expired') return fail(res, 410, '配对码已过期，请在原设备重新生成');
  if (p.status === 'void') return fail(res, 403, '配对码错误次数过多，已作废，请重新生成');
  if (p.status !== 'waiting') return fail(res, 409, '配对码已被使用，不能重复加入');
  const code = String(body.code || '').trim();
  const expect = Buffer.from(p.code_hash, 'hex');
  const got = Buffer.from(sha256hex(p.pair_id + ':' + code), 'hex');
  if (!/^\d{6}$/.test(code) || !crypto.timingSafeEqual(expect, got)) {
    const attempts = p.attempts + 1;
    if (attempts >= 5) {
      db.prepare("UPDATE transfer_pairs SET attempts=?, status='void' WHERE pair_id=?").run(attempts, p.pair_id);
      audit(req.userId, 'transfer_pair_void', { pairId: p.pair_id, ip: req.ip });
      return fail(res, 403, '配对码错误次数过多，已作废，请重新生成', { attemptsLeft: 0 });
    }
    db.prepare('UPDATE transfer_pairs SET attempts=? WHERE pair_id=?').run(attempts, p.pair_id);
    return fail(res, 400, '配对码不正确', { attemptsLeft: 5 - attempts });
  }
  const joinerToken = crypto.randomBytes(24).toString('base64url');
  db.prepare(`UPDATE transfer_pairs SET status='joined', joiner_device=?, joiner_pubkey=?,
      joiner_token_hash=?, joined_at=? WHERE pair_id=?`)
    .run(cleanStr(body.deviceName, 64) || '未知设备', cleanStr(body.pubkey, 4096), sha256hex(joinerToken), now(), p.pair_id);
  audit(req.userId, 'transfer_pair_join', { pairId: p.pair_id, ip: req.ip });
  const fresh = pairRow(p.pair_id);
  ok(res, { ...pairStatusView(fresh, 'joiner'), joinerToken, deviceToken: joinerToken });
});

router.post('/transfer/pair/confirm', (req, res) => {
  if (!teenGuard(req, res)) return;
  const body = req.body || {};
  const acc = pairAccess(req, res, body.pairId);
  if (!acc) return;
  const { pair: p, role } = acc;
  if (role !== 'creator') return fail(res, 403, '只有发起配对的设备可以确认');
  if (p.status === 'expired') return fail(res, 410, '配对已过期，请重新生成');
  if (p.status !== 'joined') return fail(res, 409, '当前状态不能确认（' + p.status + '）');
  if (body.accept === false) {
    db.prepare("UPDATE transfer_pairs SET status='rejected' WHERE pair_id=?").run(p.pair_id);
    audit(req.userId, 'transfer_pair_reject', { pairId: p.pair_id, ip: req.ip });
    return ok(res, { ...pairStatusView(pairRow(p.pair_id), 'creator') });
  }
  const pubkey = cleanStr(body.pubkey, 4096);
  /* 确认后传输会话延长到 30 分钟（配对码本身的 5 分钟只约束 join） */
  db.prepare(`UPDATE transfer_pairs SET status='confirmed', confirmed_at=?, expires_at=?,
      creator_pubkey=CASE WHEN ? != '' THEN ? ELSE creator_pubkey END WHERE pair_id=?`)
    .run(now(), now() + PAIR_SESSION_TTL, pubkey, pubkey, p.pair_id);
  audit(req.userId, 'transfer_pair_confirm', { pairId: p.pair_id, ip: req.ip });
  ok(res, { ...pairStatusView(pairRow(p.pair_id), 'creator') });
});

router.get('/transfer/pair/:pairId/status', (req, res) => {
  const acc = pairAccess(req, res, req.params.pairId);
  if (!acc) return;
  ok(res, { ...pairStatusView(acc.pair, acc.role) });
});

/* WebRTC 信令（轮询版）：只透传，不解析 sdp/candidate 内容；单条上限 64KB */
router.post('/transfer/:pairId/signal', rateLimit('signal', 60000, 600), (req, res) => {
  const acc = pairAccess(req, res, req.params.pairId);
  if (!acc) return;
  const { pair: p, role } = acc;
  if (!['joined', 'confirmed'].includes(p.status)) return fail(res, 409, '配对尚未就绪（' + p.status + '）');
  const body = req.body || {};
  const type = cleanStr(body.type, 32);
  if (!type) return fail(res, 400, 'type 必填（offer/answer/candidate/...）');
  const payload = JSON.stringify({ type, sdp: body.sdp ?? null, candidate: body.candidate ?? null, data: body.data ?? null });
  if (payload.length > 65536) return fail(res, 413, '信令过大');
  const r = db.prepare('INSERT INTO transfer_signals(pair_id, from_role, type, payload, created_at) VALUES (?,?,?,?,?)')
    .run(p.pair_id, role, type, payload, now());
  ok(res, { id: Number(r.lastInsertRowid) });
});
router.get('/transfer/:pairId/signal', (req, res) => {
  const acc = pairAccess(req, res, req.params.pairId);
  if (!acc) return;
  const after = Math.max(0, Number(req.query.after ?? req.query.afterId) || 0);
  const rows = db.prepare('SELECT id, from_role, type, payload, created_at FROM transfer_signals WHERE pair_id=? AND id>? AND from_role!=? ORDER BY id ASC LIMIT 200')
    .all(acc.pair.pair_id, after, acc.role);
  const signals = rows.map(r => {
    let body = {};
    try { body = JSON.parse(r.payload); } catch {}
    return { id: r.id, fromRole: r.from_role, type: r.type, sdp: body.sdp, candidate: body.candidate, data: body.data, createdAt: r.created_at };
  });
  ok(res, { signals, lastId: signals.length ? signals[signals.length - 1].id : after, status: acc.pair.status });
});

/* 中转密文 chunk（直连失败降级） */
router.post('/transfer/:pairId/chunk', rateLimit('chunk-up', 60000, 1200), (req, res) => {
  if (!teenGuard(req, res)) return;
  const acc = pairAccess(req, res, req.params.pairId);
  if (!acc) return;
  const p = acc.pair;
  if (p.status !== 'confirmed') return fail(res, 409, '配对尚未确认，不能上传（' + p.status + '）');
  const body = req.body || {};
  const seq = Number(body.seq), total = Number(body.total);
  if (!Number.isInteger(seq) || seq < 0 || !Number.isInteger(total) || total <= 0 || total > 100000 || seq >= total) {
    return fail(res, 400, 'seq/total 不合法');
  }
  if (typeof body.data !== 'string' || !body.data) return fail(res, 400, 'data（base64 密文）必填');
  let buf;
  try { buf = Buffer.from(body.data, 'base64'); } catch { return fail(res, 400, 'data 不是合法 base64'); }
  if (!buf.length || buf.length > CHUNK_MAX_BYTES) return fail(res, 413, '单 chunk 超过上限 ' + (CHUNK_MAX_BYTES / MB) + 'MB');
  const cur = db.prepare('SELECT COALESCE(SUM(size),0) b, COUNT(*) c FROM transfer_chunks WHERE pair_id=?').get(p.pair_id);
  const old = db.prepare('SELECT size FROM transfer_chunks WHERE pair_id=? AND seq=?').get(p.pair_id, seq);
  const nextBytes = cur.b - (old ? old.size : 0) + buf.length;
  if (nextBytes > TRANSFER_MAX_BYTES) return fail(res, 413, '中转总量超过上限 ' + (TRANSFER_MAX_BYTES / MB) + 'MB');
  db.prepare(`INSERT INTO transfer_chunks(pair_id, seq, total, data, size, created_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(pair_id, seq) DO UPDATE SET total=excluded.total, data=excluded.data, size=excluded.size`)
    .run(p.pair_id, seq, total, buf, buf.length, now());
  db.prepare('UPDATE transfer_pairs SET bytes=?, total_chunks=? WHERE pair_id=?').run(nextBytes, total, p.pair_id);
  const cnt = db.prepare('SELECT COUNT(*) c FROM transfer_chunks WHERE pair_id=?').get(p.pair_id).c;
  ok(res, { seq, total, receivedChunks: cnt, bytes: nextBytes });
});
router.get('/transfer/:pairId/chunks', rateLimit('chunk-down', 60000, 1200), (req, res) => {
  const acc = pairAccess(req, res, req.params.pairId);
  if (!acc) return;
  const after = Number(req.query.after);
  const afterSeq = Number.isInteger(after) ? after : -1;
  const rows = db.prepare('SELECT seq, total, data, size FROM transfer_chunks WHERE pair_id=? AND seq>? ORDER BY seq ASC LIMIT 50')
    .all(acc.pair.pair_id, afterSeq);
  /* 单响应字节上限 ~64MB，避免一次拉爆内存；前端用 after 续拉 */
  const chunks = [];
  let bytes = 0;
  for (const r of rows) {
    if (chunks.length && bytes + r.size > 64 * MB) break;
    chunks.push({ seq: r.seq, total: r.total, data: Buffer.from(r.data).toString('base64'), size: r.size });
    bytes += r.size;
  }
  const received = db.prepare('SELECT COUNT(*) c FROM transfer_chunks WHERE pair_id=?').get(acc.pair.pair_id).c;
  ok(res, {
    chunks, status: acc.pair.status, uploadComplete: !!acc.pair.upload_complete,
    totalChunks: acc.pair.total_chunks, receivedChunks: received,
    nextAfter: chunks.length ? chunks[chunks.length - 1].seq : afterSeq,
  });
});
router.post('/transfer/:pairId/complete', (req, res) => {
  const acc = pairAccess(req, res, req.params.pairId);
  if (!acc) return;
  const { pair: p, role } = acc;
  if (!['confirmed', 'completed'].includes(p.status)) return fail(res, 409, '配对尚未确认（' + p.status + '）');
  const body = req.body || {};
  const totalChunks = Number(body.totalChunks) || p.total_chunks || 0;
  const received = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(size),0) b FROM transfer_chunks WHERE pair_id=?').get(p.pair_id);
  if (totalChunks > 0 && received.c < totalChunks && role === 'joiner') {
    return fail(res, 409, 'chunk 未收齐（' + received.c + '/' + totalChunks + '），不能完成', { receivedChunks: received.c, totalChunks });
  }
  const msgCount = Math.max(0, Math.floor(Number(body.msgCount) || 0));
  const sha = cleanStr(body.sha256, 128);
  if (role === 'creator') {
    /* 发送方 complete = 上传完毕标记；密文保留到接收方 complete 或会话过期，避免对方还没拉就被删 */
    db.prepare('UPDATE transfer_pairs SET upload_complete=1, total_chunks=?, msg_count=?, sha256=? WHERE pair_id=?')
      .run(totalChunks, msgCount, sha, p.pair_id);
    audit(req.userId, 'transfer_upload_complete', { pairId: p.pair_id, totalChunks, clientReportedMsgCount: msgCount, serverChunks: received.c, bytes: received.b });
    return ok(res, { ...pairStatusView(pairRow(p.pair_id), role), receivedChunks: received.c });
  }
  db.prepare(`UPDATE transfer_pairs SET status='completed', completed_at=?, total_chunks=?, msg_count=?, sha256=?, bytes=? WHERE pair_id=?`)
    .run(now(), totalChunks, msgCount, sha, received.b, p.pair_id);
  db.prepare('DELETE FROM transfer_chunks WHERE pair_id=?').run(p.pair_id);
  db.prepare('DELETE FROM transfer_signals WHERE pair_id=?').run(p.pair_id);
  audit(req.userId, 'transfer_complete', { pairId: p.pair_id, totalChunks, clientReportedMsgCount: msgCount, serverChunks: received.c, bytes: received.b });
  ok(res, { ...pairStatusView(pairRow(p.pair_id), role), receivedChunks: received.c });
});
/* 过期密文清扫（懒过期之外兜底） */
setInterval(() => {
  try {
    const rows = db.prepare("SELECT pair_id FROM transfer_pairs WHERE status IN ('waiting','joined','confirmed') AND expires_at<=?").all(now());
    for (const r of rows) expirePairIfNeeded(pairRow(r.pair_id));
  } catch {}
}, 60000).unref();

/* ================= 4. 云备份（只存密文） ================= */
function backupView(r) {
  return { id: r.id, name: r.name, size: r.size, msgCount: r.msg_count, msgCountSource: 'client-reported', auto: !!r.auto, sha256: r.sha256, createdAt: r.created_at, restoredAt: r.restored_at || 0 };
}
function backupFilePath(uid, id) {
  /* id 为服务端 uuid 且入库前已校验格式；再做 resolve 前缀校验防穿越 */
  const dir = path.resolve(BACKUP_ROOT, String(uid));
  const file = path.resolve(dir, id + '.bin');
  return file.startsWith(dir + path.sep) ? file : null;
}
function ownBackup(req, res) {
  const id = String(req.params.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) { fail(res, 404, '备份不存在'); return null; }
  const row = db.prepare('SELECT * FROM cloud_backups WHERE id=?').get(id);
  if (!row || row.user_id !== req.userId) { fail(res, 404, '备份不存在'); return null; }
  return row;
}

router.post('/backup', rateLimit('backup-up', 3600000, 60), async (req, res) => {
  if (!teenGuard(req, res)) return;
  /* (排查 H4) 上传云备份统一二次验证（按 verifyStrength） */
  if (!(await requireVerify(req, res, 'backup-upload'))) return;
  const body = req.body || {};
  const config = readConfig();
  const reject = (status, msg, extra) => {
    audit(req.userId, 'backup_failed', { reason: msg, ip: req.ip });
    return fail(res, status, msg, extra);
  };
  const name = cleanStr(body.name, 100) || '未命名备份';
  const kdfSalt = cleanStr(body.kdfSalt, 512);
  const iv = cleanStr(body.iv, 512);
  if (!kdfSalt || !iv) return reject(400, 'kdfSalt 与 iv 必填（前端加密参数，服务端不解密）');
  if (typeof body.data !== 'string' || !body.data) return reject(400, 'data（base64 密文）必填');
  let buf;
  try { buf = Buffer.from(body.data, 'base64'); } catch { return reject(400, 'data 不是合法 base64'); }
  if (!buf.length) return reject(400, 'data 为空');
  if (body.size !== undefined && Number(body.size) !== buf.length) return reject(400, 'size 与 data 实际长度不一致');
  const sha = sha256hex(buf);
  /* (排查 M4) sha256 必填，缺失拒绝 */
  if (!body.sha256) return reject(400, '缺少完整性校验信息（sha256），已拒绝保存这份备份');
  if (String(body.sha256).toLowerCase() !== sha) return reject(400, 'sha256 与 data 不一致，备份包可能已损坏');
  if (buf.length > config.maxPackageBytes) {
    return reject(413, '单包超过上限 ' + Math.round(config.maxPackageBytes / MB) + 'MB，请分批备份或联系管理员调高上限',
      { code: 'BACKUP_PACKAGE_TOO_LARGE', maxPackageBytes: config.maxPackageBytes });
  }
  /* (排查 M2) 自动备份满额自动淘汰最旧自动份；手动/快照满额拒绝、永不自动淘汰 */
  const isAuto = body.auto === true || /^自动备份/.test(name);
  let cur = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(size),0) b FROM cloud_backups WHERE user_id=?').get(req.userId);
  const evicted = [];
  if (isAuto) {
    while (cur.c >= config.maxBackupsPerUser || cur.b + buf.length > config.perUserCapacityBytes) {
      const old = db.prepare("SELECT * FROM cloud_backups WHERE user_id=? AND (auto=1 OR name LIKE '自动备份%') ORDER BY created_at ASC LIMIT 1").get(req.userId);
      if (!old) break;
      db.prepare('DELETE FROM cloud_backups WHERE id=?').run(old.id);
      try { const f = backupFilePath(req.userId, old.id); if (f) fs.unlinkSync(f); } catch {}
      evicted.push(old.id);
      cur = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(size),0) b FROM cloud_backups WHERE user_id=?').get(req.userId);
    }
  }
  if (cur.c >= config.maxBackupsPerUser) {
    return reject(409, '备份份数已达上限（' + config.maxBackupsPerUser + ' 份），请先删除旧备份（手动备份不会自动淘汰旧份）',
      { code: 'BACKUP_COUNT_LIMIT', maxBackupsPerUser: config.maxBackupsPerUser });
  }
  if (cur.b + buf.length > config.perUserCapacityBytes) {
    return reject(413, '云备份总容量已达上限（' + Math.round(config.perUserCapacityBytes / MB) + 'MB），请先删除旧备份',
      { code: 'BACKUP_QUOTA', perUserCapacityBytes: config.perUserCapacityBytes, usedBytes: cur.b });
  }
  const id = crypto.randomUUID();
  const file = backupFilePath(req.userId, id);
  try {
    /* (排查 L1) 备份目录 700 / 文件 600 */
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    try { fs.chmodSync(path.dirname(file), 0o700); } catch {}
    const tmp = file + '.tmp-' + crypto.randomBytes(4).toString('hex');
    fs.writeFileSync(tmp, buf, { mode: 0o600 });
    fs.renameSync(tmp, file);
    try { fs.chmodSync(file, 0o600); } catch {}
    db.prepare(`INSERT INTO cloud_backups(id, user_id, name, size, msg_count, sha256, kdf_salt, iv, created_at, auto)
      VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(id, req.userId, name, buf.length, Math.max(0, Math.floor(Number(body.msgCount) || 0)), sha, kdfSalt, iv, now(), isAuto ? 1 : 0);
  } catch (e) {
    try { if (file) fs.unlinkSync(file); } catch {}
    return reject(500, '备份保存失败，请重试');
  }
  audit(req.userId, 'backup_create', { backupId: id, size: buf.length, auto: isAuto, evicted, clientReportedMsgCount: Math.max(0, Math.floor(Number(body.msgCount) || 0)) });
  ok(res, { backup: backupView(db.prepare('SELECT * FROM cloud_backups WHERE id=?').get(id)), evicted, ...backupView(db.prepare('SELECT * FROM cloud_backups WHERE id=?').get(id)) });
});

router.get('/backup', (req, res) => {
  const rows = db.prepare('SELECT * FROM cloud_backups WHERE user_id=? ORDER BY created_at DESC').all(req.userId);
  const backups = rows.map(backupView);
  const config = readConfig();
  ok(res, {
    backups, list: backups,
    usedBytes: backups.reduce((s, b) => s + b.size, 0),
    limits: { maxBackupsPerUser: config.maxBackupsPerUser, perUserCapacityBytes: config.perUserCapacityBytes, maxPackageBytes: config.maxPackageBytes },
  });
});

async function backupDownload(req, res) {
  if (!teenGuard(req, res)) return;
  const row = ownBackup(req, res);
  if (!row) return;
  if (!(await requireVerify(req, res, 'backup-download'))) return;
  const file = backupFilePath(req.userId, row.id);
  let buf;
  try { buf = fs.readFileSync(file); } catch {
    audit(req.userId, 'backup_failed', { reason: 'file-missing', backupId: row.id });
    return fail(res, 410, '备份文件已不存在，请删除该记录后重新备份');
  }
  audit(req.userId, 'backup_download', { backupId: row.id, size: row.size, ip: req.ip });
  ok(res, { id: row.id, name: row.name, size: row.size, msgCount: row.msg_count, sha256: row.sha256, kdfSalt: row.kdf_salt, iv: row.iv, data: buf.toString('base64'), createdAt: row.created_at });
}
router.get('/backup/:id/download', backupDownload);
router.post('/backup/:id/download', backupDownload); // POST 别名：password/verifyToken 可放 body

router.delete('/backup/:id', async (req, res) => {
  if (!teenGuard(req, res)) return;
  const row = ownBackup(req, res);
  if (!row) return;
  if (!(await requireVerify(req, res, 'backup-delete'))) return;
  db.prepare('DELETE FROM cloud_backups WHERE id=? AND user_id=?').run(row.id, req.userId);
  try { const f = backupFilePath(req.userId, row.id); if (f) fs.unlinkSync(f); } catch {}
  audit(req.userId, 'backup_delete', { backupId: row.id, size: row.size, ip: req.ip });
  ok(res, { id: row.id, deleted: true });
});

router.post('/backup/:id/restored', (req, res) => {
  const row = ownBackup(req, res);
  if (!row) return;
  db.prepare('UPDATE cloud_backups SET restored_at=? WHERE id=?').run(now(), row.id);
  audit(req.userId, 'backup_restored', { backupId: row.id, msgCount: row.msg_count, ip: req.ip });
  ok(res, { id: row.id, restoredAt: now() });
});

/* ---- 导出：当前用户可见消息（供前端加密打包 / 传输） ---- */
/* (排查 M6/M7) 导出分页下推 SQL（UNION ALL + LIMIT/OFFSET，不全量载入）；
   E2EE1: 密文消息不导出（本机密钥不在备份里，导出去也解不开），单独计数提示。 */
function exportSql(uid, targets, before, after, e2eeOnly) {
  const wantPriv = targets ? targets.filter(t => t.kind === 'private').map(t => t.id) : null;
  const wantGrp = targets ? targets.filter(t => t.kind === 'group').map(t => t.id) : null;
  const branches = [], args = [];
  const e2eeCond = e2eeOnly ? " AND m.content LIKE 'E2EE1:%'" : " AND COALESCE(m.content,'') NOT LIKE 'E2EE1:%'";
  if (!targets || wantPriv.length) {
    let sql = `SELECT 'private' AS kind, (CASE WHEN m.from_id=? THEN m.to_id ELSE m.from_id END) AS conv_id,
        m.id, m.from_id, m.to_id, NULL AS group_id, m.type, m.content, m.file_name, m.file_size,
        m.extra, m.recalled, m.seq, m.created_at, n.nonce AS client_nonce
      FROM messages m
      LEFT JOIN msg_nonces n ON n.user_id=m.from_id AND n.kind='private' AND n.msg_id=m.id
      WHERE (m.from_id=? OR m.to_id=?) AND m.created_at > ? AND m.created_at < ?
        AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private'
          AND conv_id=CASE WHEN m.from_id=? THEN m.to_id ELSE m.from_id END), 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)` + e2eeCond;
    args.push(uid, uid, uid, after, before, uid, uid, uid);
    if (wantPriv && wantPriv.length) {
      sql += ` AND (CASE WHEN m.from_id=? THEN m.to_id ELSE m.from_id END) IN (${wantPriv.map(() => '?').join(',')})`;
      args.push(uid, ...wantPriv);
    }
    branches.push(sql);
  }
  if (!targets || wantGrp.length) {
    let sql = `SELECT 'group' AS kind, m.group_id AS conv_id,
        m.id, m.from_id, NULL AS to_id, m.group_id, m.type, m.content, m.file_name, m.file_size,
        m.extra, m.recalled, m.seq, m.created_at, n.nonce AS client_nonce
      FROM messages_group m
      JOIN group_members gm ON gm.group_id=m.group_id AND gm.user_id=?
      LEFT JOIN msg_nonces n ON n.user_id=m.from_id AND n.kind='group' AND n.msg_id=m.id
      WHERE m.created_at > ? AND m.created_at < ?
        AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='group' AND conv_id=m.group_id), 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=m.id)` + e2eeCond;
    args.push(uid, after, before, uid, uid);
    if (wantGrp && wantGrp.length) {
      sql += ` AND m.group_id IN (${wantGrp.map(() => '?').join(',')})`;
      args.push(...wantGrp);
    }
    branches.push(sql);
  }
  return { sql: branches.join(' UNION ALL '), args };
}
function exportCount(uid, targets, before, after, e2eeOnly) {
  const { sql, args } = exportSql(uid, targets, before, after, e2eeOnly);
  if (!sql) return 0;
  return db.prepare('SELECT COUNT(*) c FROM (' + sql + ')').get(...args).c;
}
function exportPage(uid, targets, before, after, offset, limit) {
  const { sql, args } = exportSql(uid, targets, before, after, false);
  if (!sql) return [];
  const rows = db.prepare('SELECT * FROM (' + sql + ') ORDER BY created_at ASC, kind ASC, id ASC LIMIT ? OFFSET ?')
    .all(...args, limit, offset);
  return rows.map(m => exportView(m.kind, m.conv_id, m, uid));
}
function exportView(kind, convId, m, uid) {
  let content = m.recalled ? '' : (m.content || '');
  if (m.type === 'flash') content = ''; // 闪照原图地址永不导出（与历史接口同口径）
  if (m.type === 'capsule' && kind === 'private' && m.to_id === uid && Number(m.extra || 0) > now()) content = '';
  const isMedia = ['image', 'video', 'file', 'audio'].includes(m.type);
  return {
    client_msg_id: m.client_nonce || ('srv:' + kind + ':' + m.id),
    serverId: m.id, seq: m.seq || 0,
    kind, conversationId: kind + ':' + convId, conversation: { kind, id: convId },
    fromId: m.from_id, senderId: m.from_id,
    toId: kind === 'private' ? m.to_id : null, groupId: kind === 'group' ? m.group_id : null,
    type: m.type || 'text', content,
    attachmentUrl: isMedia && content ? content : '',
    fileName: m.file_name || '', fileSize: m.file_size || 0,
    extra: m.extra || '', recalled: m.recalled ? 1 : 0,
    createdAt: m.created_at, timestamp: m.created_at,
  };
}
/* GET（verifyToken 走 header）与 POST（verify 字段走 body，前端用）同口径 */
async function backupExport(req, res) {
  if (!teenGuard(req, res)) return;
  const policy = exportPolicy();
  if (!policy.allowExport) {
    audit(req.userId, 'storage_export_blocked', { via: 'backup-export', policySnapshot: policy });
    return fail(res, 403, '站长已关闭导出功能，云备份/传输/文件导出暂时都不能导出新记录', { code: 'EXPORT_DISABLED' });
  }
  if (!(await requireVerify(req, res, 'backup-export'))) return;
  const src = req.method === 'POST' ? (req.body || {}) : (req.query || {});
  let targets = null;
  const rawIds = src.conversationIds;
  if (rawIds) {
    const raw = Array.isArray(rawIds) ? rawIds.map(String)
      : String(rawIds).split(',').map(x => x.trim()).filter(Boolean);
    if (raw.length) {
      targets = parseConversationIds(raw);
      if (!targets) return fail(res, 400, 'conversationIds 格式不合法（逗号分隔，如 private:2,group:5）');
      targets = targets.filter(t => convAccessible(req.userId, t.kind, t.id));
    }
  }
  const before = Number(src.before) > 0 ? Number(src.before) : Number.MAX_SAFE_INTEGER;
  const after = Number(src.after) > 0 ? Number(src.after) : 0;
  const offset = Math.max(0, Math.floor(Number(src.offset) || 0));
  const limit = Math.min(EXPORT_MAX, Math.max(1, Math.floor(Number(src.limit) || EXPORT_MAX)));
  const total = exportCount(req.userId, targets, before, after, false);
  const e2eeSkipped = exportCount(req.userId, targets, before, after, true);
  const page = exportPage(req.userId, targets, before, after, offset, limit);
  audit(req.userId, 'backup_export', { total, returned: page.length, offset, e2eeSkipped });
  ok(res, {
    messages: page, total, returned: page.length, e2eeSkipped,
    hasMore: offset + page.length < total,
    nextOffset: offset + page.length < total ? offset + page.length : null,
    maxPerRequest: EXPORT_MAX,
  });
}
router.get('/backup/export', rateLimit('export', 60000, 30), backupExport);
router.post('/backup/export', rateLimit('export', 60000, 30), backupExport);

/* ---- 导入：传输与恢复共用落库通道（幂等、只进自己参与的会话） ---- */
/* (排查 H2) 导入类型白名单：红包/转账/会员卡等资金类一律降级为纯文本占位，
   extra 里 packetId/transferId/amount 等资金字段递归剥除，导入绝不产生可领取资金消息；
   flash/capsule 等敏感类型同样降级文本（不带原图/解锁信息）。未知类型跳过。 */
const IMPORT_TYPES = new Set(['text', 'image', 'video', 'file', 'audio', 'sticker', 'location', 'contact', 'emoji', 'call']);
const IMPORT_DOWNGRADE = { redpacket: '[红包]（导入的历史记录，不可领取）', transfer: '[转账]（导入的历史记录，不可收款）',
  giftcard: '[会员卡]（导入的历史记录）', flash: '[闪照]（导入的历史记录）', capsule: '[时光胶囊]（导入的历史记录）' };
const FUND_KEY_RE = /packet|transfer|redpacket|giftcard|amount|money|balance|pay|order|claim|coupon|wallet|price|cents/i;
function sanitizeImportExtra(extra) {
  if (extra == null || extra === '') return '';
  let obj = null;
  if (typeof extra === 'object') obj = extra;
  else if (typeof extra === 'string') { try { obj = JSON.parse(extra); } catch { obj = null; } }
  if (!obj || typeof obj !== 'object') {
    return typeof extra === 'string' && !FUND_KEY_RE.test(extra) ? extra.slice(0, 1000) : '';
  }
  const clean = v => {
    if (Array.isArray(v)) return v.slice(0, 50).map(clean);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, val] of Object.entries(v)) if (!FUND_KEY_RE.test(k)) out[k] = clean(val);
      return out;
    }
    return v;
  };
  return JSON.stringify(clean(obj)).slice(0, 1000);
}
router.post('/backup/import', rateLimit('import', 60000, 30), async (req, res) => {
  if (!teenGuard(req, res)) return;
  const list = (req.body || {}).messages;
  if (!Array.isArray(list)) return fail(res, 400, 'messages 数组必填');
  /* (排查 H8) sourceAccount 数字转字符串、与 sourceUserId 两者都比对；
     sourceAccount 可能是账号名也可能是数字 id 字符串，等于自己任一标识都不算异账号 */
  const rawSrc = (req.body || {}).sourceAccount;
  const srcAccount = rawSrc == null ? '' : String(rawSrc).trim().slice(0, 64);
  const srcUserId = Number((req.body || {}).sourceUserId ?? (req.body || {}).accountId) || 0;
  const me = db.prepare('SELECT account FROM users WHERE id=?').get(req.userId);
  const cross = (srcAccount && me && srcAccount !== me.account && srcAccount !== String(req.userId)) ||
    (srcUserId && srcUserId !== req.userId);
  /* (排查 H4) 导入统一二次验证；异账号无论强度如何都要验 */
  if (!(await requireVerify(req, res, 'backup-import', { force: !!cross }))) return;
  if (cross) audit(req.userId, 'backup_import_cross_account', { sourceAccount: srcAccount, sourceUserId: srcUserId, ip: req.ip });
  if (list.length > EXPORT_MAX) return fail(res, 413, '单次导入上限 ' + EXPORT_MAX + ' 条，请分批', { maxPerRequest: EXPORT_MAX });
  const uid = req.userId;
  let imported = 0, skipped = 0, downgraded = 0;
  const seenInBatch = new Set();
  const userExists = id => !!db.prepare('SELECT id FROM users WHERE id=?').get(id);
  /* (排查 H5) 记录本批目标会话最早时间，导入后回退导入者自己的 chat_clears，
     否则清理后恢复的消息仍被清理标记挡住不可见（重复跳过的也算，恢复即应可见） */
  const targetConvs = new Map(); // key -> {kind,id,minAt}
  const noteTarget = (kind, id, at) => {
    const k = kind + ':' + id;
    const cur = targetConvs.get(k);
    if (!cur || at < cur.minAt) targetConvs.set(k, { kind, id, minAt: at });
  };
  db.exec('BEGIN');
  try {
  for (const item of list) {
    const skip = () => { skipped++; };
    if (!item || typeof item !== 'object') { skip(); continue; }
    const clientMsgId = cleanStr(item.client_msg_id || item.clientMsgId, 128);
    if (!clientMsgId || seenInBatch.has(clientMsgId)) { skip(); continue; }
    seenInBatch.add(clientMsgId);
    let kind = item.kind || (item.conversation && item.conversation.kind);
    let convId = Number(item.conversation && item.conversation.id);
    if (typeof item.conversationId === 'string') {
      const m = /^(private|group):(\d+)$/.exec(item.conversationId.trim());
      if (m) { kind = m[1]; convId = Number(m[2]); }
    }
    if (kind === 'group' && !convId) convId = Number(item.groupId);
    const fromId = Number(item.fromId ?? item.senderId);
    let type = cleanStr(item.type, 32) || 'text';
    let content = typeof item.content === 'string' ? item.content : '';
    if (!content && item.attachmentUrl) content = String(item.attachmentUrl);
    if ((kind !== 'private' && kind !== 'group') || !Number.isInteger(convId) || convId <= 0 ||
        !Number.isInteger(fromId) || fromId <= 0 || content.length > 20000) { skip(); continue; }
    if (IMPORT_DOWNGRADE[type]) { content = IMPORT_DOWNGRADE[type]; type = 'text'; downgraded++; }
    else if (!IMPORT_TYPES.has(type)) { skip(); continue; }
    if (type === 'text' && /<\s*script|javascript\s*:|<\s*iframe/i.test(content)) { skip(); continue; }
    if (content.startsWith('E2EE1:')) { skip(); continue; }
    if (['image', 'video', 'file', 'audio'].includes(type) &&
        content && !(/^\/uploads\//.test(content) || /^https?:\/\//i.test(content))) { skip(); continue; }
    const createdAt = Math.min(now(), Math.max(1, Math.floor(Number(item.createdAt ?? item.timestamp) || now())));
    /* 会话/发送者合法性先于去重判定，合法目标会话都参与清理回退 */
    if (kind === 'private') {
      if (fromId !== uid && fromId !== convId) { skip(); continue; }
      if (!userExists(convId)) { skip(); continue; }
    } else {
      if (!convAccessible(uid, 'group', convId)) { skip(); continue; }
      if (!userExists(fromId)) { skip(); continue; }
    }
    noteTarget(kind, convId, createdAt);
    const extra = sanitizeImportExtra(item.extra);
    if (db.prepare('SELECT msg_id FROM imported_msgs WHERE user_id=? AND client_msg_id=?').get(uid, clientMsgId)) { skip(); continue; }
    if (db.prepare('SELECT msg_id FROM msg_nonces WHERE user_id=? AND kind=? AND nonce=?').get(fromId, kind, clientMsgId)) { skip(); continue; }
    const srv = /^srv:(private|group):(\d+)$/.exec(clientMsgId);
    if (srv) { skip(); continue; } /* srv 合成 id 不落库（已存在靠清理回退恢复可见，不存在防伪造） */
    let msgId = 0;
    if (kind === 'private') {
      const toId = fromId === uid ? convId : uid;
      const seq = db.prepare('SELECT COALESCE(MAX(seq),0)+1 s FROM messages WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?)')
        .get(uid, convId, convId, uid).s;
      const info = db.prepare(`INSERT INTO messages(from_id, to_id, type, content, file_name, file_size,
          is_read, status, read_at, extra, seq, created_at) VALUES (?,?,?,?,?,?,1,'read',?,?,?,?)`)
        .run(fromId, toId, type, content, cleanStr(item.fileName, 200), Math.max(0, Math.floor(Number(item.fileSize) || 0)),
          createdAt, extra, seq, createdAt);
      msgId = Number(info.lastInsertRowid);
      if (convId !== uid) db.prepare("INSERT OR IGNORE INTO msg_hidden(user_id, kind, msg_id) VALUES (?,'private',?)").run(convId, msgId);
    } else {
      const seq = db.prepare('SELECT COALESCE(MAX(seq),0)+1 s FROM messages_group WHERE group_id=?').get(convId).s;
      const info = db.prepare(`INSERT INTO messages_group(group_id, from_id, type, content, file_name, file_size,
          mentions, status, extra, seq, created_at) VALUES (?,?,?,?,?,?,'[]','read',?,?,?)`)
        .run(convId, fromId, type, content, cleanStr(item.fileName, 200), Math.max(0, Math.floor(Number(item.fileSize) || 0)),
          extra, seq, createdAt);
      msgId = Number(info.lastInsertRowid);
      const others = db.prepare('SELECT user_id FROM group_members WHERE group_id=? AND user_id!=?').all(convId, uid);
      const insH = db.prepare("INSERT OR IGNORE INTO msg_hidden(user_id, kind, msg_id) VALUES (?,'group',?)");
      others.forEach(o => insH.run(o.user_id, msgId));
      db.prepare(`INSERT INTO group_reads(user_id, group_id, last_read_id) VALUES (?,?,?)
        ON CONFLICT(user_id, group_id) DO UPDATE SET last_read_id=MAX(last_read_id, excluded.last_read_id)`)
        .run(uid, convId, msgId);
    }
    db.prepare('INSERT OR IGNORE INTO imported_msgs(user_id, client_msg_id, kind, msg_id, created_at) VALUES (?,?,?,?,?)')
      .run(uid, clientMsgId, kind, msgId, now());
    if (fromId === uid) {
      try { db.prepare('INSERT OR IGNORE INTO msg_nonces(user_id, nonce, kind, msg_id, created_at) VALUES (?,?,?,?,?)').run(uid, clientMsgId.slice(0, 64), kind, msgId, now()); } catch {}
    }
    imported++;
  }
  /* 清理回退：只动导入者自己的 chat_clears，回退到本批最早消息之前 */
  let clearedRollback = 0;
  for (const t of targetConvs.values()) {
    const row = db.prepare('SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind=? AND conv_id=?').get(uid, t.kind, t.id);
    if (row && row.cleared_at >= t.minAt) {
      db.prepare('UPDATE chat_clears SET cleared_at=? WHERE user_id=? AND conv_kind=? AND conv_id=?')
        .run(t.minAt - 1, uid, t.kind, t.id);
      clearedRollback++;
    }
  }
  db.exec('COMMIT');
  audit(uid, 'backup_import', { imported, skipped, downgraded, clearedRollback, crossAccount: !!cross, ip: req.ip });
  ok(res, { imported, skipped, downgraded, clearedRollback, visibleImported: imported });
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    audit(uid, 'backup_failed', { reason: 'import-error', ip: req.ip });
    return fail(res, 500, '导入失败，已整体回滚，请重试');
  }
});

/* ================= 5. 后台（占用统计 + 配置，绝无明文查看） ================= */
const adminRouter = express.Router();
adminRouter.use(adminAuth);
adminRouter.use((req, res, next) => {
  if (!hasPerm(req.admin, 'system')) {
    return res.status(403).json({ code: 403, msg: permDeniedMsg('system'), perm: 'system' });
  }
  next();
});
adminRouter.get('/overview', (req, res) => {
  const agg = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(size),0) b, COUNT(DISTINCT user_id) u FROM cloud_backups').get();
  const failures7d = db.prepare("SELECT COUNT(*) c FROM security_events WHERE type='backup_failed' AND created_at>?")
    .get(now() - 7 * 86400000).c;
  const topUsers = db.prepare(`SELECT b.user_id AS userId, u.username AS username, u.account AS account,
      COUNT(*) AS count, COALESCE(SUM(b.size),0) AS bytes
    FROM cloud_backups b LEFT JOIN users u ON u.id=b.user_id
    GROUP BY b.user_id ORDER BY bytes DESC LIMIT 20`).all();
  const transfers7d = db.prepare("SELECT COUNT(*) c FROM security_events WHERE type='transfer_complete' AND created_at>?")
    .get(now() - 7 * 86400000).c;
  const exportEvents7d = db.prepare("SELECT COUNT(*) c FROM security_events WHERE type='export_event' AND created_at>?")
    .get(now() - 7 * 86400000).c;
  /* (排查 M10) topUsers 含账号名：仅站长看全量，普通 system 管理员脱敏（不给 account） */
  const topView = isOwner(req.admin) ? topUsers : topUsers.map(u => ({
    userId: u.userId,
    username: u.username ? String(u.username).slice(0, 1) + '***' : '',
    count: u.count, bytes: u.bytes,
  }));
  ok(res, {
    totalBytes: agg.b, totalCount: agg.c, userCount: agg.u, usersWithBackup: agg.u,
    failures7d, transfers7d, exportEvents7d, topUsers: topView, config: readConfig(),
  });
});
adminRouter.get('/config', (req, res) => ok(res, { config: readConfig(), ...readConfig() }));
function updateConfig(req, res) {
  const body = req.body || {};
  if (typeof body !== 'object' || Array.isArray(body)) return fail(res, 400, '请求体需为对象');
  const before = readConfig();
  const patch = {};
  for (const [field, def] of Object.entries(CFG_DEFS)) {
    if (body[field] === undefined) continue;
    const v = Number(body[field]);
    if (!Number.isInteger(v) || v < def.min || v > def.max) {
      return fail(res, 400, field + ' 需为 ' + def.min + ' ~ ' + def.max + ' 的整数' + (field === 'maxExportMb' ? '（MB）' : '（字节）'));
    }
    patch[field] = v;
  }
  if (body.autoBackupEnabled !== undefined) {
    if (typeof body.autoBackupEnabled !== 'boolean') return fail(res, 400, 'autoBackupEnabled 需为布尔值');
    patch.autoBackupEnabled = body.autoBackupEnabled;
  }
  for (const field of ['allowExport', 'forceEncryption']) {
    if (body[field] === undefined) continue;
    if (typeof body[field] !== 'boolean') return fail(res, 400, field + ' 需为布尔值');
    patch[field] = body[field];
  }
  if (body.verifyStrength !== undefined) {
    if (!['off', 'password', 'always'].includes(body.verifyStrength)) return fail(res, 400, 'verifyStrength 只支持 off/password/always');
    patch.verifyStrength = body.verifyStrength;
  }
  if (!Object.keys(patch).length) return fail(res, 400, '没有可更新的字段');
  for (const [field, value] of Object.entries(patch)) {
    if (field === 'autoBackupEnabled') cfg.setSetting('backup_auto_enabled', value ? '1' : '0', req.admin.id, 'backup-config');
    else if (field === 'allowExport') cfg.setSetting('backup_allow_export', value ? '1' : '0', req.admin.id, 'backup-config');
    else if (field === 'forceEncryption') cfg.setSetting('backup_force_encryption', value ? '1' : '0', req.admin.id, 'backup-config');
    else if (field === 'verifyStrength') cfg.setSetting('backup_verify_strength', value, req.admin.id, 'backup-config');
    else cfg.setSetting(CFG_DEFS[field].key, String(value), req.admin.id, 'backup-config');
  }
  const after = readConfig();
  writeLog(req.admin.id, 'backup_config_update', 'backup', 0, { before, after }, req.ip);
  ok(res, { config: after, ...after });
}
adminRouter.post('/config', updateConfig);
adminRouter.put('/config', updateConfig);

module.exports = router;
module.exports.adminRouter = adminRouter;
module.exports.readConfig = readConfig;
