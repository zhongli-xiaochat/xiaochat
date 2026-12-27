/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.17.2 延迟专项后端：BFF 首屏聚合 / 游标分页 / ETag+LRU+Bloom / 图片自适应 /
// 后台延迟面板数据 / 视频 ABR 档位配置。挂载（server.js，仿 v1165/v1170）：
//   app.use('/api', require('./routes/v1172').userRouter);
//   app.use('/admin/api', require('./routes/v1172').adminRouter); // 须在主 admin 路由之前
//   app.use(require('./utils/latency1172').statsMiddleware);        // 全局统计（靠前挂）
// 口径：BFF 全部需登录、内部直查 DB/复用现有模块拼首屏；任一区块失败降级为 null
// 并记入 degraded[]，不整单 500；私有缓存按 userId 隔离、TTL 短（2-3 秒）。
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, requirePerm } = require('../middleware/admin-auth');
const L = require('../utils/latency1172');

const ok = (res, data) => res.json({ code: 0, ok: true, data });
const fail = (res, code, msg) => res.status(code).json({ code, msg });
const clampInt = L.clampInt;

/* 表存在性探测（负结果 30 秒后重探：相关模块后加载建表也能自动恢复） */
const _tableCache = new Map();
function tableExists(name) {
  const hit = _tableCache.get(name);
  if (hit && (hit.ok || Date.now() - hit.at < 30000)) return hit.ok;
  let exists = false;
  try { exists = !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name); } catch {}
  _tableCache.set(name, { ok: exists, at: Date.now() });
  return exists;
}

/* BFF 区块聚合器：逐块计时；失败 -> null + degraded；超时降级开启时，
 * 总耗时超 timeout_ms 后跳过后续次要区块（字段 null），核心区块不跳。 */
function aggregator() {
  const t0 = Date.now();
  const cfg = L.getConfig('timeout');
  const degraded = [], timings = {};
  return {
    run(name, fn, core) {
      if (!core && cfg.enabled && Date.now() - t0 > cfg.timeout_ms) {
        degraded.push(name + ':timeout-skip'); timings[name] = null; return null;
      }
      const s = Date.now();
      try {
        const v = fn();
        timings[name] = Date.now() - s;
        if (cfg.enabled && timings[name] > cfg.slow_threshold_ms) degraded.push(name + ':slow(' + timings[name] + 'ms)');
        return v;
      } catch (e) {
        timings[name] = Date.now() - s;
        degraded.push(name + ':' + String((e && e.message) || e).slice(0, 80));
        return null;
      }
    },
    finish(data) { return { ...data, degraded, timings_ms: timings, server_time: Date.now() }; },
  };
}

function sanitizeContent(m) {
  if (!m) return '';
  if (m.recalled) return '';
  if (m.type === 'flash' || m.type === 'capsule') return '';
  const c = String(m.content || '');
  if (c.startsWith('E2EE1:')) return '[加密消息]';
  return c.slice(0, 160);
}
function sanitizeMsg(m) {
  if (!m) return m;
  if (m.recalled) { m.content = ''; m.quote_snapshot = null; }
  else if (m.type === 'capsule' && Number(m.extra || 0) > Date.now()) m.content = '';
  else if (typeof m.content === 'string' && m.content.startsWith('E2EE1:')) m.content = '[加密消息]';
  if (m.type === 'flash') m.content = '';
  return m;
}

/* 会话列表（私聊+群合并，last_time 倒序）：home 首屏与游标分页共用。
 * 候选上限 1000 个会话（超出部分不进 BFF，完整列表仍走 /api/messages/conversations）。 */
function conversationsList(uid, limit, cursor) {
  const hasHidden = tableExists('msg_hidden');
  const hasClears = tableExists('chat_clears');
  const hiddenP = hasHidden ? " AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)" : '';
  const clearedP = hasClears ? " AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private' AND conv_id=(CASE WHEN m.from_id=? THEN m.to_id ELSE m.from_id END)),0)" : '';
  const pArgs = [uid, uid];
  if (hasHidden) pArgs.push(uid);
  if (hasClears) pArgs.push(uid, uid);
  const privates = db.prepare(`
    SELECT (CASE WHEN m.from_id=? THEN m.to_id ELSE m.from_id END) AS partner_id, MAX(m.id) AS last_id
    FROM messages m WHERE (m.from_id=? OR m.to_id=?)${hiddenP}${clearedP}
    GROUP BY partner_id ORDER BY last_id DESC LIMIT 1000`).all(uid, ...pArgs);
  const hiddenG = hasHidden ? " AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=mg.id)" : '';
  const clearedG = hasClears ? " AND mg.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='group' AND conv_id=g.id),0)" : '';
  const gArgs = [];
  if (hasHidden) gArgs.push(uid);
  if (hasClears) gArgs.push(uid);
  gArgs.push(uid);
  const groups = db.prepare(`
    SELECT g.id, g.name, g.avatar, MAX(mg.id) AS last_id
    FROM groups g JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=?
    LEFT JOIN messages_group mg ON mg.group_id=g.id${hiddenG}${clearedG}
    GROUP BY g.id HAVING last_id IS NOT NULL ORDER BY last_id DESC LIMIT 1000`)
    .all(uid, ...gArgs.slice(0, -1));
  // 未读：私聊按伙伴、群按 group_reads 位点
  const unreadP = {};
  for (const r of db.prepare('SELECT from_id, COUNT(*) c FROM messages WHERE to_id=? AND is_read=0 GROUP BY from_id').all(uid)) unreadP[r.from_id] = r.c;
  const unreadG = {};
  try {
    for (const r of db.prepare(`SELECT mg.group_id, COUNT(*) c FROM messages_group mg
      JOIN group_members gm ON gm.group_id=mg.group_id AND gm.user_id=?
      LEFT JOIN group_reads gr ON gr.user_id=? AND gr.group_id=mg.group_id
      WHERE mg.id > COALESCE(gr.last_read_id,0) AND mg.from_id != ? GROUP BY mg.group_id`).all(uid, uid, uid)) unreadG[r.group_id] = r.c;
  } catch {}
  const msgById = (table, ids) => {
    const map = {};
    if (!ids.length) return map;
    for (const m of db.prepare(`SELECT id, type, content, recalled, created_at FROM ${table} WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids)) map[m.id] = m;
    return map;
  };
  const pMsgs = msgById('messages', privates.map(p => p.last_id));
  const gMsgs = msgById('messages_group', groups.map(g => g.last_id));
  const peers = {};
  if (privates.length) {
    const ids = privates.map(p => p.partner_id);
    for (const u of db.prepare(`SELECT id, username, avatar, role, status FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids)) peers[u.id] = u;
  }
  let items = [
    ...privates.map(p => {
      const m = pMsgs[p.last_id], u = peers[p.partner_id];
      return { id: p.partner_id, kind: 'private', name: (u && u.username) || '(已注销)', avatar: (u && u.avatar) || '',
        peer_status: u ? u.status : 'missing', peer_deleted: (!u || u.status === 'deleted') ? 1 : 0,
        last_content: sanitizeContent(m), last_type: m ? m.type : '', last_time: m ? m.created_at : 0,
        unread: unreadP[p.partner_id] || 0 };
    }),
    ...groups.map(g => {
      const m = gMsgs[g.last_id];
      return { id: g.id, kind: 'group', name: g.name || '', avatar: g.avatar || '',
        last_content: sanitizeContent(m), last_type: m ? m.type : '', last_time: m ? m.created_at : 0,
        unread: unreadG[g.id] || 0 };
    }),
  ].filter(c => c.last_time);
  items.sort((a, b) => b.last_time - a.last_time || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.id - b.id));
  if (cursor && cursor.ts) {
    items = items.filter(c => c.last_time < cursor.ts
      || (c.last_time === cursor.ts && cursor.kind
        && (c.kind > cursor.kind || (c.kind === cursor.kind && c.id > cursor.id))));
  }
  const page = items.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = items.length > limit && last
    ? Buffer.from(JSON.stringify({ ts: last.last_time, kind: last.kind, id: last.id })).toString('base64url')
    : null;
  return { items: page, next_cursor: nextCursor, has_more: !!nextCursor };
}
function parseConvCursor(raw) {
  if (!raw) return null;
  if (/^\d+$/.test(String(raw))) return { ts: Number(raw) }; // 规格口径 after=ts（毫秒）
  try {
    const o = JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8'));
    if (o && Number(o.ts)) return { ts: Number(o.ts), kind: o.kind === 'group' ? 'group' : 'private', id: Number(o.id) || 0 };
  } catch {}
  return null;
}
function unreadSummary(uid) {
  const priv = db.prepare('SELECT COUNT(*) c FROM messages WHERE to_id=? AND is_read=0').get(uid).c;
  let grp = 0;
  try {
    grp = db.prepare(`SELECT COUNT(*) c FROM messages_group mg
      JOIN group_members gm ON gm.group_id=mg.group_id AND gm.user_id=?
      LEFT JOIN group_reads gr ON gr.user_id=? AND gr.group_id=mg.group_id
      WHERE mg.id > COALESCE(gr.last_read_id,0) AND mg.from_id != ?`).get(uid, uid, uid).c;
  } catch {}
  return { private: priv, group: grp, total: priv + grp };
}

const userRouter = express.Router();
const publicRouter = express.Router(); /* (v1.17.4) 公开端点（运营者信息），挂 extras 全局鉴权之前 */

/* ---------- 1) BFF 聚合 ---------- */
userRouter.get('/bff/home', auth, L.hotCacheMiddleware({ ttlMs: 500 }), (req, res) => {
  const uid = req.userId;
  const agg = aggregator();
  const convLimit = clampInt(req.query.conv_limit, 1, 30, 10);
  const user = agg.run('user', () => db.prepare(
    'SELECT id, account, username, avatar, signature, role, vip_level, vip_until, presence, last_active_at, created_at FROM users WHERE id=?').get(uid) || null, true);
  const wallet = agg.run('wallet', () => {
    const w = db.prepare('SELECT balance_cents FROM wallets WHERE user_id=?').get(uid);
    return { balance_cents: w ? w.balance_cents : 0 };
  });
  const unread = agg.run('unread', () => unreadSummary(uid), true);
  const conversations = agg.run('conversations', () => conversationsList(uid, convLimit, null).items, true);
  const announcement = agg.run('announcement', () => {
    const t = Date.now();
    const dismiss = tableExists('announcement_dismissals')
      ? ' AND NOT EXISTS (SELECT 1 FROM announcement_dismissals d WHERE d.announcement_id=announcements.id AND d.user_id=?)' : '';
    const args = dismiss ? [t, t, uid] : [t, t];
    const a = db.prepare(`SELECT id, content, image, pinned_top, created_at FROM announcements
      WHERE (starts_at=0 OR starts_at<=?) AND (ends_at=0 OR ends_at>=?)${dismiss} ORDER BY pinned_top DESC, id DESC LIMIT 1`).get(...args);
    const w = db.prepare("SELECT value FROM site_settings WHERE key='welcome_msg'").get();
    return { announcement: a || null, welcome: w ? w.value : '' };
  });
  const badges = agg.run('badges', () => ({
    friend_requests: db.prepare("SELECT COUNT(*) c FROM friend_requests WHERE to_id=? AND status='pending'").get(uid).c,
    friends: db.prepare('SELECT COUNT(*) c FROM friends WHERE user_id=?').get(uid).c,
    groups: db.prepare('SELECT COUNT(*) c FROM group_members WHERE user_id=?').get(uid).c,
  }));
  ok(res, agg.finish({ user, wallet, unread, conversations, announcement, badges }));
});

/* 股票榜单为全站公共数据：共享 LRU 8 秒（同 /api/stock/list 排序缓存口径），
 * 不进按用户隔离的私有缓存，避免每用户各算一遍全池报价。 */
const boardCache = new L.LRU(4, 8000);
function stockBoard(limit) {
  const hit = boardCache.get('board:' + limit);
  if (hit) return hit;
  const market = require('../utils/market');
  const quoted = market.STOCKS.map(s => market.quote(s));
  const pick = rows => rows.slice(0, limit).map(q => ({
    key: q.market + ':' + q.code, code: q.code, name: q.name, market: q.market, sector: q.sector,
    price_cents: q.price_cents, change_pct: q.change_pct, turnover_cents: q.turnover_cents, suspended: !!q.suspended,
  }));
  const board = {
    gainers: pick([...quoted].sort((a, b) => b.change_pct - a.change_pct)),
    losers: pick([...quoted].sort((a, b) => a.change_pct - b.change_pct)),
    hot: pick([...quoted].sort((a, b) => b.turnover_cents - a.turnover_cents)),
    pool_size: quoted.length, at: Date.now(),
  };
  boardCache.set('board:' + limit, board, 8000);
  return board;
}
userRouter.get('/bff/stock', auth, L.hotCacheMiddleware({ ttlMs: 500 }), (req, res) => {
  const uid = req.userId;
  const agg = aggregator();
  const limit = clampInt(req.query.limit, 5, 20, 10);
  const indices = agg.run('indices', () => require('../utils/market').indices(), true);
  const board = agg.run('board', () => stockBoard(limit), true);
  const holdings = agg.run('holdings', () => {
    const market = require('../utils/market');
    const acc = db.prepare('SELECT * FROM stock_accounts WHERE user_id=?').get(uid);
    if (!acc) return { has_account: false, cash_cents: 0, debt_cents: 0, equity_cents: 0, floating_pnl_cents: 0, items: [] };
    let floating = 0, occupied = 0;
    const items = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND shares>0').all(uid).map(h => {
      const st = market.byCode[h.code_key];
      const q = st ? market.quote(st) : null;
      const price = q ? q.price_cents : 0;
      const pnl = (price - h.avg_cost_cents) * h.shares;
      floating += pnl; occupied += h.margin_cents || 0;
      return { code_key: h.code_key, name: st ? st.name : h.code_key, shares: h.shares, leverage: h.leverage,
        avg_cost_cents: h.avg_cost_cents, price_cents: price, change_pct: q ? q.change_pct : 0,
        value_cents: price * h.shares, pnl_cents: pnl, margin_cents: h.margin_cents || 0 };
    }).sort((a, b) => b.value_cents - a.value_cents);
    let margin = null;
    try { margin = require('../utils/stock-trade').marginSummary(uid); } catch {}
    return { has_account: true, cash_cents: acc.cash_cents, debt_cents: acc.debt_cents || 0,
      frozen: acc.frozen ? 1 : 0, floating_pnl_cents: floating, occupied_cents: occupied,
      equity_cents: margin ? margin.equity_cents : acc.cash_cents + occupied + floating - (acc.debt_cents || 0),
      margin, items: items.slice(0, 20), holdings_count: items.length };
  }, true);
  const watch = agg.run('watch', () => {
    if (!tableExists('stock_watch')) return [];
    const market = require('../utils/market');
    return db.prepare('SELECT stock_key FROM stock_watch WHERE user_id=? ORDER BY created_at LIMIT 20').all(uid)
      .map(r => { const st = market.byCode[r.stock_key]; if (!st) return null;
        const q = market.quote(st);
        return { key: r.stock_key, code: q.code, name: q.name, price_cents: q.price_cents, change_pct: q.change_pct }; })
      .filter(Boolean);
  });
  ok(res, agg.finish({ indices, board, holdings, watch,
    tick_map: L.STOCK_TICK_FIELD_MAP, tick_state_map: L.STOCK_TICK_STATE_MAP, tick_big_map: L.STOCK_TICK_BIG_MAP,
    tick_note: 'WS stock:tick 紧凑短键对照表（短键 -> 长字段）；s 为 state_code，g 为 big_code，u=1 停牌' }));
});

userRouter.get('/bff/lottery', auth, L.hotCacheMiddleware({ ttlMs: 500 }), (req, res) => {
  const uid = req.userId;
  const agg = aggregator();
  const config = agg.run('config', () => {
    let saved = {};
    try { const r = db.prepare("SELECT value FROM site_settings WHERE key='lottery_cfg'").get(); if (r && r.value) saved = JSON.parse(r.value); } catch {}
    return { enabled: saved.enabled != null ? !!saved.enabled : true,
      price_cents: saved.price_cents || 200, daily_limit: saved.daily_limit || 50,
      pool_cents: saved.pool_cents || 100000000, margin_max_cents: saved.margin_max_cents || 10000000,
      draw_delay_sec: 60 };
  }, true);
  const latest = agg.run('latest_draws', () => {
    if (!tableExists('lottery_draws') && !tableExists('lottery_tickets')) throw new Error('lottery tables not ready');
    const out = {};
    if (tableExists('lottery_draws')) {
      for (const type of ['daletou', 'shuangseqiu', 'guaguale']) {
        const r = db.prepare('SELECT type, period, numbers, drawn_at FROM lottery_draws WHERE type=? ORDER BY id DESC LIMIT 1').get(type);
        if (r) out[type] = { ...r, numbers: safeJson(r.numbers) };
      }
    }
    let recent = [];
    if (tableExists('lottery_tickets')) {
      // 公示以 lottery_draws 为准（一期一行统一开奖号），不再逐票列 win_numbers 造成同期多组号
      recent = tableExists('lottery_draws') ? db.prepare(`SELECT type, period, numbers, drawn_at FROM lottery_draws
        WHERE type IN ('daletou','shuangseqiu') AND period NOT LIKE '%#%'
        ORDER BY drawn_at DESC, id DESC LIMIT 6`).all().map(d => ({ ...d, numbers: safeJson(d.numbers) })) : [];
      for (const d of recent) if (!out[d.type]) out[d.type] = d;
    }
    return { by_type: out, recent };
  }, true);
  const margin = agg.run('margin', () => {
    if (!tableExists('lottery_margin_accounts')) throw new Error('lottery margin table not ready');
    const a = db.prepare('SELECT balance_cents, updated_at FROM lottery_margin_accounts WHERE user_id=?').get(uid);
    return { balance_cents: a ? a.balance_cents : 0, updated_at: a ? a.updated_at : 0 };
  }, true);
  const mine = agg.run('mine', () => {
    if (!tableExists('lottery_tickets')) throw new Error('lottery tables not ready');
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    return {
      pending: db.prepare("SELECT COUNT(*) c FROM lottery_tickets WHERE user_id=? AND status='pending'").get(uid).c,
      today_bought: db.prepare('SELECT COUNT(*) c FROM lottery_tickets WHERE user_id=? AND created_at>=?').get(uid, dayStart.getTime()).c,
      total: db.prepare('SELECT COUNT(*) c FROM lottery_tickets WHERE user_id=?').get(uid).c,
      recent: db.prepare('SELECT id, type, numbers, period, status, tier, prize_cents, tax_cents, created_at, draw_at, drawn_at, win_numbers FROM lottery_tickets WHERE user_id=? ORDER BY id DESC LIMIT 5').all(uid)
        .map(t => ({ ...t, numbers: safeJson(t.numbers), win_numbers: t.win_numbers ? safeJson(t.win_numbers) : null })),
    };
  });
  const bigwins = agg.run('bigwins', () => tableExists('lottery_bigwins')
    ? db.prepare('SELECT nickname, avatar, type, tier, prize_cents, created_at FROM lottery_bigwins ORDER BY id DESC LIMIT 5').all() : []);
  ok(res, agg.finish({ config, latest_draws: latest, margin, mine, bigwins }));
});
function safeJson(s) { try { return JSON.parse(s || '{}'); } catch { return {}; } }

/* ---------- 2) 游标分页 ---------- */
/* GET /api/bff/messages?after=seq&limit=&peer_id=|group_id=
 * 带 peer_id/group_id：会话内 seq 增量（同现有 sync 口径，不标已读）；
 * 不带：全量增量流（我的私聊+所在群），游标为消息 id（seq 为会话内序号，
 * 跨会话不可比，故全量流以 id 为游标并在响应标注 cursor_kind）。
 * 返回 next_cursor + has_more；after 传上次 next_cursor 续拉。 */
userRouter.get('/bff/messages', auth, L.etagMiddleware(), (req, res) => {
  const uid = req.userId;
  const after = clampInt(req.query.after, 0, Number.MAX_SAFE_INTEGER, 0);
  const limit = clampInt(req.query.limit, 1, 200, 50);
  const peer = Number(req.query.peer_id) || 0;
  const gid = Number(req.query.group_id) || 0;
  const hasHidden = tableExists('msg_hidden');
  const hasClears = tableExists('chat_clears');
  try {
    if (peer) {
      const hidden = hasHidden ? " AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)" : '';
      const cleared = hasClears ? " AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private' AND conv_id=?),0)" : '';
      const args = [uid, peer, peer, uid, after];
      if (hasHidden) args.push(uid);
      if (hasClears) args.push(uid, peer);
      args.push(limit + 1);
      const rows = db.prepare(`SELECT m.id, m.from_id, m.to_id, m.type, m.content, m.file_name, m.file_size,
          m.is_read, m.recalled, m.quote_id, m.created_at, m.seq FROM messages m
        WHERE ((m.from_id=? AND m.to_id=?) OR (m.from_id=? AND m.to_id=?)) AND m.seq>?${hidden}${cleared}
        ORDER BY m.seq ASC LIMIT ?`).all(...args);
      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit).map(m => sanitizeMsg({ ...m, kind: 'private', conv_id: peer }));
      return ok(res, { items, next_cursor: items.length ? items[items.length - 1].seq : after, has_more: hasMore, cursor_kind: 'seq' });
    }
    if (gid) {
      const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, uid);
      if (!member) return fail(res, 403, '不在群内');
      const hidden = hasHidden ? " AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=mg.id)" : '';
      const cleared = hasClears ? " AND mg.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='group' AND conv_id=?),0)" : '';
      const args = [gid, after];
      if (hasHidden) args.push(uid);
      if (hasClears) args.push(uid, gid);
      args.push(limit + 1);
      const rows = db.prepare(`SELECT mg.id, mg.group_id, mg.from_id, mg.type, mg.content, mg.file_name, mg.file_size,
          mg.mentions, mg.recalled, mg.quote_id, mg.created_at, mg.seq, u.username, u.avatar
        FROM messages_group mg LEFT JOIN users u ON u.id=mg.from_id
        WHERE mg.group_id=? AND mg.seq>?${hidden}${cleared} ORDER BY mg.seq ASC LIMIT ?`).all(...args);
      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit).map(m => sanitizeMsg({ ...m, kind: 'group', conv_id: gid }));
      return ok(res, { items, next_cursor: items.length ? items[items.length - 1].seq : after, has_more: hasMore, cursor_kind: 'seq' });
    }
    const rows = db.prepare(`
      SELECT id, 'private' AS kind, (CASE WHEN from_id=? THEN to_id ELSE from_id END) AS conv_id,
        from_id, to_id, NULL AS group_id, type, content, recalled, created_at, seq
      FROM messages WHERE (from_id=? OR to_id=?) AND id>?
      UNION ALL
      SELECT mg.id, 'group' AS kind, mg.group_id AS conv_id, mg.from_id, NULL AS to_id, mg.group_id,
        mg.type, mg.content, mg.recalled, mg.created_at, mg.seq
      FROM messages_group mg JOIN group_members gm ON gm.group_id=mg.group_id AND gm.user_id=?
      WHERE mg.id>?
      ORDER BY id ASC LIMIT ?`).all(uid, uid, uid, after, uid, after, limit + 1);
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map(m => sanitizeMsg(m));
    return ok(res, { items, next_cursor: items.length ? items[items.length - 1].id : after, has_more: hasMore, cursor_kind: 'id' });
  } catch (e) {
    return ok(res, { items: [], next_cursor: after, has_more: false, degraded: ['messages:' + String(e.message || e).slice(0, 80)] });
  }
});

/* GET /api/bff/conversations?after=ts&limit=  after 可传毫秒时间戳或上次 next_cursor */
userRouter.get('/bff/conversations', auth, L.etagMiddleware(), (req, res) => {
  const limit = clampInt(req.query.limit, 1, 100, 30);
  try {
    const r = conversationsList(req.userId, limit, parseConvCursor(req.query.after));
    return ok(res, { items: r.items, next_cursor: r.next_cursor, has_more: r.has_more, cursor_kind: 'ts' });
  } catch (e) {
    return ok(res, { items: [], next_cursor: null, has_more: false, degraded: ['conversations:' + String(e.message || e).slice(0, 80)] });
  }
});

/* ---------- 4) 图片自适应 ---------- */
const UPLOADS_DIR = path.join(__dirname, '../../uploads');
const IMG_CACHE_DIR = path.join(__dirname, '../../data/img-cache');
const IMG_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif']);
let ffmpegOk = process.env.XC_NO_FFMPEG ? false : null;
if (ffmpegOk === null) execFile('ffmpeg', ['-version'], err => { ffmpegOk = !err; });
const imgInFlight = new Map(); // cacheKey -> Promise<cachePath|null>

/* 图片鉴权与 /uploads 同口径，不开后门：uploads_public=1 放行；
 * 否则 Bearer 登录令牌或 xc_media 媒体 Cookie 任一有效。
 * 注：xc_media 的 Path=/uploads，浏览器 <img> 请求 /api/img 不会带它，
 * 前端须 fetch 带 Authorization 取 blob（或后续统一调整 Cookie Path）。 */
function imgAuth(req, res, next) {
  try { const uid = require('../utils/media').cookieValid(req); if (uid) { req.imgUid = uid; return next(); } } catch {}
  return auth(req, res, () => { req.imgUid = req.userId; next(); });
}
function serveFile(req, res, filePath, contentType, etag, fallback) {
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
  if (fallback) res.setHeader('X-Img-Fallback', fallback);
  if (L.ifNoneMatchHit(req, etag)) return res.status(304).end();
  let size = 0;
  try { size = fs.statSync(filePath).size; } catch {}
  res.setHeader('Content-Type', contentType);
  if (size) res.setHeader('Content-Length', String(size));
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => { if (!res.headersSent) fail(res, 404, '图片不存在'); else res.destroy(); });
  stream.pipe(res);
}
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.avif': 'image/avif' };

userRouter.get('/img', imgAuth, async (req, res) => {
  let src = String(req.query.src || '');
  try { src = decodeURIComponent(src); } catch {}
  src = src.split('?')[0];
  if (!src.startsWith('/uploads/') || src.includes('\\') || src.includes('\0')) {
    return fail(res, 400, 'src 必须是 /uploads/ 下的图片路径');
  }
  try { const r = require('../utils/album-privacy').canViewPhotoUrl(req.imgUid || req.userId || 0, src);
    if (r === false) return fail(res, 403, '该相册未对你开放'); } catch {}
  const ext = path.extname(src).toLowerCase();
  if (!IMG_EXTS.has(ext)) return fail(res, 400, '只允许图片文件（jpg/png/webp/gif/bmp/avif）');
  const w = clampInt(req.query.w, 64, 1600, 360);
  const q = clampInt(req.query.q, 40, 90, 70);
  let f = String(req.query.f || 'webp').toLowerCase();
  if (!['webp', 'jpg', 'jpeg', 'png'].includes(f)) f = 'webp';
  if (f === 'jpeg') f = 'jpg';
  // 防路径穿越：归一化后必须仍在 uploads 内（含符号链接真实路径）
  const abs = path.resolve(UPLOADS_DIR, '.' + src.slice('/uploads'.length));
  if (!abs.startsWith(path.resolve(UPLOADS_DIR) + path.sep)) return fail(res, 400, '路径不合法');
  const missKey = 'img:' + src;
  if (L.isKnownMissing(missKey)) {
    res.setHeader('X-Cache', 'NEGATIVE');
    return fail(res, 404, '图片不存在');
  }
  let stat;
  try {
    stat = fs.statSync(abs);
    if (!stat.isFile()) throw new Error('not file');
    const real = fs.realpathSync(abs);
    if (!real.startsWith(fs.realpathSync(UPLOADS_DIR) + path.sep)) return fail(res, 400, '路径不合法');
  } catch {
    L.markMissing(missKey); // Bloom+负缓存防穿透：30 秒内同缺失路径不再打文件系统
    return fail(res, 404, '图片不存在');
  }
  L.clearMissing(missKey);
  const origEtag = '"' + crypto.createHash('sha1').update(src + '|' + stat.mtimeMs + '|' + stat.size).digest('hex') + '"';
  if (ffmpegOk === false) return serveFile(req, res, abs, MIME[ext] || 'application/octet-stream', origEtag, 'no-ffmpeg');
  const cacheKey = crypto.createHash('sha1')
    .update([src, stat.mtimeMs, stat.size, w, q, f].join('|')).digest('hex');
  const cachePath = path.join(IMG_CACHE_DIR, cacheKey + '.' + f);
  const cacheEtag = '"' + cacheKey + '"';
  if (fs.existsSync(cachePath)) {
    res.setHeader('X-Cache', 'HIT');
    return serveFile(req, res, cachePath, MIME['.' + f], cacheEtag);
  }
  try {
    if (!imgInFlight.has(cacheKey)) {
      imgInFlight.set(cacheKey, (async () => {
        fs.mkdirSync(IMG_CACHE_DIR, { recursive: true });
        const tmp = path.join(IMG_CACHE_DIR, cacheKey + '.tmp' + process.pid + '.' + f); // 须带扩展名，ffmpeg 靠它判定输出格式
        const args = ['-y', '-loglevel', 'error', '-i', abs, '-frames:v', '1',
          '-vf', `scale='min(${w},iw)':-2`];
        if (f === 'webp') args.push('-c:v', 'libwebp', '-quality', String(q));
        else if (f === 'jpg') args.push('-q:v', String(Math.round(2 + (90 - q) / 50 * 13)));
        else args.push('-compression_level', '6');
        args.push(tmp);
        await new Promise((resolve, reject) => {
          execFile('ffmpeg', args, { timeout: 15000 }, err => err ? reject(err) : resolve());
        });
        fs.renameSync(tmp, cachePath);
        return cachePath;
      })().finally(() => imgInFlight.delete(cacheKey)));
    }
    await imgInFlight.get(cacheKey);
    res.setHeader('X-Cache', 'MISS');
    return serveFile(req, res, cachePath, MIME['.' + f], cacheEtag);
  } catch {
    // 无 ffmpeg/转码失败：回原图，不假装已转码
    return serveFile(req, res, abs, MIME[ext] || 'application/octet-stream', origEtag, 'transcode-failed');
  }
});

/* ---------- 5) 页面请求数上报（前端每页打开发一次） ---------- */
userRouter.post('/perf/page-report', auth, (req, res) => {
  const b = req.body || {};
  const list = Array.isArray(b.pages) ? b.pages.slice(0, 20) : [b];
  const recorded = list.map(p => L.recordPageReport(p));
  ok(res, { recorded });
});

/* ---------- 6) 视频 ABR 档位（用户读 / 后台写） ---------- */
userRouter.get('/video/abr', auth, L.etagMiddleware(), (req, res) => {
  ok(res, L.getConfig('abr'));
});

/* (v1.17.4 信任件) 运营者信息：公开只读，站长在后台「站点设置」填写（site_settings operator_*），未填返回空由前端占位提示 */
publicRouter.get('/site-info', (req, res) => {
  const get = k => { try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? String(r.value || '') : ''; } catch { return ''; } };
  ok(res, { site_name: get('site_name') || '小聊', operator_name: get('operator_name'),
    operator_contact: get('operator_contact'), operator_icp: get('operator_icp'), operator_note: get('operator_note') });
});

const adminRouter = express.Router();
adminRouter.use(['/latency','/video/abr'], adminAuth); // 只拦本模块路径，不能吞 /admin/api/login 等后续路由
adminRouter.use(['/latency','/video/abr'], requirePerm('system'));
function adminLog(req, action, detail) {
  try {
    db.prepare('INSERT INTO admin_logs(admin_id, action, target_type, target_id, detail, ip, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(req.admin.id, action, 'latency1172', 0, String(detail || '').slice(0, 300), req.ip || '', Date.now());
  } catch {}
}
adminRouter.get('/latency/dashboard', (req, res) => ok(res, L.dashboard()));
/* (v1.17.4) 后台延迟看板配置接口（此前前端调 /config 而后端只有 rate-limit/timeout 分开的路由 → 404）：
   鉴权同本模块 adminAuth+system 权限；读写同一份持久化配置，保存热生效（statsMiddleware/BFF 降级即时读新值） */
adminRouter.get('/latency/config', (req, res) => ok(res, L.latencyConfigOut()));
adminRouter.post('/latency/config', (req, res) => {
  const saved = L.setLatencyConfig(req.body || {}, req.admin.id);
  adminLog(req, 'latency_config', JSON.stringify(saved));
  ok(res, saved);
});
adminRouter.get('/latency/rate-limit', (req, res) => ok(res, L.getConfig('rate_limit')));
adminRouter.post('/latency/rate-limit', (req, res) => {
  const saved = L.setConfig('rate_limit', L.sanitizeRateLimit(req.body, L.getConfig('rate_limit')), req.admin.id);
  adminLog(req, 'latency_rate_limit', JSON.stringify(saved));
  ok(res, saved);
});
adminRouter.get(['/latency/timeout', '/latency/degrade'], (req, res) => ok(res, L.getConfig('timeout')));
adminRouter.post(['/latency/timeout', '/latency/degrade'], (req, res) => {
  const saved = L.setConfig('timeout', L.sanitizeTimeout(req.body, L.getConfig('timeout')), req.admin.id);
  adminLog(req, 'latency_timeout', JSON.stringify(saved));
  ok(res, saved);
});
adminRouter.get(['/video/abr', '/latency/video-abr'], (req, res) => ok(res, L.getConfig('abr')));
adminRouter.post(['/video/abr', '/latency/video-abr'], (req, res) => {
  const saved = L.setConfig('abr', L.sanitizeAbr(req.body, L.getConfig('abr')), req.admin.id);
  adminLog(req, 'latency_abr', JSON.stringify(saved.levels.map(l => l.name)));
  ok(res, saved);
});

module.exports = { userRouter, adminRouter, publicRouter, conversationsList, parseConvCursor, stockBoard };
