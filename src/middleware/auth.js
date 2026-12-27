/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const jwt = require('jsonwebtoken');
const db = require('../db');
const JWT_SECRET = process.env.JWT_SECRET || require('crypto').randomBytes(48).toString('hex'); // 未设置时用进程内随机值，绝不用已知兜底密钥（server 启动校验会先拒绝弱/缺失密钥）

function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ code: 401, msg: '未登录' });
  try {
    // (R1) 算法白名单防 alg 混淆；新令牌带 iss/aud 时严格校验，旧令牌（无 iss/aud）兼容放行
    // (性能优化5) 入口中间件已验过同一令牌则复用 payload（token 逐字比对防串），
    // 未走入口（如单测直调）才现验；验签失败的 null 同样复用 → 走下方 catch 回 401。
    let payload;
    if (req._xcJwtToken === token && 'jwtPayload' in req) {
      if (!req.jwtPayload) throw new Error('invalid token');
      payload = req.jwtPayload;
    } else {
      payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    }
    if (payload.iss && payload.iss !== 'xiaochat') return res.status(401).json({ code: 401, msg: '登录已过期' });
    if (payload.aud && payload.aud !== 'xiaochat-user') return res.status(401).json({ code: 401, msg: '登录已过期' });
    if (payload.vault || payload.purpose) return res.status(401).json({ code: 401, msg: '登录已过期' }); // (v1.15.2) 专用令牌不得当登录令牌
    const user = db.prepare('SELECT id, status, banned_until, token_version, loan_frozen, role, last_active_at FROM users WHERE id=?').get(payload.uid);
    if ((payload.tv || 0) !== (user ? (user.token_version || 0) : 0)) return res.status(401).json({ code: 401, msg: '登录已失效（已被强制下线）' });
    if (!user) return res.status(401).json({ code: 401, msg: '账号不存在' });
    if (user.status === 'banned' && user.banned_until && user.banned_until <= Date.now()) {
      db.prepare("UPDATE users SET status='active', banned_until=0 WHERE id=?").run(user.id);
      user.status = 'active';
    }
    if (user.status === 'banned') return res.status(403).json({ code: 403, msg: '账号已被封禁' });
    if (user.status !== 'active') return res.status(403).json({ code: 403, msg: '账号已注销或不可用' });
    // 贷款逾期冻结：只放行还款/查账/看自己的信息，其余功能全部停用（管理员后台可解冻）
    // (J) 站长豁免：存量 loan_frozen 标记对站长不生效并自愈清除，站长不能被自己的系统锁在门外
    if (user.loan_frozen && require('../utils/risk').isOwnerRow(user)) {
      try { db.prepare('UPDATE users SET loan_frozen=0 WHERE id=?').run(user.id); } catch {}
      user.loan_frozen = 0;
    }
    if (user.loan_frozen) {
      const p = req.originalUrl || '';
      const allowed = p.startsWith('/api/loan') || p.startsWith('/api/wallet/me') || p.startsWith('/api/wallet/txns') || p.startsWith('/api/wallet/recharge') || p.startsWith('/api/auth/me');
      if (!allowed) return res.status(403).json({ code: 403, msg: '⛔ 账户因贷款逾期已被冻结，请先到钱包→贷款还清欠款解冻，或联系管理员', loan_frozen: true });
    }
    req.userId = user.id;
    // (R3) 媒体 Cookie 自愈：任意已鉴权请求都补种 xc_media（老会话升级后首个 API 调用即恢复图片访问）
    try {
      const { cookieValid, cookieHeader } = require('../utils/media');
      if (!cookieValid(req)) res.setHeader('Set-Cookie', cookieHeader(user.id, req));
    } catch {}
    // 活跃时间只做展示用：60 秒内不重复写，避免每个请求都抢 SQLite 写锁（高并发下是无谓串行点）
    if (!user.last_active_at || Date.now() - user.last_active_at > 60000) {
      db.prepare('UPDATE users SET last_active_at=? WHERE id=?').run(Date.now(), user.id);
    }
    next();
  } catch (e) {
    return res.status(401).json({ code: 401, msg: '登录已过期' });
  }
}
module.exports = { auth, JWT_SECRET };
