/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
require('dotenv').config();
const express = require('express');
/* v1.23.57 async handler 全局兜底：Express4 不转发 async 拒绝，统一包装 Router/app 的 handler，
   拒绝转 next(err) 进全局错误处理，防请求悬挂/未处理拒绝。错误处理中间件(length=4)不包。 */
(function patchAsyncHandlers() {
  const wrap = fn => {
    if (typeof fn !== 'function' || fn.length >= 4 || fn.__xcAsyncWrapped) return fn;
    const w = function (req, res, next) {
      try { const r = fn.call(this, req, res, next); if (r && typeof r.catch === 'function') r.catch(next); }
      catch (e) { next(e); }
    };
    w.__xcAsyncWrapped = true;
    /* fix1299 保留原函数引用与 Router.stack:此前 app.use(router) 被包装后
       layer.handle.stack 丢失,OpenAPI 路由栈遍历只能看到直挂路由 */
    w.__xcOriginal = fn;
    if (fn.stack) w.stack = fn.stack;
    return w;
  };
  const patch = proto => {
    for (const m of ['get','post','put','delete','patch','all','use']) {
      const orig = proto[m]; if (!orig || orig.__xcPatched) continue;
      const patched = function (...args) { return orig.apply(this, args.map(a => Array.isArray(a) ? a.map(wrap) : wrap(a))); };
      patched.__xcPatched = true; proto[m] = patched;
    }
  };
  try { patch(Object.getPrototypeOf(express.Router())); } catch {}
  try { patch(express.application); } catch {}
})();
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const db = require('./db'); // 建表
const { initSocket } = require('./sockets');

const app = express();
app.set('json replacer', (k, v) => typeof v === 'bigint' ? v.toString() : v);
app.set('trust proxy', false); // (26) 真实 IP 不再用 express 的 trust proxy（无条件信任 XFF 可被直连伪造），改由 utils/realip 中间件按可信跳规则解析并覆写 req.ip
const server = http.createServer(app);
/* (v1.16.1·③长连接) 心跳空闲拉长：默认 pingInterval 25s/pingTimeout 20s，
   手机后台 WebView 定时器被节流时易误判掉线又疯狂重连。30s/30s 减少唤醒与
   误杀；真断线由客户端 online/visibility 事件 + 指数退避重连 + 增量同步兜底，
   不靠心跳抢时间。perMessageDeflate 关：小消息压缩收益低、2 核机 CPU 更贵。 */
const io = new Server(server, {
  /* 5.0.48 安全加固：Socket.IO 默认 CORS 全开，收紧为本站+APK本地源（无Origin的原生客户端放行） */
  cors: { origin: (origin, cb) => cb(null, !origin || origin === (process.env.SITE_URL||'').replace(/\/$/,'') || origin === 'https://appassets.androidplatform.net' || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)), credentials: true },
  maxHttpBufferSize: 5e6,
  pingInterval: 30000,
  pingTimeout: 60000, /* v1.23.26 polling 降级单独放行：弱网/校园网阻断 websocket 时长轮询不被心跳误杀 */
  transports: ['websocket', 'polling'],
  allowUpgrades: true,
  httpCompression: false,
  /* 5.0.174 握手前鉴权：无有效 ticket/token/lanKey 直接拒绝，不发 sid */
  allowRequest: (req, cb) => {
    try {
      const u = new URL(req.url, 'http://x');
      if (u.searchParams.get('sid')) return cb(null, true); // 已建立会话后续包
      const ticket = u.searchParams.get('ticket') || '';
      const lan = u.searchParams.get('lanKey') || '';
      if (lan && lan.length >= 6 && lan.length <= 64) return cb(null, true);
      if (ticket && require('./utils/tokens').peekWsTicket(ticket)) return cb(null, true);
      const qt = u.searchParams.get('token') || '';
      if (qt) { try { const jwt=require('jsonwebtoken'); const {JWT_SECRET}=require('./middleware/auth');
        const pl=jwt.verify(qt,JWT_SECRET,{algorithms:['HS256']});
        const user=db.prepare('SELECT id,status,token_version FROM users WHERE id=?').get(pl.uid);
        if(user&&user.status==='active'&&(pl.tv||0)===(user.token_version||0))return cb(null,true); } catch {} }
      return cb('unauthorized', false);
    } catch { return cb('unauthorized', false); }
  },
  perMessageDeflate: false,
});

app.disable('x-powered-by');
const perf1171=require('./utils/perf1171');
app.get('/api/perf/ping', perf1171.fastPing); // v1.17.1 绕过重中间件直达
app.use(perf1171.serverTimingMiddleware); // v1.17.1 全接口 Server-Timing
app.use(require('./utils/latency1172').statsMiddleware); // v1.17.2 接口P95/HTTP版本统计+附加限流闸（后台延迟面板）
// (26) 真实客户端 IP 解析（CF 回源/防 XFF 伪造）：必须排在所有读 req.ip 的中间件之前
app.use(require('./routes/fix1272').safeJson); // v1.23.41 BigInt安全序列化
app.use(require('./routes/fix1252').traceMiddleware); // v1.23.22 traceId全链路
app.use(require('./utils/realip').middleware);
app.use(require('./routes/site-stats').trackingMiddleware); // 5.0.46 网站数据总览访客/活跃记录
app.use(require('./routes/fix1277').guard); // v1.23.46 路径规范化/蜜罐/后台CSRF+no-store
app.use(require('./routes/security1248').hostGuard); app.use(require('./routes/security1248').staticGuard);
// 安全响应头（防点击劫持、MIME 嗅探等）
/* v1.23.56 YesPlayMusic 内嵌：只放行后台已配置且校验过的服务 origin（5 秒缓存），
   未配置/关闭不放行；http 地址在 https 页面仍受混合内容限制，前端保留浏览器打开。 */
let _ypmCache = { at: 0, origin: '' };
function yesPlayMusicOrigin() {
  if (Date.now() - _ypmCache.at < 5000) return _ypmCache.origin;
  let origin = '';
  try {
    const rows = db.prepare("SELECT key, value FROM music_config WHERE key IN ('yesplaymusic_enabled','yesplaymusic_url')").all();
    const m = {};
    for (const r of rows) { try { m[r.key] = JSON.parse(r.value); } catch { m[r.key] = r.value; } }
    if (Number(m.yesplaymusic_enabled == null ? 1 : m.yesplaymusic_enabled) && m.yesplaymusic_url) {
      const u = new URL(String(m.yesplaymusic_url));
      if (['http:', 'https:'].includes(u.protocol) && !u.username && !u.password) origin = u.origin;
    }
  } catch {}
  _ypmCache = { at: Date.now(), origin };
  return origin;
}
/* v1.23.57 CSP 内联收紧：启动时计算本站 HTML 内联 script/style 块 SHA-256 白名单，
   script-src/script-src-elem 不再带 unsafe-inline（注入的 script 块跑不起来）；
   style-src/style-src-elem/style-src-attr 保留 unsafe-inline：全站数千处 style= 属性与
   58 个模块运行时注入 <style> 块，哈希白名单只覆盖 HTML 内联块，收紧为 'none'/纯哈希
   会把定位/显隐样式整片拦掉（2026-12-26 实测卡片错位、弹窗漂移根因之一）。 */
function inlineHashes1290(tag) {
  const crypto = require('crypto'); const out = new Set();
  for (const f of ['public/index.html','public/admin/index.html','public/privacy.html','public/terms.html']) {
    try {
      const html = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
      const re = new RegExp('<' + tag + '(\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>', 'gi');
      let m; while ((m = re.exec(html))) {
        if (tag === 'script' && /\bsrc\s*=/.test(m[1] || '')) continue;
        if (!m[2].trim()) continue;
        out.add("'sha256-" + crypto.createHash('sha256').update(m[2], 'utf8').digest('base64') + "'");
      }
    } catch {}
  }
  return [...out].join(' ');
}
const CSP_SCRIPT_HASHES = inlineHashes1290('script');
const CSP_STYLE_HASHES = inlineHashes1290('style');
const CSP_BASE = "default-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; report-uri /api/sec1248/csp-report; img-src 'self' data: blob: https:; media-src 'self' blob: https:; frame-src https://www.openstreetmap.org; style-src 'self' 'unsafe-inline' " + CSP_STYLE_HASHES + "; style-src-elem 'self' 'unsafe-inline' " + CSP_STYLE_HASHES + "; style-src-attr 'unsafe-inline'; script-src 'self' " + CSP_SCRIPT_HASHES + " https://webapi.amap.com; script-src-elem 'self' " + CSP_SCRIPT_HASHES + " https://webapi.amap.com; script-src-attr 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' ws: wss: https://webapi.amap.com https://restapi.amap.com https://api.mymemory.translated.net https://nominatim.openstreetmap.org";
/* 5.0.182 全站 429 统一带 Retry-After 头 + retry_after 字段：各限流点只写业务文案，
   漏写恢复时间时这里兜底（body.retry_after 优先，默认 60 秒），前端据此倒计时。 */
app.use((req, res, next) => {
  const origJson = res.json.bind(res);
  res.json = function (body) {
    try {
      if (res.statusCode === 429 && body && typeof body === 'object') {
        const ra = Math.max(1, Number(body.retry_after || body.retryAfter) || 60);
        body.retry_after = ra;
        if (!res.getHeader('Retry-After')) res.setHeader('Retry-After', String(ra));
      }
    } catch {}
    return origJson(body);
  };
  next();
});
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // 隐私政策/服务协议要在站内弹窗里用 iframe 同源内嵌（openPolicy）：原 frame-src 没给 'self'，
  // 同源内嵌被 CSP 拦成 ERR_BLOCKED_BY_CSP。只对这两页放行 frame-ancestors 'self'，
  // 并只在外壳页（首页）给 frame-src 加 'self' 允许嵌入本站页面；其余路径/指令一律不变。
  let csp = CSP_BASE;
  if (req.path === '/privacy.html' || req.path === '/terms.html') {
    csp += "; frame-ancestors 'self'";
  } else { csp += "; frame-ancestors 'none'"; if (req.path === '/' || req.path === '/index.html') {
    const ypm = yesPlayMusicOrigin();
    csp = csp.replace('frame-src https://www.openstreetmap.org', "frame-src 'self' https://www.openstreetmap.org" + (ypm ? ' ' + ypm : ''));
  } }
  /* v1.23.21 后台页 CSP 收紧：script-src-elem 只允许同源外置脚本（内联 script 块已外置到
     admin-boot1251.js），注入的 <script> 跑不起来；内联事件属性暂由 script-src-attr 放行
     （admin.js 大量 onclick，逐页事件委托改造中），Trusted Types 报告模式延续观察。 */
  if (req.path === '/admin' || req.path.startsWith('/admin/')) {
    /* v1.23.22 CSP nonce 推进：每请求随机 nonce 写入 res.locals，script-src 带 nonce，
       内联 script 块无 nonce 跑不起来；事件属性暂保留（逐页委托改造中） */
    res.locals.cspNonce = require('crypto').randomBytes(16).toString('base64'); /* v1.23.57 后台与前台同走哈希白名单 */
  }
  res.setHeader('Content-Security-Policy', csp);
  /* v1.23.51 CSP上报风暴根治：移除 Trusted-Types report-only 头（内联脚本每页自激上报），保留强制CSP */
  res.setHeader('Cross-Origin-Opener-Policy','same-origin'); res.setHeader('Cross-Origin-Resource-Policy','same-site'); res.setHeader('X-DNS-Prefetch-Control','off'); if(req.path.startsWith('/uploads/')) res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox"); res.setHeader('X-Permitted-Cross-Domain-Policies','none');
  if (!res.getHeader('Strict-Transport-Security')) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload'); // (v1.16.5) 只发一份，防反代叠加重复
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
  next();
});
// (24) 信息泄露 & 目录扫描防护（模块4）：敏感后缀/爆破路径/路径穿越一律 403，不暴露版本与真实路径；
// 扫描工具 UA（dirsearch/gobuster/ffuf/nikto/nmap/sqlmap/masscan/zgrab）直接拦截；
// curl/wget/python-requests 等双用 UA 仅在命中敏感路径或 404 爆破时才处置，避免误伤正常运维脚本。
// 注意：.zip 不在拦截后缀内（站内有正常 zip 下载）；部署包/文件中心下载走业务接口鉴权，不受影响。
const sec24 = require('./utils/sec24');
/* 验证码/解锁白名单（防死锁，报告整改）：只放行验证码取图/校验本身与邮件解锁，
   不放行登录/支付。实际路径：滑块 /api/captcha/slide/new|verify（fix1278 挂 /api）、
   图形 /api/sec24/captcha(+/verify)、数学 /api/f22/security/captcha(+/verify|/required)、
   邮箱人机 /api/auth/email/human-challenge|human-verify、
   邮件解锁 /api/auth/email-unlock/* 与 /admin/api/auth/email-unlock/*（接口另一子任务做，此处预留豁免）。
   入参可为全路径或已剥 /api 的 req.path；带挂载剥离的层（tierLimit/captchaGate/rateLimit）用 originalUrl 版。 */
const CAPTCHA_UNLOCK_RE = /^\/(api\/captcha(\/|$)|api\/sec24\/captcha(\/|$)|api\/f22\/security\/captcha(\/|$)|api\/auth\/email\/human-[a-z-]+|api\/auth\/email-unlock(\/|$)|admin\/api\/auth\/email-unlock(\/|$))/;
function isCaptchaUnlockPath(p) {
  p = String(p || '').split('?')[0];
  const full = (p.startsWith('/api/') || p === '/api' || p.startsWith('/admin/')) ? p : '/api' + p;
  return CAPTCHA_UNLOCK_RE.test(full);
}
function isCaptchaUnlockReq(req) { return isCaptchaUnlockPath(req.originalUrl || req.path || ''); }
app.use((req, res, next) => {
  if (isCaptchaUnlockReq(req)) return next(); // 敏感路径/扫描 UA 拦截不拦验证码与解锁，防「要验证却进不了验证」死锁
  if (!sec24.on('leak_enabled', '1')) return next();
  const ua = req.headers['user-agent'] || '';
  const hardScanner = /dirsearch|gobuster|ffuf|nikto|nmap|sqlmap|masscan|zgrab/i.test(ua);
  if (hardScanner) {
    sec24.alert('scan', '扫描工具 UA 拦截：' + String(ua).slice(0, 80) + ' 访问 ' + req.path, { ip: req.ip });
    sec24.flagCaptcha(req.ip);
    return res.status(403).json({ msg: 'Forbidden' });
  }
  const hit = sec24.sensitivePathHit(req.path);
  if (hit) {
    sec24.alert('leak', '敏感路径拦截[' + hit + ']：' + req.path + ' UA=' + String(ua).slice(0, 60), { ip: req.ip });
    sec24.flagCaptcha(req.ip);
    return res.status(403).json({ msg: 'Forbidden' });
  }
  next();
});
// gzip 压缩：页面与接口传输体积大幅下降，弱网更流畅
/* (37·J6) SSE 必须绕过 compression：压缩中间件会缓冲小块写入，后台灵动岛的 /stream
   心跳（: ping 注释行）被压在缓冲里发不出去，经 1Panel 反代时连接被当成空闲连接掐断，
   客户端陷入无限重连循环（线上实测胶囊长期显示「正在自动重连」）。按路径 + 内容类型双重跳过。 */
/* (性能优化5) JWT 只验一次挂 req 复用：此前 IDOR/留存/分级限流/维护模式/路由 auth
   每请求最多验 5 次同一令牌。现统一在入口验一次（只验签名不判权，失败挂 null 不拦截，
   是否放行仍由各路由 auth 按原口径决定），下游读 req.jwtPayload 复用。 */
app.use((req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/admin/api/')) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    req._xcJwtToken = token;
    req.jwtPayload = null;
    if (token) {
      try { req.jwtPayload = Object.freeze(require('jsonwebtoken').verify(token, require('./middleware/auth').JWT_SECRET, { algorithms: ['HS256'] })); } catch {}
    }
  }
  next();
});
const compressionMw = require('compression');
app.use(compressionMw({
  level: 6, threshold: 512, /* (v1.12) 接口/静态传输再压一截 */
  filter: (req, res) => {
    if (req.path && req.path.endsWith('/stream')) return false;
    const ct = res.getHeader('Content-Type');
    if (ct && String(ct).includes('text/event-stream')) return false;
    return compressionMw.filter(req, res);
  },
}));
// CORS：只允许同源（本站页面），不开放给外部站点
app.use(cors({ origin: (origin, cb) => cb(null, !origin) }));
/* (v1.9.0) 云备份/传输中转的 base64 密文远超全局 2mb：这两组路径先用大上限解析
   （body-parser 解析后置 _body，全局解析器自动跳过）；实际单包/chunk 上限在路由内校验。
   (排查 M8) 鉴权前置 + Content-Length 预检：未登录/超限请求不进 160MB JSON 解析，
   合法大包（带登录令牌、长度在限内）不受影响。 */
app.use(['/api/backup', '/api/transfer'], (req, res, next) => {
  const len = Number(req.headers['content-length'] || 0);
  if (len > 160 * 1024 * 1024) return res.status(413).json({ code: 413, msg: '请求包过大，请分批备份/传输或联系站长调高上限' });
  return require('./middleware/auth').auth(req, res, next);
}, express.json({ limit: '160mb' }));
app.use('/api/v113/face/photos', require('./middleware/auth').auth, express.json({ limit: '12mb' })); // (v1.13) 四姿态原图 dataUrl
app.use(express.json({ limit: '2mb', verify:(req,res,buf)=>{req.rawBody=buf.toString('utf8')} })); // v1.17 签名rawBody
// (v1.16.0·①) 请求体归一化：null/数组/标量 JSON 统一成 {}，防各路由 req.body.xxx 抛错 500
app.use(require('./utils/validate').normalizeBody);
app.use((req, res, next) => { /* fix1297 全站幂等单键:请求头稳定键改写请求体三字段,只认体键的业务层(fx/股权/理财等)重试不再重复扣款 */
  try { const h = req.headers['idempotency-key']; if (h && req.body && typeof req.body === 'object' && !Array.isArray(req.body)) { const k = String(h).trim(); if (/^[A-Za-z0-9._:-]{8,128}$/.test(k)) { req.body.idem_key = k; req.body.idempotency_key = k; req.body.idem = k; } } } catch {}
  next();
});
app.use('/api', require('./routes/guard1280').paramGuard); // v1.23.47 参数校验（原型污染/深度/超长）
app.use(require('./routes/perf121').timingMiddleware);
app.use('/api', require('./utils/disk-gate1290').diskGate); /* v1.23.57 磁盘水位闸 */
app.use('/admin/api', require('./utils/disk-gate1290').diskGate);
const v113b = require('./routes/v113b');
app.use(v113b.latencyTimingMiddleware); // (v1.13) 接口耗时采样 // (v1.12.1) 接口耗时实测（加速引擎后台概览）
// (23) 安全管控中心 IP 黑名单：名单内 IP 访问 /api 直接 403（策略开关 sec_ip_blacklist，后台可关）
app.use('/api', require('./routes/security').ipGuard);
// CSRF 防护：写操作若带 Origin/Referer，必须同源（防恶意网站借用户登录态偷偷发请求）
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin || req.headers.referer;
  if (!origin) return next();
  try {
    const host = new URL(origin).host;
    if (host !== req.headers.host) return res.status(403).json({ msg: '跨站请求已被拦截（CSRF 防护）' });
  } catch { return res.status(403).json({ msg: '请求来源异常' }); }
  next();
});
// (R1) 密钥强制：未设置/占位值/弱密钥直接拒绝启动——公开占位值等于没锁门，只警告拦不住误部署。
// 拒绝清单：已知占位值（含 docker-compose 里 ${JWT_SECRET:?...} 表达式被误抄进 .env 的字面值，
// 按 sha256 比对不把占位原文写进代码）、含 placeholder/change/example/中文提示语、含空白、
// 长度<32、字符种类过少（重复填充）。本地调试确需绕过时显式设置 ALLOW_WEAK_JWT_SECRET=1
// （生产环境 NODE_ENV=production 时该开关无效，防误开上线）。
const JWT_PLACEHOLDER_HASHES = new Set([
  'e113dfc5998bf5e9d17f71fc679b48a4327b2f36904edb8766060760e330734c', // compose 插值表达式字面值
]);
function jwtSecretWeak(v) {
  if (!v || typeof v !== 'string') return '未设置';
  if (v.length < 32) return '长度不足 32 字符';
  if (/\s/.test(v)) return '含空白字符（疑似提示语占位值）';
  if (JWT_PLACEHOLDER_HASHES.has(require('crypto').createHash('sha256').update(v).digest('hex'))) return '为已知占位值';
  if (/change[-_ ]?me|placeholder|your[-_ ]?(jwt|secret)|example|please[-_ ]?change|default[-_ ]?secret/i.test(v)) return '含占位关键词';
  if (/[\u4e00-\u9fff]/.test(v)) return '含中文（疑似提示语占位值）';
  if (new Set(v).size < 10) return '字符种类过少（疑似重复填充的弱密钥）';
  return '';
}
{
  const weak = jwtSecretWeak(process.env.JWT_SECRET);
  if (weak) {
    if (process.env.ALLOW_WEAK_JWT_SECRET === '1' && process.env.NODE_ENV !== 'production') {
      console.warn('⚠️ 警告：JWT_SECRET 弱/缺失（' + weak + '），但 ALLOW_WEAK_JWT_SECRET 已显式放行（仅限本地调试）。');
    } else {
      console.error('❌ 拒绝启动：JWT_SECRET ' + weak + '。请在 .env 里设置随机长字符串（≥32 字符），生成：node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');
      process.exit(1);
    }
  }
}

app.use(require('./routes/ops3').apiMonitor);
app.use(require('./routes/ops4-sys').ipGuard); // (v1.6.0) IP风控拦截 // (v1.5.0) 接口监控：耗时/错误/高频统计与自动限流

// 全局 API 限流 v1.23.20 双层结构（50用户峰值报告整改）：
//   IP 层 100次/秒（只防灾，校园网/CGNAT 50人共享出口不误伤）；
//   账号层写 10次/秒、读（GET/HEAD）30次/秒（已登录按 uid；未登录按 IP+账号标识）。
//   读放宽根源：股票等首屏单页并行拉十余个 GET，10/秒账号桶必撞 429 白屏刷屏；
//   写仍 10/秒防刷量/双花。读桶独立计数，不与写互相挤占。
// 后台可配 rl_ip_per_sec / rl_user_per_sec（写）/ rl_user_read_per_sec（读，默认 30）。
// 登录/注册不进全局桶（自有分级限流+冷却），业务高峰不再连带登不上。429 带 rate_scope 区分文案。
const apiHits = new Map(), apiIpHits = new Map();
const rateIdentity = req => (req.jwtPayload && req.jwtPayload.uid) ? 'u:' + req.jwtPayload.uid : 'ip:' + (req.ip || '');
const RL_MULT = process.env.XC_API_RATE_LIMIT ? Math.max(1, Number(process.env.XC_API_RATE_LIMIT) / 600) : 1; // 测试旋钮等比放大，生产=1
function rl429(res, scope) {
  return res.status(429).json(scope === 'ip'
    ? { msg: '这片网络使用人数太多，稍后再试', code: 'RATE_LIMITED_IP', rate_scope: 'ip', retry_after: 1 }
    : { msg: '你操作太快，稍等一下', code: 'RATE_LIMITED_ACCOUNT', rate_scope: 'account', retry_after: 1 });
}
app.use('/api', (req, res, next) => {
  if (isCaptchaUnlockReq(req)) return next(); // 验证码/解锁不进全局桶，防 429 套娃（验证码自身有每分钟 10 次限流）
  if (/^\/auth\/(login|register|refresh)/.test(req.path)) return next(); // 登录注册独立桶
  const now = Date.now();
  const ipMax = Math.max(10, sec24.num('rl_ip_per_sec', 100)) * RL_MULT;
  const ipArr = (apiIpHits.get(req.ip || '') || []).filter(t => now - t < 1000);
  if (ipArr.length >= ipMax) return rl429(res, 'ip');
  const uid = req.jwtPayload && req.jwtPayload.uid;
  const acct = String((req.body && (req.body.account || req.body.email)) || '').trim().toLowerCase().slice(0, 80);
  const isRead = req.method === 'GET' || req.method === 'HEAD';
  const key = (uid ? 'u:' + uid : 'ip:' + (req.ip || '') + (acct ? ':a:' + acct : '')) + (isRead ? ':r' : ':w');
  const userMax = (isRead
    ? Math.max(5, sec24.num('rl_user_read_per_sec', 30))
    : Math.max(2, sec24.num('rl_user_per_sec', 10))) * RL_MULT;
  const arr = (apiHits.get(key) || []).filter(t => now - t < 1000);
  if ((uid || acct) && arr.length >= userMax) return rl429(res, 'account'); /* 未登录无账号标识只走IP层 */
  ipArr.push(now); apiIpHits.set(req.ip || '', ipArr);
  arr.push(now); apiHits.set(key, arr);
  next();
});

// (24) IDOR 封禁执行：窗口内多次越权/枚举被拒的账号，其资源类请求被临时限制
app.use('/api', (req, res, next) => {
  if (isCaptchaUnlockReq(req)) return next(); // 验证码/解锁豁免 IDOR 层，防死锁
  try {
    // 此层在各路由 auth 之前，先解 JWT 拿 uid（与路由内 noteDenied 的账号口径对齐），解不出再按 IP 判
    const uid = (req.jwtPayload && req.jwtPayload.uid) || 0; // (性能优化5) 复用入口已验 payload
    if (sec24.idorBlocked({ userId: uid, ip: req.ip })) return res.status(429).json({ msg: '访问异常，已被临时限制，请稍后再试' });
  } catch {}
  next();
});
// (R-retention) 活跃打点：解 JWT 拿 uid，按路径前缀记 daily_activity（'app'=当日活跃 + 功能名），
// INSERT OR IGNORE 每天每人每功能一行；纯统计用途，异常一律吞掉不影响主链路。
const RET_FEATURE_MAP = [
  ['/messages', 'chat'], ['/groups', 'chat'], ['/moments', 'moments'],
  ['/wallet', 'wallet'], ['/deposit', 'wallet'], ['/loan', 'wallet'], ['/tax', 'wallet'],
  ['/stock', 'stock'], ['/classes', 'class'], ['/novels', 'novel'], ['/f32', 'music'],
  ['/chess', 'chess'], ['/f10', 'live'], ['/checkin', 'checkin'],
  ['/shop', 'shop'], ['/membership', 'shop'], ['/merchant', 'merchant'],
];
app.use('/api', (req, res, next) => {
  try {
    if (req.jwtPayload) {
      const uid = req.jwtPayload.uid;
      if (uid) {
        const R = require('./utils/retention');
        R.track(uid, 'app');
        for (const [pfx, feat] of RET_FEATURE_MAP) {
          if (req.path === pfx || req.path.startsWith(pfx + '/')) { R.track(uid, feat); break; }
        }
      }
    }
  } catch {}
  next();
});
// (24) 过载降级：CPU/内存超阈值时自动关非核心（动态/留言墙/统计），保聊天与支付
const DEGRADE_MAP = { moments: ['/moments'], wall: ['/wall'], stats: ['/f27', '/f14'] }; // req.path 已剥离 /api 挂载前缀
app.use('/api', (req, res, next) => {
  try {
    const items = sec24.degradedItems();
    for (const it of items) {
      const prefixes = DEGRADE_MAP[it] || [];
      if (prefixes.some(pfx => req.path.startsWith(pfx))) {
        return res.status(503).json({ msg: '当前访问量较大，该功能暂时降级，请稍后再试（聊天与支付不受影响）' });
      }
    }
  } catch {}
  next();
});
// (24) 分级限流：关键接口按身份分级（VIP 配额×倍数，后台可配）；超限置验证码标记
const tierHits = new Map();
function tierLimit(settingKey, dflt, opts = {}) {
  return (req, res, next) => {
    if (isCaptchaUnlockReq(req)) return next(); // 验证码/解锁豁免分级限流，防 429 套娃
    // (R9) 测试环境旋钮 XC_TIER_LIMIT_MULT（默认 1，生产口径不变）：单 IP 自动化套件流量会触发分级限流，
    // 与 XC_API_RATE_LIMIT 同思路，仅测试脚本显式设置时放大配额，不削弱线上防护。
    let max = sec24.num(settingKey, dflt) * (Number(process.env.XC_TIER_LIMIT_MULT) || 1);
    try {
      if (req.jwtPayload) {
        const u = db.prepare('SELECT vip_until, vip_level FROM users WHERE id=?').get(req.jwtPayload.uid);
        if (u && u.vip_until > Date.now() && (u.vip_level || 0) >= 1) max = max * sec24.num('rl_vip_mult', 2);
      }
    } catch {}
    const ident = rateIdentity(req); /* v1.23.19 已登录按 uid、未登录按 IP */
    if (sec24.captchaPassed && sec24.captchaPassed(ident)) max = max * 3;
    const key = ident + ':' + settingKey;
    const now = Date.now();
    const arr = (tierHits.get(key) || []).filter(t => now - t < 60000);
    if (arr.length >= max) {
      sec24.flagCaptcha(ident);
      sec24.alert('ddos', '分级限流触发[' + settingKey + ']：IP ' + req.ip + ' 1 分钟内超 ' + max + ' 次', { ip: req.ip });
      return res.status(429).json({ msg: (req.jwtPayload&&req.jwtPayload.uid)?'你操作太快，稍等一下':'这片网络使用人数太多，稍后再试', code: 'RATE_LIMITED', rate_scope: (req.jwtPayload&&req.jwtPayload.uid)?'account':'ip', need_captcha: true });
    }
    arr.push(now);
    tierHits.set(key, arr);
    next();
  };
}
// (24) 验证码网关：IP 被标记后，敏感写接口必须先过站内图形验证码（通过后 10 分钟放行，按 IP 服务端记录）
function captchaGate(req, res, next) {
  if (isCaptchaUnlockReq(req)) return next(); // 验证码/解锁本身永不被验证码网关拦，防死锁
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  // (R9) 测试环境旋钮 XC_CAPTCHA_GATE=off（默认 on，生产口径不变）：套件自身的安全探测（404/敏感路径）
  // 会把同 IP 标记需人机验证，后段正常注册用例被误伤；仅测试脚本显式关闭，线上网关始终生效。
  if (process.env.XC_CAPTCHA_GATE === 'off') return next();
  try {
    if (sec24.captchaRequired(rateIdentity(req))) { /* v1.23.19 验证码标记按身份不按共享 IP */
      return res.status(429).json({ msg: '这片网络使用人数太多，请先完成人机验证后重试', code: 'NEED_CAPTCHA', rate_scope: 'ip', need_captcha: true });
    }
  } catch {}
  next();
}
app.use('/api/auth/login', captchaGate);
app.use('/api/auth/register', captchaGate);
app.use('/api/account/email/send-code', captchaGate);
app.use('/api/auth/email/send-code', captchaGate); /* 5.0.163 邮箱验证码发码同人机门 */
app.use('/api/auth/password/reset-request', captchaGate);
app.use('/api/upload', tierLimit('rl_upload_max', 120)); /* v1.23.20 上传按uid计120/分，九宫格批量传图不误伤，单账号刷上传仍被卡 */
app.use('/api/qrcode/pay-submit', captchaGate);
app.use('/api/qrcode/pay-submit', tierLimit('rl_pay_max', 30));
app.use('/api/pay', captchaGate);
app.use('/api/pay', tierLimit('rl_pay_max', 30));
app.use('/api/qrcode/info', tierLimit('rl_scan_max', 60));

// 维护模式：开启后普通用户 API 全部 503，管理员与后台不受影响
app.use('/api', (req, res, next) => {
  if (isCaptchaUnlockReq(req)) return next(); // 验证码/解锁豁免维护模式，防维护期解不了锁
  try {
    const settings = require('./utils/site-settings'); // (性能优化5) 5s TTL 缓存，维护开关最多滞后 5s
    if (settings.get('maintenance') !== '1') return next();
    if (req.path.startsWith('/admin') || req.path === '/announcements/latest') return next();
    const wl = settings.get('maintenance_ips');
    if (wl && wl.split(',').map(x => x.trim()).filter(Boolean).includes(req.ip)) return next();
    const payload = req.jwtPayload;
    if (payload && payload.uid) {
      const u = db.prepare('SELECT role FROM users WHERE id=?').get(payload.uid);
      if (u && (u.role === 'admin' || u.role === 'owner')) return next();
    }
    return res.status(503).json({ msg: '站点维护中，请稍后再来 🛠' });
  } catch { return res.status(503).json({ msg: '站点维护中，请稍后再来 🛠' }); }
});

// 简易限流：登录/注册接口防爆破（单机内存计数）
const hits = new Map();
function rateLimit(windowMs, max) {
  return (req, res, next) => {
    if (isCaptchaUnlockReq(req)) return next(); // 验证码/解锁（含 /admin/api/auth/email-unlock/* 预留）豁免此限流层
    /* v1.23.19 未登录接口按 IP+账号计：校园网一人注册/登录失败不拖累全班；
       已登录（如 refresh 带令牌）按 uid 计。账号归一防大小写变体。 */
    const acct = String((req.body && (req.body.account || req.body.email)) || '').trim().toLowerCase().slice(0, 80);
    const who = (req.jwtPayload && req.jwtPayload.uid) ? 'u:' + req.jwtPayload.uid
      : 'ip:' + (req.ip || '') + (acct ? ':a:' + acct : '');
    const key = who + ':' + (req.originalUrl || '').split('?')[0];
    const now = Date.now();
    const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (arr.length >= max) return res.status(429).json({ msg: who.startsWith('u:') ? '你操作太快，稍等一下' : '这片网络使用人数太多，稍后再试', code: who.startsWith('u:') ? 'RATE_LIMITED_ACCOUNT' : 'RATE_LIMITED_IP', rate_scope: who.startsWith('u:') ? 'account' : 'ip' });
    arr.push(now);
    hits.set(key, arr);
    next();
  };
}
/* 限流 Map 周期清理过期键，防只增不删内存泄漏 */
setInterval(() => {
  const t = Date.now();
  for (const m of [apiHits, apiIpHits, tierHits, hits])
    for (const [k, arr] of m) {
      const keep = arr.filter(x => t - x < 60000);
      if (keep.length) m.set(k, keep); else m.delete(k);
    }
}, 5 * 60e3).unref?.();
app.use('/api/auth/login', tierLimit('rl_login_max', 30));
app.use('/api/auth/register', rateLimit(60000, 10));
app.use('/api/auth/refresh', rateLimit(60000, 30)); // (R1) refresh 第四路独立限流，防刷换令牌
app.use('/admin/api/auth/login', rateLimit(60000, 10));
/* (v1.13) 风控冷却统一 30 秒（后台可配）：登录/注册/人脸/验证码/找回密码高频失败后临时冷却 */
const v113 = require('./routes/v113');
app.use('/api/auth/login', v113.cooldownMiddleware('login'));
app.use('/api/auth/register', v113.cooldownMiddleware('register'));
app.use('/api/face/login', v113.cooldownMiddleware('face'));
app.use('/api/account/email/send-code', v113.cooldownMiddleware('captcha'));
app.use('/api/auth/email/send-code', rateLimit(60000, 10));
app.use('/api/auth/email/login-code', rateLimit(60000, 20));
app.use('/api/auth/email/login', rateLimit(60000, 20));
app.use('/api/account/email/reset', v113.cooldownMiddleware('reset'));
app.use('/admin/api/security/unlock-login', (req, res, next) => { // 后台解锁同步清 30 秒冷却
  res.on('finish', () => { if (res.statusCode < 400 && req.body && req.body.account) v113.clearCooldownFor(req.body.account); });
  next();
});

// 静态资源（带缓存，重复访问不重复下载）
/* (v1.16.5) 静态缓存单一口径：setHeaders 里 removeHeader 后只写一份 Cache-Control，
   防 express.static maxAge 与自定义头叠加成重复头（线上实测重复两遍）。
   带 ?v= 版本号的 js/css/图片长缓存 immutable；无版本 js/css 1 天；HTML 永不长缓存。 */
function staticHeaders(res, filePath) {
  const url = res.req ? (res.req.originalUrl || '') : '';
  res.removeHeader('Cache-Control');
  if (/sw1252\.js$|[/\\]sw\.js$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  else if (/\.html$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  else if (/[?&]v=/.test(url)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  else if (/\.(css|js)$/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=86400');
  /* 带宽排查：人脸模型分片无扩展名、视频 mp4/webm 此前落到 1 小时兜底，
     模型合计约 6.5MB 会反复重下。模型/媒体与图片同口径 7 天（到期 ETag 校验）。 */
  else if (/[/\\]face-models[/\\]/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=604800');
  else if (/\.(png|jpe?g|webp|svg|ico|woff2?|mp3|mp4|webm|m4a|ogg|wav)$/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=604800');
  else res.setHeader('Cache-Control', 'public, max-age=3600');
}
/* (性能优化2) Brotli/Gzip 预压缩缓存：文本静态压一次（br q9）缓存复用，
   Accept-Encoding 协商；未命中/不支持编码/Range 时放行给 express.static 原口径。 */
app.use('/tree', require('./routes/tree1238').pageRouter); // v1.23.8 圣诞树分享落地页 /tree/<邀请码>
const precompress = require('./utils/precompress');
const STATIC_ROOTS = [
  { prefix: '/admin/', dir: path.join(__dirname, '../public/admin') },
  { prefix: '/', dir: path.join(__dirname, '../public') },
];
/* v1.23.21 Cache-Control 单一头兜底：拦截后续 setHeader/appendHeader 重复写，
   带 ?v= 的静态资源只发 immutable 长缓存，绝不叠加 no-cache（反代层另见手册）。 */
app.use((req, res, next) => {
  const origSet = res.setHeader.bind(res);
  const cleanCC = v => {
    if (Array.isArray(v)) v = v[v.length - 1];
    v = String(v || '');
    /* 5.0.182 immutable 与 no-cache 冲突只留单一：带 ?v= 长缓存优先 immutable，
       剥掉叠加的 no-cache/no-store（反代/静态层叠加曾致缓存失效或拿旧版） */
    if (/immutable/.test(v) && /(no-cache|no-store)/.test(v)) v = v.split(',').map(s => s.trim()).filter(s => s && s !== 'no-cache' && s !== 'no-store').join(', ');
    return v;
  };
  res.setHeader = function (name, value) {
    if (String(name).toLowerCase() === 'cache-control') value = cleanCC(value);
    return origSet(name, value);
  };
  const origAppend = res.appendHeader ? res.appendHeader.bind(res) : null;
  if (origAppend) res.appendHeader = function (name, value) {
    if (String(name).toLowerCase() === 'cache-control') return origSet(name, cleanCC(value));
    return origAppend(name, value);
  };
  next();
});
app.use(precompress.middleware(STATIC_ROOTS));
app.use(express.static(path.join(__dirname, '../public'), { etag: true, setHeaders: staticHeaders }));
app.use('/admin', express.static(path.join(__dirname, '../public/admin'), { etag: true, setHeaders: staticHeaders }));
const uploadsDir = path.join(__dirname, '../uploads');
['avatar', 'image', 'video', 'file'].forEach(d => fs.mkdirSync(path.join(uploadsDir, d), { recursive: true }));
// (R3) 上传文件不再裸奔：静态服务前加媒体鉴权（Cookie/签名/Bearer 三选一，site_settings uploads_public=1 可放开）
app.use('/uploads', v113b.speedLimitMiddleware('down')); // (v1.13) 性能包下载限速真实生效
app.use('/uploads', require('./utils/media').uploadsGuard);
app.use('/uploads', express.static(uploadsDir, { index: false, maxAge: '7d', immutable: true }));

/* (v1.9.0) 全站数据恢复后、重启前：写请求一律 503（当前进程仍连着旧库 inode，
   放行写入会在重启后丢失）；只读请求照常，站长重启服务后自动解除。 */
app.use((req, res, next) => {
  if (global.__xcRestorePending && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
      && !req.path.startsWith('/api/admin/site-backup') && !req.path.startsWith('/admin/api/site-backup')) {
    return res.status(503).json({ code: 503, msg: '全站数据恢复完成，服务即将重启生效，暂时不能写入，请稍后再试' });
  }
  next();
});

// 用户侧 API
try{const s1170=require('./utils/security1170');app.use(['/api/wallet','/api/auth/login'],s1170.requireSignature({tolerant:true}));}catch(e){console.error('security1170',e.message)}
app.use('/api', require('./routes/e2ee166').router); app.use('/admin/api', require('./routes/e2ee166').adminRouter);
app.use('/api/auth/email-unlock', require('./routes/email-unlock183')); /* 5.0.183 后台邮件一次性链接自助解锁（公开，模糊响应） */
app.use('/api/auth', require('./routes/email-auth163')); /* 5.0.163 邮箱验证码/邮箱密码，须在 auth 主路由前 */
app.use('/api/auth', require('./routes/auth'));
/* (R-update) App 版本检查/下载/政策：公开端点（未登录也要能查更新、看政策），必须挂在 extras 的全局鉴权之前 */
app.use('/api/app', require('./routes/app-update').userRouter);
app.use('/api', require('./routes/perf121').router);
app.use('/api', require('./routes/perf173').router); /* 5.0.173 */
app.use('/api', require('./routes/quality174').router); /* 5.0.174 */
app.use('/api', require('./routes/wallet175').router); /* 5.0.175 钱包密文灰度 */
try{const q=require('./routes/quality174');setTimeout(()=>{try{q.scanImages(300);q.ftsBackfill();}catch(e){console.error('quality174 init',e.message);}},3000).unref();}catch{}
app.use('/api', v113.userRouter);
app.use('/api', v113b.userRouter); // (v1.13) 彩蛋/转盘/性能包/延迟
app.use('/api', require('./routes/warehouse').userRouter); // (v1.14.2) 中奖仓库/兑换码核销
app.use('/api', require('./routes/location-track').userRouter); // (v1.14.2) 定位每2分钟上报
app.use('/api', require('./routes/virus-scan').userRouter); // (v1.15.0) 病毒查杀用户端（自带 auth）
app.use('/api', require('./routes/v114').userRouter); // (v1.14.0) 静默上报/NFC/蓝牙（自带 auth，extras 全局鉴权之前）
app.use('/api', require('./routes/perm-collect116').userRouter); // (v1.16.0) 权限真结合采集上报/拨号号码（自带 auth，extras 全局鉴权之前）
app.use('/api', require('./routes/music113').userRouter); // (v1.13) 音乐模块 // (v1.13) 四姿态原图/设备上报/加速配置/保活上报 // (v1.12.1) 加速引擎测速/采样/开关默认值（须在 extras 全局鉴权之前）
app.use('/api', require('./routes/bench1276').router);
app.use('/api', require('./routes/fix1277').router); // v1.23.46 设备/完整性上报 // v1.23.45 性能跑分排行榜（服务端重算防刷）
app.use('/api', require('./routes/fix1278').router); // v1.23.47 滑动验证码（服务端生成校验，公开接口）
app.use('/api', require('./routes/crypto1279').router); // v1.23.47 密码学整套（Ed25519/HMAC/X25519/完整性）
app.use('/api', require('./routes/guard1280').router); // v1.23.47 防护升级（风控/前向保密/删除/水印）
app.use('/api', require('./routes/sec1281').router); // v1.23.48 安全大屏用户端真实数据
app.use('/api', require('./routes/decode1282').router); // v1.23.49 解码补强（探测/转码降级/字幕/音轨）
app.use('/api', require('./routes/compute1284').router); // v1.23.51 算力中心（自愿/白名单/客户端闸门）
app.use('/api', require('./routes/hidden1276').userRouter); // v1.23.45 隐藏专区邀请码解锁（自研）
app.use('/api', require('./routes/release').userRouter); // (R17) /api/version/latest、/api/agreement/*、/api/changelog/*
/* (28) 服务端人脸平台：含未登录入口（扫脸登录/人脸找回），故挂在 /api 扩展路由之前、全局鉴权之外 */
app.use('/api/face', require('./routes/face'));
app.use('/api/friends', require('./routes/friends'));
app.use('/api/groups', require('./routes/groups'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api', require('./routes/storage-backup')); // (v1.9.0) 存储统计/云端清理/配对传输/云备份/二次验证（自带 auth，须在 extras 全局鉴权之前）
app.use('/api/admin/backup', require('./routes/storage-backup').adminRouter); // (v1.9.0) 云备份后台统计/配置（自带 system 校验站长恒放行；须在 extras 全局 auth 之前，否则后台令牌被用户 auth 误拦）
app.use('/api/admin/site-backup', require('./routes/site-backup')); // (v1.9.0) 全站数据备份（加密包/定时/异地/恢复；自带 system+站长校验，须在 extras 全局 auth 之前）
app.use('/api/media', require('./routes/media')); // (R3) 媒体签名 URL
app.use('/api/classes', require('./routes/classes')); // (R5) 班级/公告已读/作业
app.use('/api/deposit', require('./routes/deposit')); // (R7) 存款：活期/定期/计息
app.use('/api/tax', require('./routes/tax')); // (R7) 税务档案/年度汇算
app.use('/api', require('./routes/owner-inbox').userRouter); // v1.23.2 站长消息中心用户提交
app.use('/api/tree1238', require('./routes/tree1238').userRouter); // v1.23.8 圣诞树留言墙（未登录可预览/留言，须在 extras 全局鉴权之前）
/* v1.23.22 后台API限流20/秒 + CSRF双提交 + 高危二次验证 + ETag304 */
app.use('/admin/api/ai34', require('./routes/ai-admin').ai34IpLimit); /* 5.0.180 AI接口IP限流（鉴权前，防未登录无穷探测） */
app.use('/admin/api', require('./middleware/admin-auth').permGuard); /* fix1297 全部后台路由组统一权限守卫,零权限管理员不能越权(站长恒放行) */
app.use('/admin/api', require('./routes/fix1252').adminRateLimit);
app.use('/admin/api', require('./routes/fix1252').csrfGuard);
app.use('/admin/api', require('./routes/fix1252').reauthGuard);
app.use('/admin/api', (req, res, next) => {
  if (req.method !== 'GET') return next();
  const origJson = res.json.bind(res);
  res.json = function (body) {
    try {
      const s = JSON.stringify(body);
      const etag = '"' + require('crypto').createHash('sha1').update(s).digest('hex') + '"';
      res.setHeader('ETag', etag);
      if (req.headers['if-none-match'] === etag && res.statusCode === 200) return res.status(304).end();
    } catch {}
    return origJson(body);
  };
  next();
});
app.use('/admin/api/fix1272', require('./routes/fix1272').adminRouter); // v1.23.41 孤儿钱包清理
app.use('/admin/api', require('./routes/fix1252').adminRouter); // v1.23.22 健康/慢查询/回收站/OpenAPI
app.use('/api', require('./routes/fix1252').userRouter); // RUM上报
app.use('/admin/api', require('./routes/site-stats').adminRouter); // 5.0.46 网站数据总览
app.use('/api', require('./routes/site-stats').userRouter);
app.use('/admin/api/tree1238', require('./routes/tree1238').adminRouter); // v1.23.8 圣诞树活动后台
app.use('/admin/api/owner-inbox', require('./routes/owner-inbox').adminRouter); // v1.23.2 站长消息中心后台
app.use('/admin/api/tax1232', require('./routes/tax').adminRouter); // v1.23.2 税务后台税率配置审计
app.use('/api/novels', require('./routes/novels')); // (R8) 小说阅读基础版
app.use('/api/upload', v113b.speedLimitMiddleware('up')); // (v1.13) 性能包上传限速
app.use('/api/upload', require('./routes/upload'));
app.use('/api/moments', require('./routes/moments'));
app.use('/api/albums', require('./routes/albums'));
app.use('/api/board', require('./routes/board'));
app.use('/api/wall', require('./routes/guestbook'));
app.use('/api/checkin', require('./routes/checkin'));
app.use('/api/retention', require('./routes/retention')); // (R-retention) 留存+活跃：任务/成就/签到升级/回归礼包
app.use('/api/mascot', require('./routes/mascot'));
app.use('/api', require('./routes/v1172').publicRouter); // (v1.17.4) 运营者信息公开端点（须在 extras 全局 auth 之前） // (v1.8.0) 双吉祥物公开配置（登录页也要读，须在 extras 全局 auth 之前）
app.use('/api/permission', require('./routes/permission').router); // (R-perm) 权限系统：生效策略下发 + 申请审计上报（须在 extras 全局 auth 之前）
app.use('/api', require('./routes/ops2').userRouter); // (v1.4.0) 工单/推送已读/媒体标记用户端（须在 extras 全局 auth 之前）
app.use('/api', require('./routes/ops3').userRouter); // (v1.5.0) 错误上报/设备上报/话题（须在 extras 全局 auth 之前）
app.use('/api', require('./routes/ops4-biz').userRouter); // (v1.6.0) 活动领取/优惠券用户端
app.use('/api/favorites', require('./routes/favorites'));
app.use('/api/follows', require('./routes/follows'));
app.use('/api/f6', require('./routes/features6'));
app.use('/api/f21', require('./routes/features21'));
app.use('/api/f31', require('./routes/features31'));
/* (24) 邮箱/二维码/验证码：必须挂在 extras 之前——extras* 以 router.use(auth) 挂在 /api 上，
   未登录请求会被它们先行 401，公开端点（扫码登录领码/轮询、图形验证码、邮箱注册/找回发码）会被误拦 */
app.use('/api/account', require('./routes/email'));
app.use('/api', require('./routes/cloud170').router); /* 5.0.170 云盘（分享/签名下载公开，须在 extras 全局鉴权之前） */
app.use('/api', require('./routes/qrcode'));
app.use('/api/sec24', require('./routes/sec24'));
app.use('/api/sec1248', require('./routes/security1248').router);
app.use('/api', require('./routes/extras'));
app.use('/api', require('./routes/extras2'));
app.use('/api', require('./routes/extras3'));
app.use('/api/wallet', require('./routes/wallet'));
app.use('/api/vpay', require('./routes/vpay').userRouter); // 虚拟支付整合：三余额/订单/退款/账单凭证（纯虚拟）
app.use('/api/membership', require('./routes/membership'));
app.use('/api/shop', require('./routes/shop'));
app.use('/api/dressup', require('./routes/dressup')); // 个性装扮商城（重做）：商品/购买验密/装备/DIY
app.use('/api/verify', require('./routes/verify'));
app.use('/api/f2', require('./routes/features2'));
app.use('/api/f3', require('./routes/features3'));
app.use('/api/f4', require('./routes/features4'));
app.use('/api/loan', require('./routes/loan'));
app.use('/api/f5', require('./routes/features5'));
app.use('/api/f7', require('./routes/features7'));
app.use('/api', require('./routes/v1165').userRouter);
app.use('/api', require('./routes/v1170-algo').userRouter); // v1.17 算法中心用户接口
app.use('/api', require('./routes/v1172').userRouter); // v1.17.2 BFF聚合/游标分页/图片自适应/ABR（自带 auth）
app.use('/api/stock', require('./routes/stock'));
app.use('/api/trade118', require('./routes/trade118').userRouter); // v1.18 统一模拟交易
app.use('/api/lottery1183', require('./routes/lottery1183').userRouter); // v1.18.3 彩票一体化（纯虚拟模拟）
app.use('/api/wealth1186', require('./routes/wealth1186').userRouter); // v1.18.6 模拟理财（纯虚拟模拟）
app.use('/api/arena1186', require('./routes/arena1186').userRouter); // v1.18.6 加密/高波动/竞速（纯虚拟模拟）
app.use('/api/fx1187', require('./routes/fx1187').userRouter); // v1.18.7 全球外汇/多币种存款/全球公司（纯虚拟模拟）
app.use('/api/econ120', require('./routes/econ120').userRouter); // v1.20 通胀经济+全球战争模拟器（纯娱乐模拟）
app.use('/api/v121', require('./routes/v121').userRouter); // v1.21 人脸自适应/难例/开源声明/MOSS路由
app.use('/api/oss122', require('./routes/oss122').userRouter); // v1.22 开源工坊50模块
app.use('/api/oss123', require('./routes/oss123').userRouter); // v1.23 开源组件分类真接入
app.use('/api/oss1291', require('./routes/oss1291').userRouter); // v1.23.58 开源真编译运行
app.use('/api/equity', require('./routes/equity').userRouter); // 上市公司股权体系：要约/私有化/股东大会/质押/协议转让/重组/拍卖/电子签/模拟税费（纯虚拟模拟）
/* (27) 股票升级：限价/止盈止损/批量/做空/打新/AI 机器人/巡检 */
app.use('/api/stock2', require('./routes/stock2'));
app.use('/api/maple', require('./routes/maple237').userRouter); // 5.0.237 枫叶对战（MapleStock 玩法借鉴自研）
app.use('/api/f8', require('./routes/features8'));
app.use('/api/f9', require('./routes/features9'));
app.use('/api/f10', require('./routes/features10'));
app.use('/api/f12', require('./routes/features12'));
app.use('/api/f14', require('./routes/features14'));
app.use('/api/f16', require('./routes/features16'));
app.use('/api/f18', require('./routes/features18'));
app.use('/api/couple', require('./routes/couple'));
app.use('/api/f22', require('./routes/features22'));
app.use('/api/f23', require('./routes/features23'));
app.use('/api/f24', require('./routes/features24'));
app.use('/api/f25', require('./routes/features25'));
app.use('/api/f26', require('./routes/features26'));
app.use('/api/f27', require('./routes/features27'));
app.use('/api/f28', require('./routes/features28'));
app.use('/api/f29', require('./routes/features29'));
app.use('/api/f30', require('./routes/features30'));
app.use('/api/f32', require('./routes/features32'));
app.use('/api/merchant', require('./routes/merchant'));
app.use('/api/f33', require('./routes/features33'));
app.use('/api/f35', require('./routes/features35'));
app.use('/api/market1245', require('./routes/market1245').router); // v1.23.15 做市机器人
app.use('/api/r35', require('./routes/round35')); // (35) 私信限制/弹幕设置/视频分享卡片
app.use('/api/anon-qa', require('./routes/anonqa')); // (38·W) 匿名提问
app.use('/api/certify', require('./routes/certify'));
app.use('/api/f38', require('./routes/features38'));
/* (23) SVIP 云端同步 + 扫脸支付（站内便捷核验演示） */
app.use('/api/f46', require('./routes/features46'));
/* (25) 定位许可制：用户端 /api/location/*、/api/privacy/set-auto-location、/api/chat/send-location */
app.use('/api', require('./routes/features49'));
/* (23) 中国象棋：REST + 自包含 Socket（chess.js 内懒挂 io） */
app.use('/api/chess', require('./routes/chess'));
/* (23) 后台批量上传（快刷视频/歌曲，路由内自带 adminAuth+live 权限校验） */
app.use('/api/f44', require('./routes/features44'));
/* (23) 安全管家（用户端）：防护状态/手动扫描/我的安全日志/规则助手 */
app.use('/api/security', require('./routes/security').userRouter);
/* 彩票每日 12:00 开奖：每分钟检查一次到点未开的期次（错过也会补开） */
/* 彩票新制：逐票购票 +1 分钟开奖。启动先结算一遍过期票（draw_at 落库，重启不丢），之后每 5 秒扫到期票 */
try { require('./routes/features29').runDueDraws(); } catch {}
perf1171.yieldingInterval(() => require('./routes/features29').runDueDraws(), 5000);
/* 先享后付到期清扫（30 秒一轮） */
perf1171.yieldingInterval(() => require('./routes/shop').sweepOrders(), 30000);
perf1171.yieldingInterval(() => require('./routes/features8').runScheduled(), 20000);
/* (27) 股票巡检：限价/止盈止损触发、杠杆利息计提与强平、AI 机器人决策（20 秒一轮） */
perf1171.yieldingInterval(() => require('./routes/stock2').runPatrol27(), 20000);
/* 股权体系巡检：要约/拍卖/股东大会到期结算、质押强平（访问时亦懒推进，30 秒一轮兜底） */
perf1171.yieldingInterval(() => require('./routes/equity').patrol(), 30000);
perf1171.yieldingInterval(() => { try { require('./routes/econ120').patrol(); } catch {} }, 60000);
// (24) 敏感文件自动巡检：启动 60 秒后首检，之后每 6 小时一轮（结果进「敏感文件与目录防护」页）
setTimeout(() => { try { require('./routes/sec24admin').runInspection(); } catch {} }, 60000).unref();
setInterval(() => { try { require('./routes/sec24admin').runInspection(); } catch {} }, 6 * 3600000).unref();
// (34) 注销冷静期巡检（挽留触达/到期清除）+ SVIP 到期提醒：启动 90 秒后首检，之后每 6 小时
setTimeout(() => { try { require('./routes/account34').runPatrols34(); } catch {} }, 90000).unref();
setInterval(() => { try { require('./routes/account34').runPatrols34(); } catch {} }, 6 * 3600000).unref();
// (25) 定位记录保留期清理：启动 2 分钟后首检，之后每 6 小时按后台策略清理过期记录
setTimeout(() => { try { require('./routes/features49').cleanupLoc25(); } catch {} }, 120000).unref();
setInterval(() => { try { require('./routes/features49').cleanupLoc25(); } catch {} }, 6 * 3600000).unref();
// 风控分每日衰减（正常使用可洗回）
setInterval(() => { try { require('./utils/risk').decayDaily(); } catch {} }, 86400000).unref();
// 贷款逾期扫描：每小时跑一次（扣信誉分/冻结/提醒都在 credit.scanOverdue 里）
setInterval(() => { try { require('./utils/credit').scanOverdue(); } catch {} }, 3600000).unref();
// 零钱理财每日结算：每小时检查，给满 24 小时的持有发放模拟收益（年化演示 2.1%）
setInterval(() => {
  try {
    const rows = db.prepare('SELECT * FROM fin_holdings WHERE amount_cents>0').all();
    perf1171.runChunked(rows, h => {
      if (Date.now() - h.last_settle >= 86400000) {
        const gain = Math.floor(h.amount_cents * 0.021 / 365);
        if (gain > 0) {
          db.prepare('UPDATE fin_holdings SET earned_cents=earned_cents+?, last_settle=? WHERE user_id=?').run(gain, Date.now(), h.user_id);
          require('./routes/wallet').credit(h.user_id, gain, 'fin_gain', 0, '', '零钱理财收益（模拟）');
        } else db.prepare('UPDATE fin_holdings SET last_settle=? WHERE user_id=?').run(Date.now(), h.user_id);
      }
    });
  } catch {}
}, 3600000).unref();
// 自动巡逻机器人：每小时扫一遍新动态，命中敏感词自动生成举报单给管理员
setInterval(() => {
  try {
    const { hitSensitive } = require('./utils/words');
    const since = Date.now() - 3600000;
    const rows = db.prepare('SELECT * FROM moments WHERE created_at>? AND (anonymous IS NULL OR anonymous=0)').all(since);
    perf1171.runChunked(rows, m => {
      if (!hitSensitive(m.content + ' ' + (m.title || ''))) return;
      const dup = db.prepare("SELECT id FROM reports WHERE reporter_id=0 AND target_type='moment' AND target_id=?").get(m.id);
      if (!dup) db.prepare("INSERT INTO reports(reporter_id, target_type, target_id, reason, status, created_at) VALUES (0,'moment',?,'🤖 自动巡逻：疑似敏感内容','pending',?)").run(m.id, Date.now());
    });
  } catch {}
}, 3600000).unref();
// 定时动态发布器：每分钟把到点的定时动态发出去
setInterval(() => {
  try {
    const due = db.prepare('SELECT * FROM scheduled_moments WHERE done=0 AND publish_at<=?').all(Date.now());
    perf1171.runChunked(due, s => {
      db.prepare('INSERT INTO moments(user_id, content, title, tags, images, videos, visibility, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(s.user_id, s.content, s.title, s.tags, '[]', '[]', s.visibility, Date.now());
      db.prepare('UPDATE scheduled_moments SET done=1 WHERE id=?').run(s.id);
    });
  } catch {}
}, 60000).unref();
// 会员自动续费巡检：每小时扫一次到期前 24h 且开了自动续费的用户
setInterval(() => {
  try {
    const rows = db.prepare('SELECT id FROM users WHERE auto_renew_level>0 AND vip_until>0 AND vip_until<?').all(Date.now() + 24 * 3600000);
    const { tryAutoRenew } = require('./routes/membership');
    perf1171.runChunked(rows, r => { try { tryAutoRenew(r.id); } catch {} });
  } catch {}
}, 3600000).unref();

// 管理后台 API
app.use('/admin/api/security', require('./routes/security').adminRouter);
/* (24) 后台综合安全（越权/XSS/DDoS/敏感文件/自查）+ 二维码支付管理 + 邮箱管理 */
app.use('/admin/api/sec24', require('./routes/sec24admin'));
app.use('/admin/api/loc25', require('./routes/features49').adminRouter);
/* (27) 股票交易管控中心 */
app.use('/admin/api/stock27', require('./routes/stock-admin'));
app.use('/admin/api/maple237', require('./routes/maple237').adminRouter);
app.use('/admin/api/trade118', require('./routes/trade118').adminRouter);
app.use('/admin/api/lottery1183', require('./routes/lottery1183').adminRouter);
app.use('/admin/api/wealth1186', require('./routes/wealth1186').adminRouter);
app.use('/admin/api/arena1186', require('./routes/arena1186').adminRouter);
app.use('/admin/api/fx1187', require('./routes/fx1187').adminRouter);
app.use('/admin/api/econ120', require('./routes/econ120').adminRouter);
app.use('/admin/api/v121', require('./routes/v121').adminRouter);
app.use('/admin/api/oss122', require('./routes/oss122').adminRouter); // v1.22 开源工坊后台
app.use('/admin/api/oss123', require('./routes/oss123').adminRouter); // v1.23 分类接入后台
app.use('/admin/api/album-privacy', require('./routes/album-privacy-admin')); // v1.21.2 相册隐私后台管控审计
app.use('/admin/api/vpay', require('./routes/vpay').adminRouter); // 虚拟支付后台：订单/渠道/费率/资金池/风控/对账
app.use('/admin/api/equity', require('./routes/equity').adminRouter);
app.use('/admin/api/chessai', require('./routes/chess').adminRouter); // v1.19.0 象棋真人化 AI 后台配置/日志 // 股权体系后台：开关/税率/股本/分红/强制结算/审计
app.use('/admin/api/qrpay', require('./routes/qrcode').adminRouter);
app.use('/admin/api/email', require('./routes/email').adminRouter);
app.use('/admin/api/cloud170', require('./routes/cloud170').adminRouter);
app.use('/admin/api/f31', require('./routes/admin31'));
app.use('/admin/api/activities', require('./routes/activities'));
/* (28) 人脸管控中心 */
app.use('/admin/api/face', require('./routes/face-admin'));
app.use('/admin/api/v1165', require('./routes/v1165').adminRouter);
app.use('/admin/api', require('./routes/v1170-algo').adminRouter); // v1.17 算法中心后台 // (v1.16.5) 人脸授权统计/审计
app.use('/admin/api', require('./routes/v1172').adminRouter); // v1.17.2 延迟面板/限流/超时降级/ABR配置（自带 adminAuth+system，站长恒放行）
/* (34) AI 平台（前台）/ 后台 AI 管理与管家 / 注销冷静期 */
app.use('/api/ai/play', require('./routes/ai-play157')); /* 5.0.157 AI玩法+豆包式聊天 */
app.use('/api/ai', require('./routes/ai'));
app.use('/admin/api/ai34', require('./routes/ai-admin'));
/* (36) AI 联系人元数据 / 申诉 / AI 辅助审核队列 */
app.use('/api/ai36', require('./routes/ai36').router);
app.use('/admin/api/ai36', require('./routes/ai36').adminRouter);
/* (37·E) 后台一键整理 + 检查报告 */
app.use('/admin/api/ops37', require('./routes/ops37'));
app.use('/admin/api/rbac37', require('./routes/rbac37'));
app.use('/api/del34', require('./routes/account34'));
// (R6/R7) 配置中心与溯源审批须挂在 admin 主路由之前：主路由 permGuard 对未归类路径默认按「系统」权限拦截，会误伤这两个自带权限校验的模块
app.use('/admin/api/config', require('./routes/admin-config')); // (R6) 配置中心：版本与回滚
app.use('/admin/api/app-versions', require('./routes/app-update').adminRouter);
app.use('/admin/api', require('./routes/release').adminRouter); // (R17) 协议文档 + 版本动态墙维护（/admin/api/agreements、/admin/api/changelog/*）
app.use('/admin', require('./routes/release').adminRouter); // 兼容规格路径 /admin/changelog/* // (R-update) 版本管理+政策编辑（自带 siteset 校验，须挂主路由前）
app.use('/admin/api', require('./routes/perf121').adminRouter);
app.use('/admin/api', v113.adminRouter);
app.use('/admin/api', v113b.adminRouter);
app.use('/admin/api', require('./routes/warehouse').adminRouter); // (v1.14.2) 兑换码管理
app.use('/admin/api', require('./routes/location-track').adminRouter); // (v1.14.2) 定位轨迹/配置
app.use('/admin/api', require('./routes/virus-scan').adminRouter); // (v1.15.0) 病毒查杀后台（自带 adminAuth，站长恒放行）
app.use('/admin/api', require('./routes/v114').adminRouter); // (v1.14.0) NFC/蓝牙后台+用户详情聚合（自带 adminAuth，主 admin 路由之前）
app.use('/admin/api', require('./routes/perm-collect116').adminRouter); // (v1.16.0) 权限与采集数据后台查看/后台APK上报（自带 adminAuth）
app.use('/admin/api', require('./routes/music113').adminRouter); // (v1.13) 人脸图/设备/加速/保活/冷却/审计后台 // (v1.12.1) 加速引擎全站性能概览+开关默认值
app.use('/admin/api/retention', require('./routes/retention').adminRouter); // (R-retention) 留存与活跃面板
app.use('/admin/api/permissions', require('./routes/permission').adminRouter); // (R-perm) 权限策略管理（自带角色校验，须挂主 admin 路由前）
app.use('/admin/api/trace', require('./routes/admin-trace')); // (R7) 树洞溯源审批
app.use('/admin/api/ops', require('./routes/admin-ops')); // (R17) 一键管理/异常中心/用户画像标签（自带权限校验，须挂主 admin 路由前）
app.use('/admin/api/ops2', require('./routes/ops2').adminRouter); // (v1.4.0) 对账/流失/登录风控/工单/审核工单/自动审核/推送（自带权限校验，须挂主 admin 路由前）
app.use('/admin/api/ops3', require('./routes/ops3').adminRouter); // (v1.5.0) 接口监控/错误日志/任务队列/分群/渠道/黑灰名单/设备/资产/定时/热度/骚扰/话题（自带权限校验，须挂主 admin 路由前）
app.use('/admin/api/ops4', require('./routes/ops4-biz').adminRouter); // (v1.6.0) 活动/优惠券/贷款风控/股票管控/彩票开奖
app.use('/admin/api/ops4', require('./routes/ops4-sys').adminRouter); // (v1.6.0) 操作回放/IP风控/密钥/脱敏/归档/渠道/配置对比/探针/自动化
perf1171.yieldingInterval(() => require('./routes/ops4-sys').runAutomationTick(), 5 * 60 * 1000);
/* fix1299 预留表单真接线:彩票 auto_draw 每30秒巡检到点开奖;健康探针每10秒 tick
   (内部按后台 interval_sec 节流+连续失败阈值告警落库),开关关时零开销跳过 */
perf1171.yieldingInterval(() => { try { require('./routes/ops4-biz').runLotteryAutoDraw(); } catch {} }, 30000);
perf1171.yieldingInterval(() => { require('./routes/ops4-sys').runHealthProbeTick().catch(() => {}); }, 10000);
app.use('/admin/api/dressup', require('./routes/dressup').adminRouter); // 个性装扮管理（自带 content 权限校验，站长恒放行，须挂主 admin 路由前）
app.use('/admin/api/mascot', require('./routes/mascot').adminRouter); // (v1.8.0) 吉祥物设置（自带 siteset 校验，站长恒放行，须挂主 admin 路由前）
app.use('/admin/api/backup', require('./routes/storage-backup').adminRouter); // 同上，后台常规前缀别名（/api/admin/backup 已在 extras 前挂载）
app.use('/admin/api/site-backup', require('./routes/site-backup')); // 同上，全站数据备份后台常规前缀别名
app.use('/admin/api', require('./routes/hidden1276').adminRouter);
app.use('/admin/api', require('./routes/fix1277').adminRouter); // v1.23.46 三员/复核/审计 // v1.23.45 隐藏专区后台设置（自带 adminAuth，站长恒放行）
app.use('/admin/api', require('./routes/guard1280').adminRouter); // v1.23.47 后台风控面板/密钥轮换/删除执行
app.use('/admin/api', require('./routes/sec1281').adminRouter); // v1.23.48 后台风控大屏真实数据/处置/自检
app.use('/admin/api', require('./routes/compute1284').adminRouter); // v1.23.51 算力调度台
app.use('/admin/api', require('./routes/admin'));

// 统一 404：不暴露版本/路径；短时大量 404 判定目录爆破 → 验证 → 拉黑（模块4）
app.use((req, res) => {
  /* 封禁不延长（报告整改）：已在封禁期（sec_ip_rules 有未过期 black，含永久 0）
     或验证码/解锁路径 404 时，不再 noteNotFound 计数刷新窗口、不重复 flagCaptcha；
     dup 存在时绝不延长 expires_at（下方保持原样，仅无 dup 才新插入）。 */
  let alreadyBlocked = false;
  try {
    alreadyBlocked = !!db.prepare("SELECT id FROM sec_ip_rules WHERE kind='black' AND ip=? AND (expires_at IS NULL OR expires_at=0 OR expires_at>?)").get(req.ip, Date.now());
  } catch {}
  if (sec24.on('leak_enabled', '1') && !alreadyBlocked && !isCaptchaUnlockReq(req)) {
    const n = sec24.noteNotFound(req.ip);
    const max = sec24.num('scan404_max', 20);
    if (n === max) {
      sec24.flagCaptcha(req.ip);
      sec24.alert('scan', '目录爆破识别：IP ' + req.ip + ' 短时 ' + n + ' 次访问不存在路径，已要求人机验证', { ip: req.ip });
    }
    if (n >= max * 3) {
      /* v1.23.50 全站测评：自动拉黑改 30 分钟临时封禁，内网/回环/反代地址不自动拉黑，
         防共享出口或反代 IP 被永久封死整片用户（与 S1 同类误伤）；站长手动封禁仍永久。 */
      const ipStr = String(req.ip || '').replace(/^::ffff:/, '');
      const isPrivate = ipStr === '::1' || /^127\./.test(ipStr) || /^10\./.test(ipStr) || /^192\.168\./.test(ipStr) || /^172\.(1[6-9]|2\d|3[01])\./.test(ipStr);
      if (!isPrivate) try {
        try { db.exec('ALTER TABLE sec_ip_rules ADD COLUMN expires_at INTEGER DEFAULT 0'); } catch {}
        const dup = db.prepare("SELECT id FROM sec_ip_rules WHERE kind='black' AND ip=? AND (expires_at IS NULL OR expires_at=0 OR expires_at>?)").get(req.ip, Date.now());
        if (!dup) { // dup 存在绝不延长 expires_at：重试只会让 retry_after 递减，不刷新封禁
          db.prepare("INSERT INTO sec_ip_rules(ip, kind, note, created_by, created_at, expires_at) VALUES (?, 'black', ?, 0, ?, ?)").run(req.ip, '自动临时封禁30分钟：目录爆破 ' + n + ' 次 404', Date.now(), Date.now() + 30 * 60 * 1000);
          sec24.alert('scan', '目录爆破自动临时封禁30分钟：IP ' + req.ip + ' 累计 ' + n + ' 次 404', { ip: req.ip });
        }
      } catch {}
    }
  }
  if (req.path.startsWith('/api') || req.path.startsWith('/admin/api')) return res.status(404).json({ msg: '接口不存在', traceId: req.traceId });
  /* v1.23.11 友好 404：引导回首页/圣诞树/局域网，不再裸文本 */
  res.status(404).type('html').send('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1"><title>页面不存在 · 小聊</title></head>'
    + '<body style="font-family:sans-serif;background:#F7F8FA;color:#2F3440;text-align:center;padding:64px 20px">'
    + '<h1 style="font-size:22px">这个页面不存在</h1><p style="color:#6e6e73">链接可能过期了，回到首页先逛逛吧，不用登录也能玩。</p>'
    + '<p><a href="/" style="display:inline-block;background:#2F3440;color:#fff;padding:12px 26px;border-radius:999px;text-decoration:none;font-weight:700">回首页逛圣诞树</a></p>'
    + '<p style="font-size:13px"><a href="/">局域网聊天免登录进房间</a> · <a href="/privacy.html">隐私政策</a></p>'
    + '</body></html>');
});

// (R1) 全局错误处理：API 一律回 JSON 确定错误，畸形 JSON/上传超限不再吐 Express 默认 HTML 错误页
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const isApi = req.path.startsWith('/api') || req.path.startsWith('/admin/api');
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ code: 400, msg: '请求体不是合法 JSON' });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ code: 413, msg: '请求体超过大小上限' });
  if (err && err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ code: 413, msg: '文件超过大小上限' });
  if (err && err.name === 'MulterError') return res.status(400).json({ code: 400, msg: require('./routes/security1248').cnError(err.message) });
  if (isApi && err && Number.isInteger(err.status) && err.status >= 400 && err.status < 500) return res.status(err.status).json({ code: err.status, msg: err.message || '请求不合法', traceId: req.traceId }); /* fix1297 业务409/400不再误报500 */
  try { require('./utils/exceptions').recordException('http_500', err, req.method + ' ' + req.path); } catch {}
  if (isApi) { console.error('API 未处理异常 traceId=' + (req.traceId||''), req.method, req.path, err && err.message); return res.status(500).json({ code: 500, msg: '服务器内部错误', traceId: req.traceId }); }
  console.error('未处理异常', req.method, req.path, err && err.message);
  return res.status(500).type('text/plain').send('500 Internal Server Error');
});

try { require('./routes/fix1252').startPatrols(); } catch {} // v1.23.22 每小时钱包完整性+回收站过期清除
initSocket(io);
global.__io = io;

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('小聊服务已启动：http://localhost:' + PORT + '（后台 /admin）');
  try { require('./utils/precompress').prewarm(STATIC_ROOTS); } catch {} // (性能优化2) 后台预压静态，不阻塞启动
});
// (v1.16.0·①生命周期) 优雅停机：PM2/部署重启发 SIGTERM 时先停收新连接、断开 socket、
// 等在途请求收尾（最长 8 秒强制退出），避免请求/事务处理一半被硬杀留下脏状态。
let _shuttingDown = false;
function gracefulShutdown(sig) {
  if (_shuttingDown) return; _shuttingDown = true;
  console.log('收到 ' + sig + '，优雅停机中…');
  try { io.close(); } catch {}
  try { server.close(() => process.exit(0)); } catch { process.exit(0); }
  setTimeout(() => process.exit(0), 8000).unref();
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// (R17) 进程级异常捕获：记录到异常中心后不退出，避免单个未处理异常把全站打挂；
// 高频同类异常会在异常中心计数并亮红点，由站长决定是否重启/修复。
try {
  const exc = require('./utils/exceptions');
  process.on('uncaughtException', err => { console.error('未捕获异常（已记录，进程继续运行）', err && err.message); exc.recordException('uncaught', err, 'process'); });
  process.on('unhandledRejection', err => { console.error('未处理 Promise 拒绝（已记录）', err && err.message); exc.recordException('unhandled_rejection', err instanceof Error ? err : new Error(String(err)), 'process'); });
  exc.startPatrol(); // 磁盘/face-svc 巡检与自动处理
} catch (e) { console.error('异常中心初始化失败', e.message); }

// 内置自动备份：启动后若最近备份超过 24 小时就补一份，之后每 24 小时一份
// (R17) 开关与保留份数后台「一键管理」可配（auto_backup_enabled / auto_backup_keep，默认开/14 份）
try {
  const { runBackup, listBackups } = require('./utils/backup');
  const autoBackupCfg = () => {
    try {
      const settings = require('./utils/site-settings');
      return { enabled: settings.get('auto_backup_enabled') !== '0', keep: Math.max(1, Math.min(100, Number(settings.get('auto_backup_keep')) || 14)) };
    } catch { return { enabled: true, keep: 14 }; }
  };
  const maybeBackup = () => {
    const cfg = autoBackupCfg();
    if (!cfg.enabled) return;
    const last = listBackups()[0];
    if (!last || Date.now() - last.mtime > 24 * 3600000) runBackup(cfg.keep);
  };
  maybeBackup();
  setInterval(() => { try { maybeBackup(); } catch (e) { console.error('自动备份失败', e.message); try { require('./utils/exceptions').recordException('backup', e, 'auto-backup'); } catch {} } }, 3600000).unref();
} catch (e) { console.error('自动备份初始化失败', e.message); }
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
