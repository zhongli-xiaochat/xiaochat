/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* f31 后台：悬浮窗聚合数据 + 悬浮/岛全局开关管理。
   数据全部来自既有表与既有口径；动钱/封禁等写操作仍走既有后台接口，本模块只做聚合读与开关写。 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { adminAuth, hasPerm, permDeniedMsg, isOwner, canActOnUser } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const { onlineMap } = require('../utils/online');
const market = require('../utils/market');
const { FLOAT_FEATURES, ISLAND_EVENTS } = require('./features31');

const router = express.Router();
// 细粒度权限：聚合仪表盘=看板权限，悬浮全局开关=系统权限，快捷封禁=用户权限（站长不受限）
router.use((req, res, next) => {
  const need = req.path.startsWith('/float-config') ? 'system' : req.path.startsWith('/blacklist-quick') ? 'users' : 'dashboard';
  adminAuth(req, res, () => {
    if (!hasPerm(req.admin, need)) return res.status(403).json({ code: 403, msg: permDeniedMsg(need), perm: need });
    next();
  });
});
const ok = (res, data, msg) => res.json({ code: 0, msg: msg || 'ok', data });

function dirSize(dir) {
  let total = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) total += dirSize(p);
      else { try { total += fs.statSync(p).size; } catch {} }
    }
  } catch {}
  return total;
}
function siteJson(key) {
  try {
    const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key);
    return r && r.value ? JSON.parse(r.value) : {};
  } catch { return {}; }
}
function siteMap(key, allKeys) {
  const saved = siteJson(key);
  const out = {};
  allKeys.forEach(k => { out[k] = saved[k] !== undefined ? !!saved[k] : true; });
  return out;
}
function nextDrawAt(nowTs) {
  const d = new Date(nowTs); d.setHours(12, 0, 0, 0);
  if (nowTs >= d.getTime()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/* ---------- 悬浮窗聚合仪表盘（20 窗共用，一次拉齐） ---------- */
router.get('/dashboard', adminAuth, (req, res) => {
  const nowTs = Date.now();
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const io = (() => { try { return require('../utils/io').getIo(); } catch { return null; } })();
  const liveOnline = id => io ? (io.sockets.adapter.rooms.get('live:room:' + id) || new Set()).size : 0;
  const backups = (() => { try { return require('../utils/backup').listBackups(); } catch { return []; } })();
  const lotteryCfg = siteJson('lottery_cfg');
  const lotPrice = Number(lotteryCfg.price_cents) || 200;
  const todayTickets = db.prepare('SELECT COUNT(*) c FROM lottery_tickets WHERE created_at>=?').get(dayStart.getTime()).c;
  const admins = db.prepare("SELECT id, account, username, role FROM users WHERE role IN ('admin','owner') ORDER BY id").all()
    .map(a => ({ ...a, online: onlineMap.has(a.id) }));
  const dbFile = path.join(__dirname, '../../data/chat.db');
  let dbSize = 0; try { dbSize = fs.statSync(dbFile).size; } catch {}
  ok(res, {
    online: onlineMap.size,
    todos: {
      reports: db.prepare("SELECT COUNT(*) c FROM reports WHERE status='pending'").get().c,
      shops: db.prepare("SELECT COUNT(*) c FROM food_shops WHERE status='pending'").get().c,
      verify: db.prepare("SELECT COUNT(*) c FROM verify_apps WHERE status='pending'").get().c,
      dual: db.prepare("SELECT COUNT(*) c FROM pending_ops WHERE status='pending'").get().c,
    },
    soc: {
      high_users: db.prepare('SELECT COUNT(*) c FROM users WHERE risk_score>=80').get().c,
      events: db.prepare('SELECT e.*, u.username FROM risk_events e LEFT JOIN users u ON u.id=e.user_id ORDER BY e.id DESC LIMIT 15').all(),
    },
    big_txns: db.prepare(`SELECT t.*, uf.username from_name, ut.username to_name FROM transfers t
      LEFT JOIN users uf ON uf.id=t.from_id LEFT JOIN users ut ON ut.id=t.to_id
      WHERE t.amount_cents>=50000 ORDER BY t.id DESC LIMIT 15`).all(),
    new_users: db.prepare('SELECT id, account, username, avatar, role, created_at FROM users ORDER BY id DESC LIMIT 12').all(),
    system: {
      mem_mb: Math.round(process.memoryUsage().rss / 1048576),
      heap_mb: Math.round(process.memoryUsage().heapUsed / 1048576),
      uptime_sec: Math.round(process.uptime()),
      node: process.version,
      db_size: dbSize,
      backup_count: backups.length,
      backup_last: backups[0] ? { name: backups[0].name, mtime: backups[0].mtime, size: backups[0].size } : null,
    },
    storage: {
      uploads: dirSize(path.join(__dirname, '../../uploads')),
      db: dbSize,
      disk_total: (() => { try { const s = fs.statfsSync(path.join(__dirname, '../..')); return s.blocks * s.bsize; } catch { return 0; } })(), /* fix1298 真实磁盘总量 */
      disk_free: (() => { try { const s = fs.statfsSync(path.join(__dirname, '../..')); return s.bavail * s.bsize; } catch { return 0; } })(),
    },
    pools: {
      stock_pool_cents: market.setting('stock_pool_cents', 10000000000),
      lottery_pool_cents: Number(lotteryCfg.pool_cents) || 0,
    },
    subsidy: (() => {
      const r = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(discount_cents),0) s FROM transfers WHERE created_at>=? AND discount_cents>0').get(dayStart.getTime());
      const all = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(discount_cents),0) s FROM transfers WHERE discount_cents>0').get();
      return { today_count: r.c, today_cents: r.s, total_count: all.c, total_cents: all.s };
    })(),
    lives: db.prepare(`SELECT l.*, u.username host_name FROM live_rooms l LEFT JOIN users u ON u.id=l.host_id
      WHERE l.status='live' ORDER BY l.id DESC LIMIT 20`).all().map(r => ({ ...r, online: liveOnline(r.id) })),
    lottery: {
      next_draw_at: nextDrawAt(nowTs),
      today_tickets: todayTickets,
      today_sales_cents: todayTickets * lotPrice,
      pending_tickets: db.prepare("SELECT COUNT(*) c FROM lottery_tickets WHERE status='pending'").get().c,
    },
    logs: db.prepare(`SELECT l.*, u.username admin_name FROM admin_logs l LEFT JOIN users u ON u.id=l.admin_id
      ORDER BY l.id DESC LIMIT 15`).all(),
    admins,
    maintenance: (db.prepare("SELECT value FROM site_settings WHERE key='maintenance'").get() || {}).value === '1',
    server_time: { now: nowTs, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '', offset_min: -new Date().getTimezoneOffset() },
    float_config: { features: siteMap('float_features', FLOAT_FEATURES), island: siteMap('island_events', ISLAND_EVENTS) },
  });
});

/* ---------- 悬浮/岛全局开关（站长逐项开关，用户端实时生效） ---------- */
router.get('/float-config', adminAuth, (req, res) => {
  ok(res, { features: siteMap('float_features', FLOAT_FEATURES), island: siteMap('island_events', ISLAND_EVENTS) });
});
router.post('/float-config', adminAuth, (req, res) => {
  const b = req.body || {};
  const apply = (key, incoming, allKeys) => {
    if (!incoming || typeof incoming !== 'object') return null;
    const cur = siteMap(key, allKeys);
    Object.keys(incoming).forEach(k => { if (allKeys.includes(k)) cur[k] = !!incoming[k]; });
    db.prepare("INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(key, JSON.stringify(cur));
    return cur;
  };
  const features = apply('float_features', b.features, FLOAT_FEATURES);
  const island = apply('island_events', b.island, ISLAND_EVENTS);
  writeLog(req.admin.id, 'float_config', 'system', 0, { features: b.features || null, island: b.island || null }, req.ip);
  ok(res, {
    features: features || siteMap('float_features', FLOAT_FEATURES),
    island: island || siteMap('island_events', ISLAND_EVENTS),
  }, '已保存，用户端实时生效');
});

/* ---------- 黑名单快捷添加（按账号/ID 封禁，口径与 /users/:id/ban 一致） ---------- */
router.post('/blacklist-quick', adminAuth, (req, res) => {
  const { account, userId, reason } = req.body || {};
  const target = userId
    ? db.prepare('SELECT * FROM users WHERE id=?').get(Number(userId))
    : db.prepare('SELECT * FROM users WHERE account=?').get(String(account || '').trim());
  if (!target) return res.status(404).json({ code: 404, msg: '用户不存在' });
  if (isOwner(target) || !canActOnUser(req.admin, target)) return res.status(403).json({ code: 403, msg: '不能封禁站长或其他管理员' });
  db.prepare('UPDATE users SET status=?, banned_reason=?, banned_until=? WHERE id=?')
    .run('banned', String(reason || '后台悬浮窗快捷封禁').slice(0, 100), 0, target.id);
  writeLog(req.admin.id, 'ban_user', 'user', target.id, { reason: reason || '', via: 'float_blacklist' }, req.ip);
  ok(res, { banned: target.id, username: target.username }, '已封禁 ' + target.username);
});

module.exports = router;
