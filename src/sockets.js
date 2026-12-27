/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const jwt = require('jsonwebtoken');
const db = require('./db');
function sanitizeForViewer(m, viewerId){ if(!m) return m; const c={...m}; if(c.recalled){c.content='';c.quote_snapshot=null;} else if(c.type==='capsule' && Number(c.extra||0)>Date.now() && c.from_id!==viewerId) c.content=''; else if(typeof c.content==='string' && c.content.startsWith('E2EE1:') && c.from_id!==viewerId) c.content='[加密消息]'; if(c.type==='flash') c.content=''; return c; }
const { JWT_SECRET } = require('./middleware/auth');
const { onlineMap } = require('./utils/online');
const V = require('./utils/validate'); // (v1.16.0·①)

function getUser(uid) {
  return db.prepare('SELECT id, username, avatar, role FROM users WHERE id=?').get(uid);
}

// 发消息限流：每用户滑动窗口（60 条/分钟 + 5 条/秒突发），防刷屏刷爆小服务器
const msgWindows = new Map();
const { hitSensitive, violationNotice } = require('./utils/words');
const sec24 = require('./utils/sec24');
const { resolveFromParts } = require('./utils/realip'); // (26) 告警/风控记录用解析后的真实 IP
// 在线期间被封禁也要立即生效：发送时抽查账号状态（10 秒缓存）
const statusCache = new Map();
function statusOk(uid) {
  const c = statusCache.get(uid);
  if (c && Date.now() - c.at < 10000) return c.ok;
  const u = db.prepare('SELECT status FROM users WHERE id=?').get(uid);
  const ok = !!u && u.status === 'active';
  statusCache.set(uid, { at: Date.now(), ok });
  return ok;
}
function rateOk(uid) {
  const now = Date.now();
  const arr = (msgWindows.get(uid) || []).filter(t => now - t < 60000);
  const lastSec = arr.filter(t => now - t < 1000).length;
  if (arr.length >= 60 || lastSec >= 5) { msgWindows.set(uid, arr); return false; }
  arr.push(now);
  msgWindows.set(uid, arr);
  return true;
}

const connsByUser = new Map();
/* (v1.16.0·①生命周期) 限流/状态缓存定期清扫：旧版 msgWindows/statusCache 只增不删，
   长期运行按历史用户数无限增长（内存泄漏）。 */
setInterval(() => {
  const now = Date.now();
  for (const [uid, arr] of msgWindows) {
    const keep = arr.filter(t => now - t < 60000);
    if (keep.length) msgWindows.set(uid, keep); else msgWindows.delete(uid);
  }
  for (const [uid, c] of statusCache) if (now - c.at > 60000) statusCache.delete(uid);
}, 60000).unref();
/* (v1.16.0·①) 信令/中继类事件的轻量限流（每 socket 滑动窗口），防 typing/draw/loc/call 刷屏放大 */
function relayRateOk(socket, key, maxPerMin) {
  const now = Date.now();
  socket._relayWin = socket._relayWin || {};
  const arr = (socket._relayWin[key] || []).filter(t => now - t < 60000);
  if (arr.length >= maxPerMin) { socket._relayWin[key] = arr; return false; }
  arr.push(now); socket._relayWin[key] = arr; return true;
}
const payloadTooBig = (data, cap) => { try { return JSON.stringify(data || {}).length > cap; } catch { return true; } };
/* (v1.16.1·③) 文本消息落库前剥 C0/C1 控制符与零宽/双向控制符（保留换行/制表）：
   旧版只用 cleanText 判空、原文照存，控制符/双向覆写可进库并在各端渲染层作怪。 */
const stripCtlText = s => String(s || '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
  .replace(/[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g, '');
/* (v1.16.1·③) 通话信令形状校验：畸形 SDP/ICE 直接丢弃，不转发给对端让其 RTC 抛错 */
function validSdp(sdp) {
  return !!sdp && typeof sdp === 'object' && !Array.isArray(sdp)
    && (sdp.type === 'offer' || sdp.type === 'answer')
    && typeof sdp.sdp === 'string' && sdp.sdp.length >= 10 && sdp.sdp.length <= 60000
    && sdp.sdp.startsWith('v=0');
}
function validIce(c) {
  if (c === null) return true; // end-of-candidates
  return !!c && typeof c === 'object' && !Array.isArray(c)
    && typeof c.candidate === 'string' && c.candidate.length <= 1000
    && (c.sdpMid == null || (typeof c.sdpMid === 'string' && c.sdpMid.length <= 64))
    && (c.sdpMLineIndex == null || (Number.isInteger(c.sdpMLineIndex) && c.sdpMLineIndex >= 0 && c.sdpMLineIndex <= 32));
}
/* (v1.16.1·③) 通话会话注册表：旧版信令裸转发——任何人可给任何人发 sdp/ice/hangup
   伪造挂断、对方离线/忙线主叫无限响铃、通话中一方断线另一方永远挂着、重复 invite
   覆盖对端状态。现以会话为准：invite 建会话（忙线/离线立即回告）、accept/reject/
   hangup/sdp/ice/hold/resume/restart 必须命中会话且方向正确、断线通知对端、
   响铃 50 秒服务端兜底过期。callSessions: uid -> sess（双方各一份指向同一对象）。 */
const callSessions = new Map();
let callSeq = 0;
/* 通话邀请防骚扰：按主叫（跨 socket/多端合并）限速 + 同对限速 + 被拒冷却。
   被拒冷却阶梯：第 1 次拒绝不冷却（防误拒后无法回拨），10 分钟内第 2 次
   拒绝冷却 60 秒、第 3 次起冷却 5 分钟，同对反复响铃骚扰被截断。 */
const callInviteWin = new Map(); // uid -> [ts]
const callPairWin = new Map(); // 'caller>callee' -> [ts]
const callRejectState = new Map(); // 'caller>callee' -> {count,last,until}
function callInviteRateOk(uid, to) {
  const now = Date.now();
  const prune = (map, key, max) => {
    const arr = (map.get(key) || []).filter(t => now - t < 60000);
    if (arr.length >= max) { map.set(key, arr); return false; }
    arr.push(now); map.set(key, arr); return true;
  };
  if (!prune(callInviteWin, uid, 10)) return false; // 主叫 10 次/分钟
  if (!prune(callPairWin, uid + '>' + to, 6)) return false; // 同对 6 次/分钟
  return true;
}
function callRejectCooldownLeft(uid, to) {
  const st = callRejectState.get(uid + '>' + to);
  return st && st.until > Date.now() ? Math.ceil((st.until - Date.now()) / 1000) : 0;
}
function recordCallReject(caller, callee) {
  const now = Date.now(), key = caller + '>' + callee;
  let st = callRejectState.get(key);
  if (!st || now - st.last > 10 * 60000) st = { count: 0, last: 0, until: 0 };
  st.count++; st.last = now;
  st.until = st.count >= 3 ? now + 5 * 60000 : st.count === 2 ? now + 60000 : 0;
  callRejectState.set(key, st);
}
function callPeerOf(sess, uid) { return sess.a === uid ? sess.b : sess.a; }
function dropCallSession(sess) {
  if (callSessions.get(sess.a) === sess) callSessions.delete(sess.a);
  if (callSessions.get(sess.b) === sess) callSessions.delete(sess.b);
}
setInterval(() => {
  const now = Date.now();
  for (const sess of new Set(callSessions.values())) {
    if (sess.state === 'ringing' && now - sess.at > 50000) {
      dropCallSession(sess);
      sess.notify(sess.a, 'call:hangup', { from: sess.b, reason: 'timeout' });
      sess.notify(sess.b, 'call:cancel', { from: sess.a, reason: 'timeout' });
    } else if (now - sess.at > 6 * 3600000) dropCallSession(sess); // 异常残留兜底
  }
  for (const [k, arr] of callInviteWin) { const keep = arr.filter(t => now - t < 60000); if (keep.length) callInviteWin.set(k, keep); else callInviteWin.delete(k); }
  for (const [k, arr] of callPairWin) { const keep = arr.filter(t => now - t < 60000); if (keep.length) callPairWin.set(k, keep); else callPairWin.delete(k); }
  for (const [k, st] of callRejectState) if (st.until < now && now - st.last > 10 * 60000) callRejectState.delete(k);
}, 15000).unref();
/* (v1.16.0·①) extra 归一化：胶囊解锁时间必须是 1 分钟后至 10 年内的整数时间戳
   （旧版 Infinity/万年戳永久锁死、对象变 '[object Object]'）；其余类型只留短文本。返回 null=拒绝。 */

/* fix1288 存储型 XSS 根治：location/contact/file 内容结构化校验后重写落库，
   经纬度数值化限范围、userId 整数、文件只许 /uploads/ 前缀 */
function sanitizeCardContent(type, content) {
  if (type === 'location') {
    let p; try { p = JSON.parse(content); } catch { return null; }
    const lat = Number(p && p.lat), lng = Number(p && p.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return JSON.stringify({ lat: lat.toFixed(6), lng: lng.toFixed(6), name: String((p && p.name) || '我的位置').slice(0, 60) });
  }
  if (type === 'contact') {
    let p; try { p = JSON.parse(content); } catch { return null; }
    const userId = Number(p && p.userId);
    if (!Number.isInteger(userId) || userId <= 0) return null;
    return JSON.stringify({ userId, username: String((p && p.username) || '').slice(0, 40),
      avatar: /^\/uploads\//.test(String((p && p.avatar) || '')) ? String(p.avatar).slice(0, 300) : '',
      account: String((p && p.account) || '').slice(0, 40) });
  }
  if (type === 'file') return /^\/uploads\/[A-Za-z0-9._\/-]+$/.test(String(content || '')) && !String(content).includes('..') ? content : null;
  if (['image','video','audio'].includes(type)) return /^\/uploads\//.test(String(content || '')) ? content : null;
  return content;
}

function normalizeExtra(type, extra) {
  if (type === 'capsule') {
    const t = V.strictInt(extra);
    if (t === null || t < Date.now() + 60000 || t > Date.now() + 10 * 365 * 86400000) return null;
    return String(t);
  }
  return typeof extra === 'string' ? extra.slice(0, 1000) : '';
}
function initSocket(io) {
  require('./utils/io').setIo(io);
  io.use((socket, next) => {
    // 局域网聊天：免登录，凭密钥进房间（密钥只在内存里哈希成房间名，不落库）
    const lanKey = String((socket.handshake.auth && socket.handshake.auth.lanKey) || '');
    if (lanKey) {
      if (lanKey.length < 6 || lanKey.length > 64) return next(new Error('密钥长度不对（至少 6 位）')); // (v1.15.2) 短密钥可枚举
      const crypto = require('crypto');
      socket.lan = {
        room: 'lan:' + crypto.createHash('sha256').update('xiaochat-lan:' + lanKey).digest('hex').slice(0, 32),
        name: V.cleanText(socket.handshake.auth.lanName, 20) || '游客',
        gid: 'g' + crypto.randomBytes(4).toString('hex'),
      };
      return next();
    }
    // (R1) 一次性 ticket 优先：前端连 WS 前用 access token 换 60 秒 ticket，长期令牌不进握手
    const ticket = String((socket.handshake.auth && socket.handshake.auth.ticket) || '');
    if (ticket) {
      const tuid = require('./utils/tokens').consumeWsTicket(ticket);
      if (!tuid) return next(new Error('ticket 无效或已过期'));
      const tu = db.prepare('SELECT id, status FROM users WHERE id=?').get(tuid);
      if (!tu || tu.status !== 'active') return next(new Error('账号不可用'));
      socket.uid = tu.id;
      return next();
    }
    try {
      const payload = jwt.verify(socket.handshake.auth.token || '', JWT_SECRET, { algorithms: ['HS256'] });
      if (payload.vault || payload.purpose || (payload.aud && payload.aud !== 'xiaochat-user')) return next(new Error('鉴权失败')); // (v1.15.2)
      const user = db.prepare('SELECT id, status, token_version FROM users WHERE id=?').get(payload.uid);
      if (!user || user.status !== 'active') return next(new Error('账号不可用'));
      // 令牌版本校验：改密/管理员重置/强制下线/注销都会 bump token_version，旧令牌不许再连 socket（REST 侧早有此校验，socket 侧补齐）
      if ((payload.tv || 0) !== (user.token_version || 0)) return next(new Error('登录已失效，请重新登录'));
      socket.uid = user.id;
      next();
    } catch (e) {
      next(new Error('鉴权失败'));
    }
  });

  io.on('connection', socket => {
    socket.on('perf:ping', (d, ack) => { if (!relayRateOk(socket, 'perfping', 120)) return; if (typeof ack === 'function') ack({ t: Date.now(), c: d && d.c }); }); // v1.17.1 WS往返测速立即回
    if (!socket.lan) { try { require('./utils/stock-live').attach(socket); } catch {} } // (v1.16.5) 虚拟股票实时 tick 订阅
    // ---- 局域网访客连接：只开放房间聊天与通话信令 ----
    if (socket.lan) {
      const { room, name, gid } = socket.lan;
      socket.join(room);
      const members = () => {
        const set = io.sockets.adapter.rooms.get(room);
        return set ? set.size : 0;
      };
      io.to(room).emit('lan:system', { text: `👋 ${name} 进入了房间（当前 ${members()} 人）` });
      socket.emit('lan:joined', { name, gid, count: members() });
      socket.on('lan:send', (data) => {
        if (!relayRateOk(socket, 'lan', 60)) return; // (v1.16.0·①) 局域网消息限流，旧版可无限刷 2MB 图广播全房
        const type = ['text', 'image', 'audio'].includes(data && data.type) ? data.type : 'text';
        const content = typeof (data && data.content) === 'string' ? data.content.slice(0, type === 'text' ? 2000 : 2000000) : '';
        if (!content || (type === 'text' && !V.cleanText(content, 2000))) return;
        if (hitSensitive(content.slice(0, 2000))) { socket.emit('lan:system', { text: violationNotice() }); return; }
        io.to(room).emit('lan:msg', { gid, name, type, content, fileName: String((data && data.fileName) || '').slice(0, 100), at: Date.now() });
      });
      const lanRelay = (ev) => socket.on(ev, (data) => {
        if (!relayRateOk(socket, 'lancall', 300) || payloadTooBig(data, 65536)) return;
        const to = String((data && data.to) || '');
        if (!to || to === gid) return;
        if (ev === 'call:sdp' && !validSdp(data.sdp)) return; // (v1.16.1·③) 畸形信令不转发
        if (ev === 'call:ice' && !validIce(data.candidate)) return;
        const out = ev === 'call:invite'
          ? { from: gid, name, video: !!data.video }
          : { ...data, from: gid, name };
        for (const [, s] of io.of('/').sockets) {
          if (s.lan && s.lan.gid === to && s.lan.room === room) s.emit(ev, out);
        }
      });
      ['call:invite', 'call:accept', 'call:reject', 'call:hangup', 'call:sdp', 'call:ice', 'call:hold', 'call:resume', 'call:restart'].forEach(lanRelay);
      socket.on('lan:peers', () => {
        const peers = [];
        for (const [, s] of io.of('/').sockets) if (s.lan && s.lan.room === room && s.lan.gid !== gid) peers.push({ gid: s.lan.gid, name: s.lan.name });
        socket.emit('lan:peers', peers);
      });
      socket.on('disconnect', () => io.to(room).emit('lan:system', { text: `👋 ${name} 离开了房间` }));
      return;
    }
    const uid = socket.uid;
    // 单账号并发连接上限 5 个（f22 安全；(23) 由 3 放宽到 5——网页+原生 App+后台多端同开时 3 个会互相踢线
    // 形成「刚连上又被踢」的断线 merry-go-round，真机表现为长期挂着「连接已断开」）：超出时踢最早的连接
    try {
      const set = (connsByUser.get(uid) || new Set());
      set.add(socket.id);
      connsByUser.set(uid, set);
      while (set.size > sec24.num('ws_max_per_account', 5)) {
        const oldest = set.values().next().value;
        if (oldest === socket.id) break;
        set.delete(oldest);
        const old = io.sockets.sockets.get(oldest);
        if (old) old.disconnect(true);
      }
    } catch {}
    onlineMap.set(uid, socket.id);
    socket.join('room:user:' + uid);
    const groups = db.prepare('SELECT group_id FROM group_members WHERE user_id=?').all(uid);
    groups.forEach(g => socket.join('group:' + g.group_id));
    io.emit('presence:update', { userId: uid, online: true });

    // 让 socket 加入新群房间（建群/入群后前端调用）
    socket.on('group:join-room', (data) => {
      const groupId = Number(data && data.groupId);
      if (!groupId) return;
      const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(groupId, uid);
      if (m) socket.join('group:' + groupId);
    });

    // ---- 私聊 ----
    socket.on('private:send', (data, ack) => {
      const done = r => { if (typeof ack === 'function') ack(r); }; /* fix1298 ack非函数不抛 */
      if (!statusOk(uid)) return done({ ok: false, msg: '账号已被封禁或注销' });
      if (Number((data || {}).to) === uid) return done({ ok: false, code: 'SELF_DM_FORBIDDEN', msg: '不能给自己发私信' });
      if (require('./utils/teen').teenBlocked(uid)) return done({ ok: false, code: 'TEEN_QUIET', msg: '青少年模式：22:30–06:00 休息时间，消息发送已暂停' });
      // (36) AI 系统账号不走普通私聊通道（请用消息列表「AI 助手」分组里的联系人）
      { const _t = db.prepare('SELECT is_ai FROM users WHERE id=?').get(Number((data || {}).to) || 0); if (_t && Number(_t.is_ai) === 1) return done({ ok: false, msg: 'AI 助手请在消息列表的「AI 助手」分组里对话' }); }
      if (!rateOk(uid)) return done({ ok: false, msg: '发送太频繁，请稍等一下' });
      let { to, type = 'text', content = '', fileName, fileSize, quoteId, burn, extra } = data || {};
      quoteId = Number(quoteId) || null; // 畸形 quoteId（对象/字符串）直接绑定会让 sqlite 抛错打崩进程，先归一化
      // 标量字段归一化：type/content/fileName/fileSize 传对象或数组同样会让 sqlite 绑定抛错打崩进程
      if (typeof type !== 'string' || !type) type = 'text';
      if (typeof content !== 'string') content = (typeof content === 'number' || typeof content === 'boolean') ? String(content) : '';
      if (typeof fileName !== 'string') fileName = ''; fileName = fileName.slice(0,255);
      fileSize = V.clampInt(fileSize, 0, 500 * 1024 * 1024, 0); // (v1.16.0·①) 负数/Infinity 不进绑定
      fileName = V.cleanText(fileName, 255);
      // 文本消息长度上限（与 REST 动态 2000 字口径对齐）：超限明确拒绝，不静默截断、不落库
      if (type === 'text' && content.length > 2000) return done({ ok: false, msg: '消息太长了，最多 2000 字' });
      // (v1.15.2) type 白名单：transfer/redpacket/giftcard 等系统卡只能服务端内部插入，防假转账卡诈骗；非文本限长防刷存储
      if (!['text','image','video','audio','file','location','contact','sticker','flash','capsule','live'].includes(type)) return done({ ok: false, msg: '不支持的消息类型' });
      if (type !== 'text' && content.length > 4000) return done({ ok: false, msg: '消息内容过长' });
      if (type === 'text' && !V.cleanText(content, 2000)) return done({ ok: false, msg: '消息不能为空' }); // (v1.16.0·①) 空白/零宽消息不落库
      if (type !== 'text' && !content) return done({ ok: false, msg: '消息内容不能为空' });
      if (type === 'text') content = stripCtlText(content); // (v1.16.1·③) 控制符/双向覆写不进库
      content = sanitizeCardContent(type, content); if (content === null) return done({ ok: false, msg: '消息内容不合法' });
      extra = normalizeExtra(type, extra); if (extra === null) return done({ ok: false, msg: '胶囊解锁时间不合法' });
      // 消息防重放/去重（f22 安全）：同一 clientMsgId 只落库一次，弱网重发不会发两遍
      if (data && data.clientMsgId) {
        try {
          const dup = db.prepare('SELECT msg_id, kind FROM msg_nonces WHERE user_id=? AND nonce=?').get(uid, String(data.clientMsgId).slice(0, 64));
          if (dup) {
            const old = db.prepare('SELECT * FROM messages WHERE id=?').get(dup.msg_id);
            /* (v1.16.0·①) 去重键绑定会话：旧版同一 clientMsgId 换个接收人复用，
               直接回旧消息 ok:true、新接收人根本收不到（串话/假发送成功） */
            if (old && dup.kind === 'private' && old.from_id === uid && old.to_id === Number(to)) {
              return done({ ok: true, msg: old, deduped: true });
            }
            if (old) return done({ ok: false, msg: 'clientMsgId 已用于另一条消息，请换新 ID 重发', code: 'CLIENT_MSG_ID_CONFLICT' });
            db.prepare('DELETE FROM msg_nonces WHERE user_id=? AND nonce=?').run(uid, String(data.clientMsgId).slice(0, 64)); // 原消息已删，放行重发
          }
        } catch {}
      }
      // 注入内容拦截（f22 安全）：文本里夹带脚本标签/伪协议直接拒发
      if (type === 'text' && /<\s*script|javascript\s*:|<\s*iframe/i.test(String(content || ''))) return done({ ok: false, msg: '消息包含不安全代码，已拦截' });
      // (24) 安全管控禁言（XSS/蠕虫处置）+ XSS 特征筛查 + 蠕虫行为风控
      if (sec24.isMuted(uid)) return done({ ok: false, msg: '发送太频繁，已临时限制发言，请稍后再试（频率限制，不是违规封号）', code: 'RATE_LIMITED' });
      if (type === 'text' && content) {
        const hit = sec24.screenXss(content);
        if (hit) { const act = sec24.handleXssHit({ userId: uid, ip: resolveFromParts(socket.handshake.headers || {}, socket.handshake.address || '') }, 'message', content, hit); if (act !== 'alert') return done({ ok: false, msg: '内容包含危险代码，无法发布' }); }
        const wc = sec24.wormCheckMessage(uid, content);
        if (!wc.ok) return done({ ok: false, msg: wc.msg });
      }
      const toId = Number(to);
      if (!toId || !Number.isInteger(toId) || toId < 0) return done({ ok: false, msg: '参数错误' });
      /* 禁止给自己发私信（原「文件传输助手」自发已取消）：明确拒绝且不落库，
         前端 settleSend 会把 msg 原样 toast 出来。时光胶囊等系统卡走各自接口，不受此限。 */
      if (toId === uid) return done({ ok: false, code: 'SELF_DM_FORBIDDEN', msg: '不能给自己发私信' });
      const isSelf = toId === uid; // 恒为 false（上方已拦截），保留供下方既有分支判断
      /* uid 遍历群发限频：窗口内联系的不同陌生人数超限即拦（含被门槛拒/目标不存在的尝试，
         在目标存在性判断之前执行，遍历探测拿不到存在性反馈）；好友/互关不计。 */
      { const fo = require('./utils/dm-privacy').checkFanout(uid, toId);
        if (!fo.ok) return done({ ok: false, code: fo.code, msg: fo.msg, retry_after_sec: fo.retry_after_sec }); }
      const target = db.prepare('SELECT id, status FROM users WHERE id=?').get(toId);
      /* (v1.16.4·C) 已注销/不存在：友好报错且不落库（历史只读） */
      if (!target || target.status === 'deleted') return done({ ok: false, code: 'PEER_DELETED', msg: '对方已注销，无法发送消息' });
      if (target.status !== 'active') return done({ ok: false, msg: '对方账号不可用，无法发送消息' });
      const blocked = db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(toId, uid);
      if (blocked) return done({ ok: false, msg: '对方已将你拉黑，消息发送失败' });
      /* 陌生人私信门槛（对方隐私设置 dm_scope，默认仅好友）：
         all=所有人（仍叠加下方陌生人每天1条）/ friends=仅好友 / mutual=仅互相关注（好友亦可）；
         对方曾主动发过消息时允许回复。被拒不落库。 */
      if (!isSelf) {
        const gate = require('./utils/dm-privacy').canDm(uid, toId);
        if (!gate.ok) return done({ ok: false, code: gate.code, msg: gate.msg, dm_scope: gate.scope });
      }
      // (35·K) 私信限制：非好友且非互相关注，每天只能发 1 条；当日已发过 → 拒绝（明确错误码 DM_LIMIT）
      if (!isSelf) {
        try {
          const dm35 = require('./routes/round35').dm;
          const lim = dm35.checkDmLimit(uid, toId);
          if (lim.limited) return done({ ok: false, code: 'DM_LIMIT', msg: '今日已发送私信，对方回关后可继续聊天' });
        } catch {}
      }
      try { const rb = require('./routes/ops3').restrictionBlock(uid, 'speak'); if (rb) return done({ ok: false, code: 'RESTRICTED', msg: rb.kind === 'black' ? '账号已被封禁' : '账号已被限制发言' + (rb.reason ? '：' + rb.reason : '') }); } catch {}
      try { const rb = require('./routes/ops3').restrictionBlock(uid, 'speak'); if (rb) return done({ ok: false, code: 'RESTRICTED', msg: rb.kind === 'black' ? '账号已被封禁' : '账号已被限制发言' + (rb.reason ? '：' + rb.reason : '') }); } catch {}
      if (type === 'text' && hitSensitive(content)) return done({ ok: false, code: 'VIOLATION_WORD', msg: violationNotice() });
      // (v1.4.0) 自动审核规则集（私聊）：block 拦截；hide 落库但不投递对方；review 放行+审核工单
      const modPrivate = type === 'text' && content
        ? (() => { try { return require('./routes/ops2').checkContent({ userId: uid, content, contentType: 'private' }); } catch { return { action: 'allow', hits: [] }; } })()
        : { action: 'allow', hits: [] };
      if (modPrivate.action === 'block') {
        try { require('./routes/ops2').finalizeMod(modPrivate, { userId: uid, content, contentType: 'private', contentRef: 0 }); } catch {}
        return done({ ok: false, code: 'MOD_BLOCKED', msg: modPrivate.reason || '消息命中自动审核规则，已拦截发送' });
      }
      if (type === 'audio' && !require('./utils/vip').canUse(uid, 'voice')) return done({ ok: false, msg: '你的语音功能已被管理员限制' });
      // 蜜罐词：消息照常发出，但悄悄记录给管理员（用户无感知）
      if (type === 'text' && content) {
        try {
          const words = db.prepare('SELECT word FROM honeypot_words').all();
          /* (J) 一条消息命中多个蜜罐词只记/计一次（旧版逐词 +25，一句话可瞬间冻钱包） */ const hitW = words.find(w => content.includes(w.word)); if (hitW) { db.prepare('INSERT INTO honeypot_hits(user_id, word, snippet, created_at) VALUES (?,?,?,?)').run(uid, hitW.word, content.slice(0, 80), Date.now()); try { require('./utils/risk').addRisk(uid, 'honeypot', '触发蜜罐词'); } catch {} }
        } catch {}
      }
      let quoteSnapshot = null;
      if (quoteId) {
        /* (v1.15 体检·安全) 引用只能引本会话消息：旧版按 id 裸查，可把他人私聊内容
           做成快照发给第三人（IDOR）；闪照/E2EE 快照不带原文 */
        const q = db.prepare('SELECT * FROM messages WHERE id=? AND ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?))').get(quoteId, uid, toId, toId, uid);
        if (q) {
          const qu = getUser(q.from_id);
          const qc = (q.recalled || q.type === 'flash' || String(q.content || '').startsWith('E2EE1:')) ? '' : q.content;
          quoteSnapshot = JSON.stringify({ id: q.id, from_name: qu ? qu.username : '', type: q.type, content: qc });
        }
      }
      // 全局阅后即焚（f22 隐私）：发送者开了 burn_all 时，他发的每条私聊都自动阅后即焚
      let effBurn = burn ? 1 : 0;
      if (!effBurn) { try { const su = db.prepare('SELECT burn_all FROM users WHERE id=?').get(uid); if (su && su.burn_all) effBurn = 1; } catch {} }
      /* (v1.16.0·①) seq 分配+落库+nonce 同一事务：旧版三步分离，崩溃/并发下
         seq 撞号、消息落了 nonce 没落（弱网重试发两遍） */
      const msg = V.withTxn(db, () => {
        const seqRow = db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS s FROM messages WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?)').get(uid, toId, toId, uid);
        const info = db.prepare(
          'INSERT INTO messages (from_id, to_id, type, content, file_name, file_size, is_read, quote_id, quote_snapshot, burn, extra, seq, created_at) VALUES (?,?,?,?,?,?,0,?,?,?,?,?,?)'
        ).run(uid, toId, type, content || '', fileName || '', fileSize || 0, quoteId || null, quoteSnapshot, effBurn, extra, seqRow.s, Date.now());
        const row = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(info.lastInsertRowid));
        if (data && data.clientMsgId) db.prepare('INSERT OR IGNORE INTO msg_nonces(user_id, nonce, kind, msg_id, created_at) VALUES (?,?,?,?,?)').run(uid, String(data.clientMsgId).slice(0, 64), 'private', row.id, Date.now());
        return row;
      });
      if (!isSelf) { try { require('./routes/round35').dm.markDmSent(uid, toId); } catch {} } // (35·K) 发送成功落当日私信标记
      // (v1.4.0) 自动审核 hide/review：hide 不投递对方（历史亦经 msg_hidden 隐藏），仅回显发送方
      if (modPrivate.action === 'hide' || modPrivate.action === 'review') {
        try { require('./routes/ops2').finalizeMod(modPrivate, { userId: uid, content, contentType: 'private', contentRef: msg.id }); } catch {}
        if (modPrivate.action === 'hide') {
          try { db.prepare("INSERT OR IGNORE INTO msg_hidden(user_id, kind, msg_id) VALUES (?,'private',?)").run(toId, msg.id); } catch {}
          socket.emit('private:echo', msg);
          return done({ ok: true, msg, mod_hidden: true });
        }
      }
      if (msg.type === 'flash') {
        // (33·D) 闪照实时广播同样零图片：双方只收到占位元数据，原图地址不出服务端
        try {
          const f33 = require('./utils/flash33');
          io.to('room:user:' + toId).emit('private:new', { ...msg, content: '', flash: f33.flashMetaFor('private', msg, toId) });
          socket.emit('private:echo', { ...msg, content: '', flash: f33.flashMetaFor('private', msg, uid) });
        } catch { io.to('room:user:' + toId).emit('private:new', { ...msg, content: '' }); socket.emit('private:echo', { ...msg, content: '' }); }
      } else {
        io.to('room:user:' + toId).emit('private:new', sanitizeForViewer(msg, toId));
        socket.emit('private:echo', msg);
      }
      try { require('./utils/spark').touchSpark(uid, toId, io); } catch {}
      // 离线推送：对方没有在线连接时，发 Web Push（关掉网页也能收到）
      try {
        const room = io.sockets.adapter.rooms.get('room:user:' + toId);
        if (!room || room.size === 0) {
          const sender = db.prepare('SELECT username FROM users WHERE id=?').get(uid);
          // (33·F/G) 预览脱敏：E2EE 只给占位；媒体类型给类型占位；用户关了「通知显示消息详情」只给通用文案
          let showDetail = 1;
          try { const pr = db.prepare('SELECT push_show_detail FROM users WHERE id=?').get(toId); if (pr && pr.push_show_detail === 0) showDetail = 0; } catch {}
          const typePreview = { image: '[图片]', audio: '[语音]', video: '[视频]', file: '[文件]', flash: '[闪照]', contact: '[名片]', location: '[位置]', redpacket: '[红包]', transfer: '[转账]', giftcard: '[会员卡]', sticker: '[表情]' }[type] || '[新消息]';
          const preview = !showDetail ? '你收到一条新消息'
            : type === 'text' ? (String(content || '').startsWith('E2EE1:') ? '[加密消息]' : String(content || '').slice(0, 60))
            : typePreview;
          require('./utils/push').sendToUser(toId, { title: (sender ? sender.username : '小聊') + ' 给你发消息', body: preview, url: '/?chat=private:' + uid }).catch(() => {});
        }
      } catch {}
      done({ ok: true, msg });
    });

    // ---- (R1) 增量同步：断线重连后按 afterSeq 补拉漏消息（只返回已有会话/成员关系内的数据） ----
    socket.on('sync:private', (data, ack) => {
      const done = r => { if (typeof ack === 'function') ack(r); }; /* fix1298 ack非函数不抛 */
      const peer = V.validId(data && data.peerId); const after = V.clampInt(data && data.afterSeq, 0, Number.MAX_SAFE_INTEGER, 0);
      if (!peer) return done({ ok: false, msg: '参数错误' });
      const rows = db.prepare(`SELECT * FROM messages m WHERE ((m.from_id=? AND m.to_id=?) OR (m.from_id=? AND m.to_id=?)) AND m.seq>?
        AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private' AND conv_id=?), 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)
        ORDER BY m.seq ASC LIMIT 200`).all(uid, peer, peer, uid, after, uid, peer, uid);
      rows.forEach((m,i) => { rows[i]=sanitizeForViewer(m, uid); });
      done({ ok: true, messages: rows, lastSeq: rows.length ? rows[rows.length - 1].seq : after });
    });
    socket.on('sync:group', (data, ack) => {
      const done = r => { if (typeof ack === 'function') ack(r); }; /* fix1298 ack非函数不抛 */
      const gid = V.validId(data && data.groupId); const after = V.clampInt(data && data.afterSeq, 0, Number.MAX_SAFE_INTEGER, 0);
      if (!gid) return done({ ok: false, msg: '参数错误' });
      const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, uid);
      if (!m) return done({ ok: false, msg: '不在群内' });
      const rows = db.prepare(`SELECT mg.*, u.username, u.avatar FROM messages_group mg LEFT JOIN users u ON u.id=mg.from_id
        WHERE mg.group_id=? AND mg.seq>?
        AND mg.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='group' AND conv_id=?), 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=mg.id)
        ORDER BY mg.seq ASC LIMIT 200`).all(gid, after, uid, gid, uid);
      rows.forEach((r,i) => { rows[i]=sanitizeForViewer(r, uid); });
      done({ ok: true, messages: rows, lastSeq: rows.length ? rows[rows.length - 1].seq : after });
    });

    // ---- 消息状态机：对方客户端收到私聊消息后回执 delivered（sent → delivered），并实时通知发送方 ----
    socket.on('msg:delivered', (data) => {
      const mid = Number(data && data.id);
      if (!mid) return;
      const m = db.prepare('SELECT id, from_id, to_id, status FROM messages WHERE id=?').get(mid);
      if (!m || m.to_id !== uid || m.status !== 'sent') return;
      db.prepare("UPDATE messages SET status='delivered' WHERE id=? AND status='sent'").run(mid);
      io.to('room:user:' + m.from_id).emit('msg:status', { id: mid, status: 'delivered', peer: uid });
    });

    // ---- 群聊 ----
    socket.on('group:send', (data, ack) => {
      const done = r => { if (typeof ack === 'function') ack(r); }; /* fix1298 ack非函数不抛 */
      if (!statusOk(uid)) return done({ ok: false, msg: '账号已被封禁或注销' });
      if (require('./utils/teen').teenBlocked(uid)) return done({ ok: false, code: 'TEEN_QUIET', msg: '青少年模式：22:30–06:00 休息时间，消息发送已暂停' });
      if (!rateOk(uid)) return done({ ok: false, msg: '发送太频繁，请稍等一下' });
      let { groupId, type = 'text', content = '', fileName, fileSize, mentions = [], quoteId, burn, extra } = data || {};
      groupId = Number(groupId); // 畸形 groupId（undefined/对象）直接绑定会让 sqlite 抛错打崩进程，先归一化校验
      if (!groupId) return done({ ok: false, msg: '参数错误' });
      quoteId = Number(quoteId) || null;
      // 标量字段归一化（同 private:send）：对象/数组绑定 sqlite 会抛错打崩进程
      if (typeof type !== 'string' || !type) type = 'text';
      if (typeof content !== 'string') content = (typeof content === 'number' || typeof content === 'boolean') ? String(content) : '';
      if (typeof fileName !== 'string') fileName = ''; fileName = fileName.slice(0,255);
      fileSize = V.clampInt(fileSize, 0, 500 * 1024 * 1024, 0); // (v1.16.0·①) 负数/Infinity 不进绑定
      fileName = V.cleanText(fileName, 255);
      if (!Array.isArray(mentions)) mentions = [];
      mentions = [...new Set(mentions.map(x => x === 'all' ? 'all' : V.validId(x)).filter(Boolean))].slice(0, 50); // (v1.16.0·①) 保留 'all' 标记：旧版 map(Number) 把它变成 NaN 滤掉，@所有人永远不触发
      if (!['text','image','video','audio','file','location','contact','sticker','flash','capsule','live'].includes(type)) return done({ ok: false, msg: '不支持的消息类型' }); // (v1.15.2)
      if (type === 'text' && content.length > 2000) return done({ ok: false, msg: '消息太长了，最多 2000 字' });
      if (type !== 'text' && content.length > 4000) return done({ ok: false, msg: '消息内容过长' });
      if (type === 'text' && !V.cleanText(content, 2000)) return done({ ok: false, msg: '消息不能为空' });
      if (type !== 'text' && !content) return done({ ok: false, msg: '消息内容不能为空' });
      if (type === 'text') content = stripCtlText(content); // (v1.16.1·③) 同私聊
      content = sanitizeCardContent(type, content); if (content === null) return done({ ok: false, msg: '消息内容不合法' });
      extra = normalizeExtra(type, extra); if (extra === null) return done({ ok: false, msg: '胶囊解锁时间不合法' });
      if (data && data.clientMsgId) {
        try {
          const dup = db.prepare('SELECT msg_id, kind FROM msg_nonces WHERE user_id=? AND nonce=?').get(uid, String(data.clientMsgId).slice(0, 64));
          if (dup) {
            const old = db.prepare('SELECT * FROM messages_group WHERE id=?').get(dup.msg_id);
            if (old && dup.kind === 'group' && old.from_id === uid && old.group_id === groupId) return done({ ok: true, msg: old, deduped: true });
            if (old) return done({ ok: false, msg: 'clientMsgId 已用于另一条消息，请换新 ID 重发', code: 'CLIENT_MSG_ID_CONFLICT' });
            db.prepare('DELETE FROM msg_nonces WHERE user_id=? AND nonce=?').run(uid, String(data.clientMsgId).slice(0, 64));
          }
        } catch {}
      }
      if (type === 'text' && /<\s*script|javascript\s*:|<\s*iframe/i.test(String(content || ''))) return done({ ok: false, msg: '消息包含不安全代码，已拦截' });
      if (sec24.isMuted(uid)) return done({ ok: false, msg: '发送太频繁，已临时限制发言，请稍后再试（频率限制，不是违规封号）', code: 'RATE_LIMITED' });
      if (type === 'text' && content) {
        const hit = sec24.screenXss(content);
        if (hit) { const act = sec24.handleXssHit({ userId: uid, ip: resolveFromParts(socket.handshake.headers || {}, socket.handshake.address || '') }, 'group_message', content, hit); if (act !== 'alert') return done({ ok: false, msg: '内容包含危险代码，无法发布' }); }
        const wc = sec24.wormCheckMessage(uid, content);
        if (!wc.ok) return done({ ok: false, msg: wc.msg });
      }
      const member = db.prepare('SELECT * FROM group_members WHERE group_id=? AND user_id=?').get(groupId, uid);
      if (!member) return done({ ok: false, msg: '不在群内' });
      if (member.muted) return done({ ok: false, msg: '你已被禁言' });
      const tm = db.prepare('SELECT until FROM group_mutes WHERE group_id=? AND user_id=?').get(groupId, uid);
      if (tm && tm.until > Date.now()) return done({ ok: false, msg: '你已被禁言至 ' + new Date(tm.until).toLocaleTimeString('zh-CN') });
      const grp = db.prepare('SELECT mute_all, perm_upload, robot_on, robot_keywords FROM groups WHERE id=?').get(groupId);
      if (grp && grp.mute_all && member.role === 'member') return done({ ok: false, msg: '全员禁言中，仅群主和管理员可发言' });
      if (grp && grp.perm_upload === 0 && ['image', 'video', 'file', 'audio'].includes(type) && member.role === 'member') return done({ ok: false, msg: '群主已关闭普通成员发图片/文件/语音' });
      if (type === 'text' && hitSensitive(content)) return done({ ok: false, code: 'VIOLATION_WORD', msg: violationNotice() });
      // (v1.4.0) 自动审核规则集（群聊）：block 拦截；hide 落库但不广播群成员；review 放行+审核工单
      const modGroup = type === 'text' && content
        ? (() => { try { return require('./routes/ops2').checkContent({ userId: uid, content, contentType: 'group' }); } catch { return { action: 'allow', hits: [] }; } })()
        : { action: 'allow', hits: [] };
      if (modGroup.action === 'block') {
        try { require('./routes/ops2').finalizeMod(modGroup, { userId: uid, content, contentType: 'group', contentRef: 0 }); } catch {}
        return done({ ok: false, code: 'MOD_BLOCKED', msg: modGroup.reason || '消息命中自动审核规则，已拦截发送' });
      }
      if (type === 'audio' && !require('./utils/vip').canUse(uid, 'voice')) return done({ ok: false, msg: '你的语音功能已被管理员限制' });
      let quoteSnapshot = null;
      if (quoteId) {
        const q = db.prepare('SELECT * FROM messages_group WHERE id=? AND group_id=?').get(quoteId, groupId); // (v1.15) 群引用只引本群，防跨群 IDOR
        if (q) {
          const qu = getUser(q.from_id);
          const qc = (q.recalled || q.type === 'flash' || String(q.content || '').startsWith('E2EE1:')) ? '' : q.content;
          quoteSnapshot = JSON.stringify({ id: q.id, from_name: qu ? qu.username : '', type: q.type, content: qc });
        }
      }
      const row = V.withTxn(db, () => { // (v1.16.0·①) seq+落库+nonce 同事务（同私聊）
        const gSeq = db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS s FROM messages_group WHERE group_id=?').get(groupId);
        const info = db.prepare(
          'INSERT INTO messages_group (group_id, from_id, type, content, file_name, file_size, mentions, quote_id, quote_snapshot, burn, extra, seq, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)'
        ).run(groupId, uid, type, content || '', fileName || '', fileSize || 0, JSON.stringify(mentions), quoteId || null, quoteSnapshot, burn ? 1 : 0, extra, gSeq.s, Date.now());
        const r = db.prepare('SELECT * FROM messages_group WHERE id=?').get(Number(info.lastInsertRowid));
        if (data && data.clientMsgId) db.prepare('INSERT OR IGNORE INTO msg_nonces(user_id, nonce, kind, msg_id, created_at) VALUES (?,?,?,?,?)').run(uid, String(data.clientMsgId).slice(0, 64), 'group', r.id, Date.now());
        return r;
      });
      const me = getUser(uid);
      let msg = { ...row, username: me.username, avatar: me.avatar, role: me.role };
      // (v1.4.0) 自动审核 hide/review（群聊）：hide 不广播群成员，仅回显发送方
      if (modGroup.action === 'hide' || modGroup.action === 'review') {
        try { require('./routes/ops2').finalizeMod(modGroup, { userId: uid, content, contentType: 'group', contentRef: row.id }); } catch {}
        if (modGroup.action === 'hide') {
          try {
            const members = db.prepare('SELECT user_id FROM group_members WHERE group_id=? AND user_id!=?').all(groupId, uid);
            const insH = db.prepare("INSERT OR IGNORE INTO msg_hidden(user_id, kind, msg_id) VALUES (?,'group',?)");
            for (const mb of members) insH.run(mb.user_id, row.id);
          } catch {}
          socket.emit('group:new', msg);
          return done({ ok: true, msg, mod_hidden: true });
        }
      }
      if (msg.type === 'flash') {
        // (33·D) 群闪照广播零图片
        try { msg = { ...msg, content: '', flash: require('./utils/flash33').flashMetaFor('group', row, uid) }; } catch { msg = { ...msg, content: '' }; }
      }
      io.to('group:' + groupId).emit('group:new', sanitizeForViewer(msg, -1));
      // @所有人：群主/管理员专属（f38 改制），单独强提醒全体成员；屏蔽了 @全体（block_atall=1）的成员不收
      if (Array.isArray(mentions) && mentions.includes('all')) {
        if (member.role === 'owner' || member.role === 'admin') {
          const members = db.prepare('SELECT user_id FROM group_members WHERE group_id=? AND user_id!=? AND COALESCE(block_atall,0)=0').all(groupId, uid);
          members.forEach(mb => io.to('room:user:' + mb.user_id).emit('group:atall', { groupId, from: uid, msg }));
        }
      }
      done({ ok: true, msg });
      // 5.0.158 群小游戏自动判答（有进行中游戏时，普通群消息即答题）
      if (type === 'text' && content) { try { require('./utils/group-game158').onGroupMessage(groupId, { id: uid, username: me.username }, content); } catch {} }
      // 群机器人关键词自动回复（f38）：命中关键词 500ms 后以机器人身份回一条，与「小助手」@逻辑并存
      if (grp && grp.robot_on === 1 && type === 'text' && content) {
        try {
          const kws = JSON.parse(grp.robot_keywords || '[]');
          const hit = Array.isArray(kws) ? kws.find(it => it && it.k && content.includes(it.k)) : null;
          if (hit && hit.r) {
            const replyText = String(hit.r).slice(0, 200);
            setTimeout(() => {
              try {
                const bi = db.prepare('INSERT INTO messages_group (group_id, from_id, type, content, file_name, file_size, mentions, created_at) VALUES (?,?,?,?,\'\',0,\'[]\',?)')
                  .run(groupId, 0, 'text', replyText, Date.now());
                const brow = db.prepare('SELECT * FROM messages_group WHERE id=?').get(Number(bi.lastInsertRowid));
                io.to('group:' + groupId).emit('group:new', { ...brow, username: '群机器人 🤖', avatar: '' });
              } catch {}
            }, 500);
          }
        } catch {}
      }
      // 群机器人「小助手」：被 @ 时自动回话
      if (type === 'text' && content.includes('@小助手')) {
        const d = new Date();
        let reply = '你好呀，我是小助手 🤖 可以问我：时间、日期、笑话、群人数';
        if (content.includes('时间')) reply = '现在是 ' + d.toLocaleTimeString('zh-CN', { hour12: false }) + ' ⏰';
        else if (content.includes('日期') || content.includes('几号')) reply = '今天是 ' + d.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }) + ' 📅';
        else if (content.includes('笑话')) reply = '为什么程序员总分不清万圣节和圣诞节？因为 Oct 31 == Dec 25 😄';
        else if (content.includes('群人数') || content.includes('多少人')) {
          const c = db.prepare('SELECT COUNT(*) c FROM group_members WHERE group_id=?').get(groupId).c;
          reply = '本群现在共有 ' + c + ' 位成员 👥';
        } else if (content.includes('天气')) reply = '我还没接天气预报，不过出门记得看天、带伞总没错 ☂️';
        setTimeout(() => {
          const bi = db.prepare('INSERT INTO messages_group (group_id, from_id, type, content, file_name, file_size, mentions, created_at) VALUES (?,?,?,?,\'\',0,\'[]\',?)')
            .run(groupId, 0, 'text', reply, Date.now());
          const brow = db.prepare('SELECT * FROM messages_group WHERE id=?').get(Number(bi.lastInsertRowid));
          io.to('group:' + groupId).emit('group:new', { ...brow, username: '小助手 🤖', avatar: '' });
        }, 600);
      }
    });

    // ---- 撤回（2 分钟内）----
    socket.on('message:recall', (data, ack) => {
      const done = r => { if (typeof ack === 'function') ack(r); }; /* fix1298 ack非函数不抛 */
      const { kind, id } = data || {};
      const mid = Number(id);
      if (!mid) return done({ ok: false, msg: '参数错误' });
      const table = kind === 'group' ? 'messages_group' : 'messages';
      const m = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(mid);
      if (!m) return done({ ok: false, msg: '消息不存在' });
      if (['transfer','redpacket'].includes(m.type)) return done({ ok: false, msg: '转账/红包待收款中，不能撤回；对方未领取将在24小时后自动退回' });
      // f38：群消息允许群主/管理员撤回他人消息（时限 24 小时）；其余情况仍只能撤回自己的
      let adminRecall = false;
      if (m.from_id !== uid) {
        if (kind !== 'group') return done({ ok: false, msg: '只能撤回自己的消息' });
        const gm = db.prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?').get(m.group_id, uid);
        if (!gm || (gm.role !== 'owner' && gm.role !== 'admin')) return done({ ok: false, msg: '只能撤回自己的消息' });
        if (Date.now() - m.created_at > 24 * 3600 * 1000) return done({ ok: false, msg: '已超过撤回时限（管理员撤回他人消息限 24 小时）' });
        adminRecall = true;
      }
      if (!adminRecall) {
        // 撤回时限按会员等级：普通 2 分钟 / VIP 10 分钟 / SVIP 24 小时
        const { vipLevel } = require('./utils/vip');
        const recallMs = [2 * 60 * 1000, 10 * 60 * 1000, 24 * 3600 * 1000][vipLevel(uid)] ?? 2 * 60 * 1000;
        if (Date.now() - m.created_at > recallMs) return done({ ok: false, msg: '已超过撤回时限（开通 SVIP 可延长到 24 小时）' });
      }
      db.prepare(`UPDATE ${table} SET recalled=1, content='' WHERE id=?`).run(mid);
      if (kind === 'group') {
        io.to('group:' + m.group_id).emit('message:recalled', { kind, id: mid, groupId: m.group_id });
      } else {
        io.to('room:user:' + m.to_id).emit('message:recalled', { kind, id: mid, from: uid });
        socket.emit('message:recalled', { kind, id: mid, from: uid });
      }
      done({ ok: true });
    });

    // ---- 正在输入（f22 隐私：开了「隐藏正在输入」的人不广播） ----
    const typingHidden = () => { try { const u = db.prepare('SELECT hide_typing FROM users WHERE id=?').get(uid); return !!(u && u.hide_typing); } catch { return false; } };
    // 输入状态装扮：新商城（dressup）优先，旧 f30 装备兜底（懒加载避免启动期循环依赖）
    const typingTextOf = id => {
      try { const t = require('./routes/dressup').typingTextOf(id); if (t) return t; } catch {}
      try { return require('./routes/features30').typingTextOf(id) || ''; } catch { return ''; }
    };
    socket.on('typing:private', (data) => {
      if (typingHidden() || !statusOk(uid) || !relayRateOk(socket, 'typing', 120)) return; // (v1.16.0·①) 输入状态限流
      const to = V.validId(data && data.to);
      if (!to || db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(to, uid)) return; // 被拉黑不得用输入状态骚扰
      const payload = { from: uid };
      const st = typingTextOf(uid); if (st) payload.statusText = st;
      io.to('room:user:' + to).emit('typing:private', payload);
    });
    socket.on('typing:group', (data) => {
      if (typingHidden() || !statusOk(uid) || !relayRateOk(socket, 'typing', 120)) return;
      const groupId = Number(data && data.groupId);
      if (!groupId || !db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(groupId, uid)) return; // (v1.15.2) 非成员不得注入
      const payload = { groupId, from: uid };
      const st = typingTextOf(uid); if (st) payload.statusText = st;
      socket.to('group:' + groupId).emit('typing:group', payload);
    });

    // ---- f30 进群特效：打开群聊时广播一次入场横幅（同 socket 同群只发一次，不落库） ----
    const enterFxSeen = new Set();
    socket.on('group:enter-fx', (data) => {
      const gid = Number(data && data.groupId);
      if (!gid || enterFxSeen.has(gid)) return;
      const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, uid);
      if (!m) return;
      const u = db.prepare('SELECT username, eq_entrance FROM users WHERE id=?').get(uid);
      if (!u) return;
      /* 新商城进群特效优先（带 meta 样式下发），旧 eq_entrance 兜底 */
      let dressupEntrance = null;
      try { dressupEntrance = require('./routes/dressup').entranceOf(uid); } catch {}
      if (!dressupEntrance && !u.eq_entrance) return;
      enterFxSeen.add(gid);
      socket.to('group:' + gid).emit('group:enter-fx', {
        groupId: gid, user_id: uid, username: u.username,
        entrance: dressupEntrance ? dressupEntrance.name : u.eq_entrance,
        dressup: dressupEntrance || undefined,
      });
    });

    // ---- 语音/视频通话信令（WebRTC 点对点，服务器只转发信令不走流量） ----
    // (v1.16.1·③) 会话化信令：见文件头 callSessions 说明。notify 闭包供过期清扫用。
    const notifyUser = (targetUid, ev, payload) => io.to('room:user:' + targetUid).emit(ev, payload);
    socket.on('call:invite', (data) => {
      const to = V.validId(data && data.to);
      if (!to || to === uid || !statusOk(uid) || !relayRateOk(socket, 'call', 600)) return;
      if (db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(to, uid)) {
        socket.emit('call:unavailable', { from: to, reason: 'blocked' }); return;
      }
      /* 好友/stranger_msg 校验：对方关闭陌生人消息时，非好友不得来电骚扰
         （与私信同口径；任一方向好友关系均放行）。 */
      const target = db.prepare('SELECT status, stranger_msg FROM users WHERE id=?').get(to);
      if (!target || target.status !== 'active') {
        socket.emit('call:unavailable', { from: to, reason: 'offline' }); return;
      }
      if (target.stranger_msg === 0) {
        const isFriend = db.prepare('SELECT id FROM friends WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)')
          .get(to, uid, uid, to);
        if (!isFriend) { socket.emit('call:unavailable', { from: to, reason: 'stranger' }); return; }
      }
      const cooldownLeft = callRejectCooldownLeft(uid, to);
      if (cooldownLeft > 0) {
        socket.emit('call:unavailable', { from: to, reason: 'cooldown', retry_after: cooldownLeft }); return;
      }
      const mine = callSessions.get(uid);
      if (mine) {
        /* 同一通话重复 invite（重连重发/连点）：2 秒内去重，之后只重发响铃不新建 */
        if (mine.caller === uid && callPeerOf(mine, uid) === to && mine.state === 'ringing') {
          if (Date.now() - (mine.lastInviteAt || 0) > 2000) {
            mine.lastInviteAt = Date.now();
            notifyUser(to, 'call:invite', { from: uid, name: mine.callerName, video: mine.video, callId: mine.id });
          }
        } else socket.emit('call:busy', { from: to, reason: 'self-busy' });
        return;
      }
      if (callSessions.has(to)) { socket.emit('call:busy', { from: to, reason: 'busy' }); return; }
      if (!callInviteRateOk(uid, to)) {
        socket.emit('call:unavailable', { from: to, reason: 'rate_limited', retry_after: 60 }); return;
      }
      const room = io.sockets.adapter.rooms.get('room:user:' + to);
      if (!room || room.size === 0) { socket.emit('call:unavailable', { from: to, reason: 'offline' }); return; }
      const meRow = getUser(uid);
      const sess = {
        id: 'c' + (++callSeq) + '-' + Date.now().toString(36),
        a: uid, b: to, caller: uid, video: !!(data && data.video),
        callerName: meRow ? meRow.username : '好友', // 名字以库为准，防伪造来电显示名
        state: 'ringing', at: Date.now(), lastInviteAt: Date.now(),
        sock: { [uid]: socket.id }, notify: notifyUser,
      };
      callSessions.set(uid, sess); callSessions.set(to, sess);
      notifyUser(to, 'call:invite', { from: uid, name: sess.callerName, video: sess.video, callId: sess.id });
    });
    socket.on('call:accept', (data) => {
      const sess = callSessions.get(uid);
      if (!sess || sess.state !== 'ringing' || sess.caller === uid || !relayRateOk(socket, 'call', 600)) return;
      sess.state = 'active'; sess.at = Date.now(); sess.sock[uid] = socket.id;
      /* 被叫摄像头被拒降级语音接听时把实际 video 回告主叫，主叫据此关本地视频轨 */
      notifyUser(sess.caller, 'call:accept', { from: uid, callId: sess.id, video: data && typeof data.video === 'boolean' ? data.video : sess.video });
      /* 多端：其它设备停止响铃（旧版接听后另一台还在响、点了还会二次接听） */
      try { io.to('room:user:' + uid).except(socket.id).emit('call:cancel', { from: sess.caller, reason: 'answered-elsewhere' }); } catch {}
    });
    socket.on('call:reject', () => {
      const sess = callSessions.get(uid);
      if (!sess || sess.caller === uid) return;
      recordCallReject(sess.caller, uid); // 被拒冷却阶梯（见文件头）
      dropCallSession(sess);
      notifyUser(sess.caller, 'call:reject', { from: uid, callId: sess.id });
      try { io.to('room:user:' + uid).except(socket.id).emit('call:cancel', { from: sess.caller, reason: 'rejected-elsewhere' }); } catch {}
    });
    socket.on('call:hangup', () => {
      const sess = callSessions.get(uid);
      if (!sess) return; // 无会话的 hangup 不转发（防伪造挂断他人通话）
      const peer = callPeerOf(sess, uid);
      dropCallSession(sess);
      notifyUser(peer, 'call:hangup', { from: uid, callId: sess.id, reason: 'hangup' });
      if (sess.state === 'ringing') notifyUser(sess.b, 'call:cancel', { from: sess.a, reason: 'caller-hangup' });
    });
    const inCallRelay = (ev, validate, build) => socket.on(ev, (data) => {
      const sess = callSessions.get(uid);
      if (!sess || sess.state !== 'active' || !relayRateOk(socket, 'call', 600)) return;
      if (payloadTooBig(data, 65536) || (validate && !validate(data || {}))) return;
      const peer = callPeerOf(sess, uid);
      if (data && data.to && V.validId(data.to) !== peer) return; // 目标与会话不符=异常信令
      notifyUser(peer, ev, build ? build(data || {}) : { from: uid, callId: sess.id });
    });
    inCallRelay('call:sdp', d => validSdp(d.sdp), d => ({ from: uid, sdp: { type: d.sdp.type, sdp: d.sdp.sdp } }));
    inCallRelay('call:ice', d => validIce(d.candidate),
      d => ({ from: uid, candidate: d.candidate === null ? null : { candidate: d.candidate.candidate, sdpMid: d.candidate.sdpMid ?? null, sdpMLineIndex: d.candidate.sdpMLineIndex ?? null } }));
    inCallRelay('call:hold');    // 系统电话打入：本端暂停，对端显示「对方通话保持中」
    inCallRelay('call:resume');
    inCallRelay('call:restart'); // 被叫请求主叫发起 ICE restart（网络切换自愈）
    // ---- f26 实时位置共享信令（REST 建会话，这里只做实时帧中继 + 落最后一帧） ----
    const locUtil = require('./utils/loc');
    socket.on('loc:share-start', (data) => {
      const s = locUtil.getShare(data && data.shareId);
      if (!s || !s.active || (s.a_id !== uid && s.b_id !== uid)) return;
      const peer = locUtil.sharePeer(s, uid);
      io.to('room:user:' + peer).emit('loc:share-start', { from: uid, shareId: s.id, endsAt: s.ends_at });
    });
    socket.on('loc:update', (data) => {
      if (!data || !relayRateOk(socket, 'loc', 120) || !locUtil.validLatLng(data.lat, data.lng)) return;
      const r = locUtil.updateShare(uid, data.shareId, Number(data.lat), Number(data.lng));
      if (!r.ok) { if (r.expired) socket.emit('loc:share-stop', { shareId: Number(data.shareId), expired: true }); return; }
      const peer = locUtil.sharePeer(r.share, uid);
      io.to('room:user:' + peer).emit('loc:update', { from: uid, shareId: r.share.id, lat: Number(data.lat), lng: Number(data.lng), endsAt: r.share.ends_at });
    });
    socket.on('loc:share-stop', (data) => {
      const r = locUtil.stopShare(uid, data && data.shareId);
      if (!r.ok) return;
      const peer = locUtil.sharePeer(r.share, uid);
      io.to('room:user:' + peer).emit('loc:share-stop', { from: uid, shareId: r.share.id });
    });

    // ---- 你画我猜：画笔轨迹转发到群房间 ----
    socket.on('draw:stroke', (data) => {
      const gid = V.validId(data && data.groupId);
      if (!gid || !statusOk(uid) || !relayRateOk(socket, 'draw', 600) || payloadTooBig(data, 32768)
        || !db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, uid)) return; // (v1.16.0·①) 画笔轨迹限大小/频率，旧版 5MB 包可广播全群
      socket.to('group:' + gid).emit('draw:stroke', { ...data, from: uid });
    });
    socket.on('draw:clear', (data) => {
      const gid = Number(data && data.groupId);
      if (!gid || !statusOk(uid) || !db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, uid)) return; // (v1.15.2)
      socket.to('group:' + gid).emit('draw:clear', { groupId: gid, from: uid });
    });

    // ---- f27 直播间：进房/弹幕/WebRTC 星型信令 ----
    const liveRoomName = id => 'live:room:' + id;
    const liveViewers = (roomId) => {
      const set = io.sockets.adapter.rooms.get(liveRoomName(roomId));
      io.to(liveRoomName(roomId)).emit('live:viewers', { roomId, count: set ? set.size : 0 });
    };
    socket.on('live:join', (data) => {
      const roomId = Number(data && data.roomId);
      if (!roomId) return;
      const room = db.prepare("SELECT * FROM live_rooms WHERE id=? AND status='live'").get(roomId);
      if (!room) { socket.emit('live:error', { roomId, msg: '直播间未在播' }); return; }
      if (!require('./utils/vip').canUse(uid, 'live_enter')) { socket.emit('live:error', { roomId, msg: '你的进房权限已被管理员限制' }); return; }
      const ban = db.prepare('SELECT until FROM live_room_bans WHERE room_id=? AND user_id=?').get(roomId, uid);
      if (ban && (!ban.until || ban.until > Date.now())) { socket.emit('live:error', { roomId, msg: '你已被本房间拉黑' }); return; }
      // (v1.16.0·①生命周期) 进新直播间先离开旧房间：旧版双房同在、观众数与弹幕归属错乱
      if (socket.liveRoom && socket.liveRoom !== roomId) {
        const prev = socket.liveRoom;
        socket.leave(liveRoomName(prev));
        socket.liveRoom = 0;
        liveViewers(prev);
      }
      socket.join(liveRoomName(roomId));
      socket.liveRoom = roomId;
      const me = getUser(uid);
      // 进场特效分级（全部来自真实数据：本房送礼额/房管任命/会员等级/关注关系/历史送礼）
      const total = db.prepare('SELECT COALESCE(SUM(value_cents),0) s FROM live_gift_txns WHERE room_id=? AND from_id=?').get(roomId, uid).s;
      const topFan = db.prepare('SELECT from_id FROM live_gift_txns WHERE room_id=? GROUP BY from_id ORDER BY SUM(value_cents) DESC LIMIT 1').get(roomId);
      let lvl = 0; try { lvl = require('./utils/vip').vipLevel(uid); } catch {}
      const enterFlags = {
        is_host: room.host_id === uid,
        is_mod: !!db.prepare('SELECT user_id FROM live_mods WHERE host_id=? AND user_id=?').get(room.host_id, uid),
        is_svip: lvl >= 2,
        is_vip_member: lvl >= 1,
        is_topfan: !!topFan && topFan.from_id === uid && total > 0,
        is_returning: total > 0,
        is_fan: !!db.prepare('SELECT follower_id FROM follows WHERE follower_id=? AND followee_id=?').get(uid, room.host_id),
        gift_total_cents: total,
      };
      io.to(liveRoomName(roomId)).emit('live:enter', { roomId, user: { id: uid, username: me.username, avatar: me.avatar }, vip: total >= 10000, flags: enterFlags });
      const pin = db.prepare('SELECT content FROM live_room_pins WHERE room_id=?').get(roomId);
      if (pin && pin.content) socket.emit('live:pin', { roomId, content: pin.content });
      liveViewers(roomId);
    });
    socket.on('live:leave', (data) => {
      const roomId = Number(data && data.roomId) || socket.liveRoom;
      if (!roomId) return;
      socket.leave(liveRoomName(roomId));
      if (socket.liveRoom === roomId) socket.liveRoom = 0;
      liveViewers(roomId);
    });
    socket.on('live:danmaku', (data) => {
      const roomId = Number(data && data.roomId);
      if (!roomId || socket.liveRoom !== roomId) return;
      if (!rateOk(uid)) return;
      const room = db.prepare("SELECT * FROM live_rooms WHERE id=? AND status='live'").get(roomId);
      if (!room) return;
      if (!require('./utils/vip').canUse(uid, 'live_chat')) { socket.emit('live:error', { roomId, msg: '你的直播发言权限已被管理员限制' }); return; }
      const mute = db.prepare('SELECT until FROM live_room_mutes WHERE room_id=? AND user_id=?').get(roomId, uid);
      if (mute && mute.until > Date.now()) { socket.emit('live:error', { roomId, msg: '你已被禁言' }); return; }
      const content = String((data && data.content) || '').slice(0, 200);
      if (!content) return;
      if (hitSensitive(content)) { socket.emit('live:error', { roomId, msg: violationNotice() }); return; }
      // 智能场控：同人同内容 5 秒内重复弹幕直接丢弃（防刷屏）
      const dupKey = roomId + ':' + uid + ':' + content;
      const lastAt = (socket._liveDup || {})[dupKey] || 0;
      socket._liveDup = socket._liveDup || {};
      if (Date.now() - lastAt < 5000) return;
      socket._liveDup[dupKey] = Date.now();
      const info = db.prepare('INSERT INTO live_msgs(room_id, user_id, content, created_at) VALUES (?,?,?,?)').run(roomId, uid, content, Date.now());
      const me = getUser(uid);
      const isMod = room.host_id === uid || !!db.prepare('SELECT 1 FROM live_mods WHERE host_id=? AND user_id=?').get(room.host_id, uid);
      io.to(liveRoomName(roomId)).emit('live:danmaku', {
        id: Number(info.lastInsertRowid), room_id: roomId, user_id: uid, username: me.username, avatar: me.avatar,
        content, created_at: Date.now(), is_mod: isMod, is_host: room.host_id === uid,
        is_fan: !!db.prepare('SELECT follower_id FROM follows WHERE follower_id=? AND followee_id=?').get(uid, room.host_id),
      });
    });
    // WebRTC 星型信令：主播为源、观众各建一条连接，服务器只中继（不走流量）
    socket.on('live:rtc', (data) => {
      const roomId = V.validId(data && data.roomId);
      const to = V.validId(data && data.to);
      if (!roomId || !to || to === uid || socket.liveRoom !== roomId || !relayRateOk(socket, 'livertc', 600) || payloadTooBig(data, 65536)) return;
      io.to('room:user:' + to).emit('live:rtc', { roomId, from: uid, kind: String(data.kind || ''), payload: data.payload });
    });
    socket.on('disconnecting', () => {
      if (socket.liveRoom) {
        const roomId = socket.liveRoom;
        const set = io.sockets.adapter.rooms.get(liveRoomName(roomId));
        io.to(liveRoomName(roomId)).emit('live:viewers', { roomId, count: Math.max(0, (set ? set.size : 1) - 1) });
      }
    });

    socket.on('disconnect', () => {
      /* (v1.16.0·①生命周期) 多端在线：最新连接断开但旧连接还在时，
         旧版直接删 onlineMap 广播离线（人还在却显示离线、离线推送误发）。
         现把 onlineMap 切回剩余连接。 */
      let remaining = null;
      try {
        const set = connsByUser.get(uid);
        if (set) { set.delete(socket.id); if (set.size) remaining = set.values().next().value; else connsByUser.delete(uid); }
      } catch {}
      if (onlineMap.get(uid) === socket.id) {
        if (remaining) onlineMap.set(uid, remaining); else onlineMap.delete(uid);
      }
      /* (v1.16.1·③) 通话中断线通知对端：媒体所在 socket 断开、或该账号全部连接
         都断开时结束会话（旧版对端界面永远停在「通话中」、摄像头/麦克风不释放）。 */
      try {
        const sess = callSessions.get(uid);
        if (sess && (sess.sock[uid] === socket.id || !remaining)) {
          const peer = callPeerOf(sess, uid);
          dropCallSession(sess);
          io.to('room:user:' + peer).emit('call:hangup', { from: uid, callId: sess.id, reason: 'peer-disconnected' });
          if (sess.state === 'ringing') io.to('room:user:' + sess.b).emit('call:cancel', { from: sess.a, reason: 'caller-disconnected' });
        }
      } catch {}
      io.emit('presence:update', { userId: uid, online: onlineMap.has(uid) });
    });
  });
}

module.exports = { initSocket };
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
