/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const jwt = require('jsonwebtoken');
const db = require('../db');
const { JWT_SECRET } = require('./auth');

/* ---------- (Bug5) 超级站长判定：全站唯一口径 ----------
 * 历史上各处散写 role==='owner'，与权限模块的 super_admin 叫法、个别库的 is_owner 标记、
 * 大小写/空格差异互不认账，站长会被某一条链路当普通管理员拦下（发版与协议页即此坑）。
 * 统一规则：role 归一（trim+小写）为 owner / super_admin，或 is_owner 为真值 => 超级站长。
 * 注意：username/account 只是显示名，绝不作为站长判定依据。
 * 超级站长无条件绕过全部菜单可见性与页面/接口权限检查（hasPerm/hasExtra/permGuard/ownerOnly）。 */
const OWNER_ROLES = new Set(['owner', 'super_admin', 'superadmin']);
function normalizeRole(user) {
  const r = user && typeof user === 'object' ? user.role : user;
  return String(r == null ? '' : r).trim().toLowerCase();
}
function isOwner(user) {
  if (!user || typeof user !== 'object') return OWNER_ROLES.has(normalizeRole(user));
  if (OWNER_ROLES.has(normalizeRole(user))) return true;
  const f = user.is_owner;
  return f === true || f === 1 || f === '1' || f === 'true';
}
function isAdminUser(user) {
  return isOwner(user) || normalizeRole(user) === 'admin';
}
/* users 表可选列（is_owner / admin_role_id 由后续模块 ALTER 补入，加载顺序不保证）：
   探测到才拼进 SELECT；未探测到时每次重试，列补上后自动生效。 */
let _userCols = null;
function userSelectCols() {
  if (_userCols && _userCols.complete) return _userCols.sql;
  let cols = [];
  try { cols = db.prepare('PRAGMA table_info(users)').all().map(r => r.name); } catch {}
  const extra = ['is_owner', 'admin_role_id', 'token_version'].filter(c => cols.includes(c));
  _userCols = {
    sql: 'id, role, status, account, username' + (extra.length ? ', ' + extra.join(', ') : ''),
    complete: extra.length === 3,
  };
  return _userCols.sql;
}

/* ---------- 管理员令牌专用校验 ----------
 * 后台令牌与用户令牌严格分域：签发时带 iss='xiaochat'、aud='xiaochat-admin'、tv=token_version。
 * 校验时 aud 必须精确为 xiaochat-admin——普通用户令牌（aud=xiaochat-user 或旧版无 aud）
 * 一律拒绝，堵住「拿用户 token 调后台 API 绕过后台登录 TOTP」。
 * tv 必须与库中 token_version 一致：改密/重置/强退 bump 后旧后台令牌立即失效（不再活满 12h）。
 * 账号必须仍是管理员且 status='active'：被删/注销/封禁/关闭的管理员令牌立即失效。
 * 代价：部署本版后旧后台令牌（无 aud）失效，管理员需重新登录一次后台（用户端不受影响）。 */
function signAdminToken(user) {
  return jwt.sign(
    { uid: user.id, tv: user.token_version || 0, iss: 'xiaochat', aud: 'xiaochat-admin', jti: require('crypto').randomBytes(8).toString('hex') },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '30m' /* v1.23.46 后台会话缩短30分钟，refresh轮换续期 */ }
  );
}
function verifyAdminToken(token) {
  let payload;
  try { payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }); }
  catch { return { error: '后台登录已过期' }; }
  if (payload.iss !== 'xiaochat' || payload.aud !== 'xiaochat-admin') return { error: '后台登录已过期，请重新登录后台' };
  const user = db.prepare('SELECT ' + userSelectCols() + ' FROM users WHERE id=?').get(payload.uid);
  if (!user) return { error: '账号不存在' };
  if ((payload.tv || 0) !== (user.token_version || 0)) return { error: '后台会话已失效（密码已变更或已被强制下线），请重新登录' };
  if (user.status !== 'active') return { error: '账号已封禁、注销或不可用', status: 403 };
  if (!isAdminUser(user)) return { error: '无后台权限', status: 403 };
  user.is_owner = isOwner(user);
  return { user, payload };
}

function adminAuth(req, res, next) {
  const header = req.headers.authorization || '';
  let token = header.startsWith('Bearer ') ? header.slice(7) : null;
  // (R6) HttpOnly Cookie 通道：后台登录种的 xc_admin（Path=/admin），与 header 并行，任一有效即可
  if (!token && req.headers.cookie) {
    const m = /(?:^|;\s*)xc_admin=([^;]+)/.exec(req.headers.cookie);
    if (m) { try { token = decodeURIComponent(m[1]); } catch { token = m[1]; } }
  }
  if (!token) return res.status(401).json({ code: 401, msg: '未登录后台' });
  const v = verifyAdminToken(token);
  if (v.error) return res.status(v.status || 401).json({ code: v.status || 401, msg: v.error });
  const user = v.user;
  // 管理员 IP 白名单（f22 安全）：site_settings.admin_ip_allow 非空时，仅名单内 IP 能进后台。
  // (Bug5) 超级站长豁免：白名单写错时不能把站长自己锁在后台外、无处改回。
  try {
    const row = user.is_owner ? null : db.prepare("SELECT value FROM site_settings WHERE key='admin_ip_allow'").get();
    if (row && row.value) {
      const allow = row.value.split(',').map(s => s.trim()).filter(Boolean);
      if (allow.length && !allow.includes(req.ip)) {
        return res.status(403).json({ code: 403, msg: '当前 IP 不在后台白名单内' });
      }
    }
  } catch {}
  // (v1.4.0) 管理员会话吊销：token 哈希命中 revoked 会话即失效；无会话行的旧 token 兼容放行（更新不掉登录）
  try {
    const hash = require('crypto').createHash('sha256').update(String(token)).digest('hex');
    const sess = db.prepare('SELECT id, revoked, last_seen_at FROM admin_sessions WHERE token_hash=? ORDER BY id DESC LIMIT 1').get(hash);
    if (sess && sess.revoked) return res.status(401).json({ code: 401, msg: '后台会话已被管理员吊销，请重新登录' });
    if (sess && Date.now() - (sess.last_seen_at || 0) > 60000) {
      db.prepare('UPDATE admin_sessions SET last_seen_at=? WHERE id=?').run(Date.now(), sess.id);
    }
  } catch {}
  req.admin = user;
  next();
}

/* 细粒度权限中间件工厂：requirePerm('system') 等。站长恒放行（hasPerm 内含 owner 判定）。 */
function requirePerm(perm) {
  return (req, res, next) => {
    if (!req.admin) return res.status(401).json({ code: 401, msg: '未登录后台' });
    if (isOwner(req.admin) || hasPerm(req.admin, perm)) return next();
    return res.status(403).json({ code: 403, msg: permDeniedMsg(perm), perm });
  };
}
/* 账号层级护栏：重置密码/封禁/强退等高危操作不得作用于站长或更高层级管理员。
 * 站长本人操作不受限；普通管理员只能动普通用户（及自己）；动其他管理员须站长。 */
function canActOnUser(actor, target) {
  if (!actor || !target) return false;
  if (isOwner(actor)) return true;
  if (isOwner(target)) return false;
  if (isAdminUser(target) && Number(actor.id) !== Number(target.id)) return false;
  return true;
}

function ownerOnly(req, res, next) {
  if (!isOwner(req.admin)) return res.status(403).json({ code: 403, msg: '权限不足：本页仅超级站长可进入。如需开通，请找站长在「角色 & 权限管理」页为你所属角色勾选，或由站长提升你的账号角色。' });
  next();
}

/* ---------- 管理员细粒度权限（按后台模块划分，站长在「管理员管理」里逐项开关） ---------- */
const PERM_CATALOG = [
  { key: 'dashboard', name: '数据看板' },
  { key: 'users', name: '用户管理（用户/群组/消息检索/用户中心）' },
  { key: 'wallet', name: '钱包调账（余额/冻结/转账优惠/账本校验）' },
  { key: 'invites', name: '邀请码管理（含贷款码）' },
  { key: 'membership', name: '会员发放（VIP/徽章/指定解锁）' },
  { key: 'content', name: '内容审核（动态/评论/举报/反馈/认证）' },
  { key: 'announce', name: '公告与敏感词' },
  { key: 'siteset', name: '站点设置' },
  { key: 'stock', name: '炒股后台' },
  { key: 'lottery', name: '彩票管理' },
  { key: 'live', name: '直播 / 快刷 / 生活服务管理' },
  { key: 'security', name: '安全中心 / SOC / 高级权限' },
  { key: 'location', name: '定位管控（资格定制/定位记录）' },
  { key: 'system', name: '系统与备份' },
  { key: 'logs', name: '操作日志查看' },
];
const PERM_KEYS = PERM_CATALOG.map(p => p.key);
// 某管理员的有效权限：站长=全部；管理员严格按 admin_permissions 记录，
// (R1) 无任何记录 = 零权限（旧「默认全部」已废止，见 round-progress 第一轮）。
function effectivePerms(user) {
  if (!user) return [];
  if (isOwner(user)) return PERM_KEYS.slice();
  if (normalizeRole(user) !== 'admin') return [];
  const rows = db.prepare('SELECT perm FROM admin_permissions WHERE admin_id=?').all(user.id).map(r => r.perm);
  // (R1·P0) 最小权限：没有任何授权记录 = 零权限（旧版默认全开，新建管理员可直接调账/备份，已废止）。
  // 站长 owner 始终全权；老管理员如被此变更锁住，由站长在后台权限页重新勾选保存即可。
  if (!rows.length) return [];
  return rows.filter(k => PERM_KEYS.includes(k));
}
function hasPerm(user, perm) {
  if (isOwner(user)) return true; // (Bug5) 站长对任何权限位（含未来新增、目录未登记的）一律放行
  return effectivePerms(user).includes(perm);
}
function permDeniedMsg(perm) {
  const name = (PERM_CATALOG.find(x => x.key === perm) || {}).name || perm;
  return '权限不足：你缺少「' + name + '」（' + perm + '）权限。请找站长在后台「角色 & 权限管理」页为你所属角色勾选该权限（或在「管理员管理」打开对应开关），保存后刷新后台即可。';
}
// 路由组 → 所需权限。返回 null 表示不额外限制（登录/我的账号/权限目录本身）。
function permForRoute(method, p) {
  if (p.startsWith('/auth/') || p === '/me/credentials' || p === '/perm-catalog') return null;
  if (p === '/me' || p.startsWith('/me/') || p === '/my-perms' || p === '/my-menus' || p === '/account' || p.startsWith('/account/')) return null; /* fix1297 自助接口 */
  if (p === '/owner-inbox/stream') return null; /* SSE query令牌在路由内校验权限 */
  if (p.startsWith('/owner-inbox')) return 'content';
  if (p.startsWith('/oss122') || p.startsWith('/oss123') || p.startsWith('/v121')) return 'system';
  if (p.startsWith('/stock27') || p.startsWith('/trade118') || p.startsWith('/maple237')) return 'stock';
  if (p.startsWith('/sec1277') || p.startsWith('/guard1280') || p.startsWith('/face')) return 'security';
  if (p.startsWith('/stock27') || p.startsWith('/trade118')) return 'stock';
  if (p.startsWith('/lottery1183')) return 'lottery';
  if (p.startsWith('/wealth1186') || p.startsWith('/arena1186') || p.startsWith('/fx1187') || p.startsWith('/econ120') || p.startsWith('/vpay') || p.startsWith('/equity') || p.startsWith('/tax1232') || p.startsWith('/fix1272')) return 'wallet';
  if (p.startsWith('/tree1238') || p.startsWith('/album-privacy')) return 'content';
  if (p.startsWith('/activities')) return 'live';
  if (p.startsWith('/ops/') || p === '/ops') return 'system';
  if (p.startsWith('/rbac37')) return null; // (37·K) RBAC 路由内部自校验（ownerOnly/本人查看），不走模块映射
  if (p.startsWith('/admins')) return 'security'; // 任命/权限本身仅站长（路由另有 ownerOnly）
  if (p.startsWith('/sec24')) return 'security'; // (24) 综合安全自查/越权/XSS/DDoS/巡检
  if (p.startsWith('/qrpay')) return 'wallet'; // (24) 二维码与扫码支付管理
  if (p.startsWith('/loc25')) return 'location'; // (25) 定位管控
  if (p.startsWith('/email')) return 'system'; // (24) 邮箱管理（SMTP/队列/日志）
  if (p.startsWith('/stats/mood') || p.startsWith('/pending-ops') || p.startsWith('/export/anonymized')) return 'security';
  if (p.startsWith('/stats/') || p.startsWith('/site-stats/')) return 'dashboard';
  if (p.startsWith('/storage-quotas')) return 'siteset'; // 配额三档属站点设置（保存也走 /settings）
  if (p === '/system' || p.startsWith('/backups') || p === '/backup' || p === '/cleanup-orphans' || p.startsWith('/storage') || p.startsWith('/f31/float-config')) return 'system';
  if (p.startsWith('/flags')) return 'security'; // (v1.16.2) 灰度开关只在「高级权限」(security) 页使用，归 security 否则该页对 security 管理员整页打不开
  if (p.startsWith('/export/') || p.startsWith('/files-archive')) return 'system';
  if (p.startsWith('/invites') || p.startsWith('/loan-codes')) return 'invites';
  if (p.startsWith('/announcements') || p === '/broadcast' || p.startsWith('/broadcast-to') || p.startsWith('/words')) return 'announce';
  if (p.startsWith('/settings') || p.startsWith('/map-settings')) return 'siteset';
  if (p.startsWith('/transfer-discount')) return 'wallet';
  if (p.startsWith('/pay-auth-settings')) return 'wallet'; // 免密额度/人脸门槛属钱包资金设置
  if (p.startsWith('/wallet')) return 'wallet';
  if (p.startsWith('/platform')) return 'wallet';
  if (p.startsWith('/hot')) return 'content';
  if (p.startsWith('/news-posts')) return 'announce';
  if (p.startsWith('/verifies')) return 'content';
  if (p.startsWith('/officials')) return 'users';
  if (p.startsWith('/boosts')) return 'content';
  if (p.startsWith('/stock')) return 'stock';
  if (p.startsWith('/lottery')) return 'lottery';
  if (p.startsWith('/live') || p.startsWith('/kuaishuai') || p.startsWith('/life') || p.startsWith('/jobs') || p.startsWith('/crowd') || p.startsWith('/idle') || p.startsWith('/shops')) return 'live';
  if (p.startsWith('/security') || p.startsWith('/soc') || p.startsWith('/ip-bans') || p.startsWith('/login-logs') || p.startsWith('/paste-logs') || p.startsWith('/honeypot') || p.startsWith('/alt-accounts') || p.startsWith('/totp')) return 'security';
  if (p.startsWith('/logs')) return 'logs';
  if (p.startsWith('/content') || p.startsWith('/reports') || p.startsWith('/feedbacks') || p.startsWith('/verify-apps') || p.startsWith('/verifications')) return 'content';
  if (p.startsWith('/f31/dashboard')) return 'dashboard';
  if (p.startsWith('/f31/blacklist-quick')) return 'users';
  if (/^\/users\/\d+\/(balance|wallet|freeze-wallet|account-limit|loan-config|loan-unfreeze)/.test(p)) return 'wallet';
  if (/^\/users\/\d+\/(vip|vip-set|grant-badge|unlock|unlocks|app-lock|app-lock-off)/.test(p)) return 'membership';
  if (/^\/users\/\d+\/grant-loan/.test(p)) return 'wallet';
  if (p.startsWith('/users') || p.startsWith('/user-categories') || p.startsWith('/user-search') || p.startsWith('/messages') || p.startsWith('/groups') || p.startsWith('/checkins') || p.startsWith('/photo-checkins') || p.startsWith('/favorites') || p.startsWith('/online')) return 'users';
  if (p.startsWith('/loan-settings')) return 'wallet';
  if (p.startsWith('/gift-effects')) return 'live';
  if (p.startsWith('/relationship')) return 'users';
  /* fix1298 未归类模块归类:ops2/3/4 内部已有细粒度 needPerm,守卫放行交模块判定
     (旧版默认 system 把只勾对应模块权限的普通管理员整页误拦) */
  if (p.startsWith('/ops2') || p.startsWith('/ops3') || p.startsWith('/ops4')) return null;
  if (p.startsWith('/config')) return 'siteset';
  if (p.startsWith('/trace')) return 'content';
  if (p.startsWith('/dressup') || p.startsWith('/novels') || p.startsWith('/board') || p.startsWith('/wall') || p.startsWith('/certify') || p.startsWith('/anonqa') || p.startsWith('/warehouse')) return 'content';
  if (p.startsWith('/mascot') || p.startsWith('/agreements') || p.startsWith('/changelog') || p.startsWith('/app-versions')) return 'siteset';
  if (p.startsWith('/perf') || p.startsWith('/retention')) return 'dashboard';
  if (p.startsWith('/sec1281') || p.startsWith('/permissions') || p.startsWith('/crypto1279') || p.startsWith('/hidden1276') || p.startsWith('/v113') || p.startsWith('/ai36')) return 'security';
  if (p.startsWith('/compute1284') || p.startsWith('/fix1252') || p.startsWith('/chessai') || p.startsWith('/decode1282')) return 'system';
  if (p.startsWith('/merchant') || p.startsWith('/shop')) return 'wallet';
  if (p.startsWith('/membership')) return 'membership';
  if (p.startsWith('/classes') || p.startsWith('/couple')) return 'users';
  return 'system'; // 未归类的后台接口默认归系统权限，宁严勿松
}
// 挂在 admin 路由最前面（登录接口自身除外）：先 adminAuth 再按路由查权限
function permGuard(req, res, next) {
  if (req.path.startsWith('/auth/')) return next();
  adminAuth(req, res, () => {
    /* fix1298 三员分立真执行:audit角色只读(非GET一律403),站长恒放行 */
    if (!isOwner(req.admin) && req.method !== 'GET') {
      try { const r = db.prepare("SELECT value FROM site_settings WHERE key='sec1277_roles'").get();
        const roles = JSON.parse((r && r.value) || '{}');
        if (roles[String(req.admin.id)] === 'audit')
          return res.status(403).json({ code: 403, msg: '你是审计员角色（只读），不能执行修改操作' });
      } catch {}
    }
    const perm = permForRoute(req.method, req.path);
    if (perm && !isOwner(req.admin) && !hasPerm(req.admin, perm)) {
      return res.status(403).json({ code: 403, msg: permDeniedMsg(perm), perm });
    }
    req.admin.perms = effectivePerms(req.admin);
    next();
  });
}

/* ---------- (37·K) 扩展权限位（menu 与 api 第二层标识，与模块权限分开存 admin_permissions 同表） ----------
   与模块权限的默认口径不同：扩展位对管理员**默认全关**，必须由站长显式授予（K3）；
   超级站长（owner）恒全有。menu_admin_ai=管理员AI 入口可见；api_admin_ai_chat=可调用管理员AI 接口；
   menu_rbac/api_rbac_manage=角色与权限管理页（页面本身另有 ownerOnly 兜底）。 */
const EXTRA_PERMS = [
  { key: 'menu_admin_ai', name: '菜单：管理员AI 入口可见' },
  { key: 'api_admin_ai_chat', name: '接口：管理员AI 对话可用' },
  { key: 'menu_rbac', name: '菜单：角色 & 权限管理可见' },
  { key: 'api_rbac_manage', name: '接口：角色 & 权限管理可操作' },
];
const EXTRA_KEYS = EXTRA_PERMS.map(p => p.key);
function extraPerms(user) {
  if (!user) return [];
  if (isOwner(user)) return EXTRA_KEYS.slice();
  if (normalizeRole(user) !== 'admin') return [];
  try {
    return db.prepare('SELECT perm FROM admin_permissions WHERE admin_id=?').all(user.id).map(r => r.perm).filter(k => EXTRA_KEYS.includes(k));
  } catch { return []; }
}
function hasExtra(user, key) {
  if (isOwner(user)) return true; // (Bug5) 同 hasPerm：站长对任何扩展位一律放行
  return extraPerms(user).includes(key);
}

module.exports = { adminAuth, ownerOnly, signAdminToken, verifyAdminToken, requirePerm, canActOnUser, PERM_CATALOG, PERM_KEYS, effectivePerms, hasPerm, permForRoute, permGuard, EXTRA_PERMS, EXTRA_KEYS, extraPerms, hasExtra, isOwner, isAdminUser, normalizeRole, permDeniedMsg };
