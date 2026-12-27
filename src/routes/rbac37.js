/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (37·K) 角色 & 权限管理（RBAC 补齐）：在第 4/25 轮 15 模块权限体系之上扩展——
 * - 权限目录补第二层标识：menu 前缀（菜单可见）与 api 前缀/扩展位（功能可用），映射回既有模块权限；
 * - 角色模板：内置「超级站长」「管理员」（不可删）+ 可自定义角色；给账号套角色 = 把模板权限写入 admin_permissions；
 * - 管理员AI 的 menu_admin_ai / api_admin_ai_chat 对管理员默认关（K3），站长勾选开启；超级站长恒全有；
 * - 迁移不锁人：存量管理员只补 admin_role_id 指向内置管理员角色，不改动其既有 admin_permissions 行；
 * - 权限变更全写审计（admin_logs，站长可见不可删）。 */
const express = require('express');
const db = require('../db');
const fs = require('fs');
const path = require('path');
const { adminAuth, ownerOnly, PERM_CATALOG, PERM_KEYS, EXTRA_PERMS, EXTRA_KEYS, effectivePerms, extraPerms, isOwner, isAdminUser } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');

const router = express.Router();
router.use(adminAuth);

db.exec(`CREATE TABLE IF NOT EXISTS admin_roles37 (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT DEFAULT '', builtin INTEGER DEFAULT 0,
  perms TEXT DEFAULT '{}', created_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
)`);
try { db.prepare('ALTER TABLE users ADD COLUMN admin_role_id INTEGER DEFAULT 0').run(); } catch {}

const ALL = { modules: PERM_KEYS.slice(), extras: EXTRA_KEYS.slice() };
function seedRoles() {
  const n = db.prepare('SELECT COUNT(*) c FROM admin_roles37').get().c;
  if (n > 0) return;
  const now = Date.now();
  db.prepare('INSERT INTO admin_roles37 (id, name, builtin, perms, created_at, updated_at) VALUES (1, ?, 1, ?, ?, ?)').run('超级站长', JSON.stringify(ALL), now, now);
  // 内置管理员：模块按存量口径全量（不锁人），扩展位默认全关（K3）
  db.prepare('INSERT INTO admin_roles37 (id, name, builtin, perms, created_at, updated_at) VALUES (2, ?, 1, ?, ?, ?)').run('管理员', JSON.stringify({ modules: PERM_KEYS.slice(), extras: [] }), now, now);
}
seedRoles();
/* 迁移：存量管理员补角色指向（只写 admin_role_id，不动 admin_permissions） */
try {
  db.prepare("UPDATE users SET admin_role_id=1 WHERE lower(trim(role)) IN ('owner','super_admin','superadmin') AND (admin_role_id IS NULL OR admin_role_id=0)").run();
  db.prepare("UPDATE users SET admin_role_id=2 WHERE role='admin' AND (admin_role_id IS NULL OR admin_role_id=0)").run();
} catch {}

/* 菜单目录：tab → 所属模块（与 public/admin/admin.js 的 TAB_PERM 对齐）+ 特殊入口 */
const MENU37 = [
  ['adminai', '管理员AI', 'extra:menu_admin_ai'], ['dashboard', '数据看板', 'dashboard'],
  ['users', '用户管理', 'users'], ['ucenter', '用户中心', 'users'], ['msgprivate', '私聊检索', 'users'], ['msggroup', '群聊检索', 'users'],
  ['groups', '群组管理', 'users'], ['checkins', '打卡记录', 'users'], ['favorites', '收藏记录', 'users'], ['filesarch', '文件归档', 'users'],
  ['moments', '动态管理', 'content'], ['comments', '评论管理', 'content'], ['verify', '认证审核', 'content'], ['certify', '认证管理', 'content'],
  ['feedbacks', '意见反馈', 'content'], ['reports', '举报处理', 'content'], ['review', '审核中心', 'content'], ['hot', '热度管理', 'content'],
  ['invites', '邀请码', 'invites'], ['giftloan', '礼物与贷款', 'invites'],
  ['announce', '公告管理', 'announce'], ['words', '敏感词', 'announce'],
  ['stockadm', '炒股后台', 'stock'], ['lottery', '彩票管理', 'lottery'],
  ['lifeadm', '生活服务', 'live'], ['liveadm', '直播管理', 'live'], ['kuaishuai', '快刷管理', 'live'],
  ['security', '安全中心', 'security'], ['secadm', '安全管控', 'security'], ['secguard', '安全防护', 'security'], ['faceadm', '人脸管控中心', 'security'],
  ['secxss', 'XSS 防护', 'security'], ['secddos', 'DDoS 防护', 'security'], ['secleak', '防扒中心', 'security'], ['seccheck', '安全自查中心', 'security'],
  ['qrpay', '扫码支付', 'wallet'], ['soc', '安全运营 SOC', 'security'], ['power', '高级权限中心', 'security'], ['pastelogs', '粘贴日志', 'security'],
  ['locadm', '定位管控', 'location'], ['siteset', '站点设置', 'siteset'], ['system', '系统管理', 'system'],
  ['aimodel', 'AI 大模型管理', 'system'], ['aibutler', 'AI 管家（后台）', 'system'], ['emailadm', '邮箱管理', 'system'],
  ['rbac', '角色 & 权限管理', 'extra:menu_rbac'], ['admins', '管理员管理', 'owner'], ['logs', '操作日志', 'logs'],
  ['retention', '留存与活跃', 'dashboard'], ['accounts', '实时账户', 'wallet'], ['perms', '权限策略管理', 'security'],
  ['appversions', '发版与协议', 'siteset'] /* (Bug5) 与接口统一归 siteset，站长恒可见 */, ['oneclick', '一键管理网站', 'system'], ['exceptions', '异常中心', 'system'],
  ['myperms', '我的权限', null], ['account', '我的账号', null],
  /* (v1.4.0) 运营增强二期 7 页，权限位与前端 TAB_PERM 一致 */
  ['ledger', '交易对账中心', 'wallet'], ['churn', '流失预警', 'dashboard'],
  ['tickets', '工单客服', 'content'], ['reviewtickets', '审核工单', 'content'], ['modrules', '自动审核规则', 'content'],
  ['pushcenter', '推送中心', 'announce'], ['adminrisk', '管理员登录风控', 'security'],
  /* (v1.5.0) 运营增强三期 12 页，权限位与前端 TAB_PERM 一致 */
  ['apimon', '接口监控', 'system'], ['clienterrors', '错误日志中心', 'system'], ['taskqueue', '任务队列', 'system'],
  ['segments', '用户分层分群', 'users'], ['channels', '注册渠道分析', 'users'],
  ['blacklist', '黑名单/灰名单池', 'security'], ['devices', '设备风控台账', 'security'], ['assets', '用户资产总览', 'wallet'],
  ['schedpub', '内容定时发布', 'content'], ['heatctl', '热度人工干预', 'content'],
  ['dmspam', '私信骚扰拦截', 'content'], ['topics', '话题管理', 'content'],
  /* (v1.6.0) 运营增强四期 14 页 */
  ['dressupadm', '装扮管理', 'content'], ['mascotadm', '吉祥物设置', 'siteset'], ['activityCenter', '活动运营中心', 'announce'], ['couponCenter', '优惠券/奖励包', 'wallet'],
  ['loanRisk', '贷款风控仪表盘', 'wallet'], ['stockControl', '股票行情管控台', 'stock'],
  ['lotteryAdmin', '彩票开奖管理', 'lottery'], ['riskOps', '操作回放', 'security'],
  ['ipRisk', 'IP 风控面板', 'security'], ['keyManage', '证书&密钥管理', 'security'],
  ['privacyMask', '隐私数据脱敏', 'security'], ['logArchive', '日志归档管理', 'system'],
  ['channelManage', '通知渠道', 'system'], ['configDiff', '配置变更对比', 'system'],
  ['healthProbe', '服务健康探针', 'system'], ['autoRules', '自动化任务编排', 'system'],
  /* (v1.15.2) 注入页登记目录：此前 11 页不在 MENU37，普通管理员永远进不去也无法授权 */
  ['v113face', '人脸图片管理', 'security'], ['v113device', '设备与登录管理', 'security'],
  ['v113cooldown', '风控冷却配置', 'security'], ['v113accel', '加速引擎配置', 'system'],
  ['v113keepalive', '保活与推送管理', 'system'], ['v113wheelaccount', '抽奖账户', 'content'],
  ['v113redeem', '兑换码管理', 'content'], ['v113audit', '审计日志（v1.13）', 'logs'],
  ['v114nfc', 'NFC 管理', 'security'], ['v114bluetooth', '蓝牙管理', 'security'], ['v1165optin', '人脸算法优化授权', 'security'], ['v1170algo', '算法中心', 'system'],
  ['virus115', '病毒查杀', 'security'],
  /* (v1.16.2) 动态注入页补登记：stock27 此前不在目录，stock 权限管理员看不到、普通管理员靠注入时序漏显 */
  ['stock27', '股票管控中心', 'stock'],
  ['perfadm', '性能概览 · 加速引擎', 'dashboard'],
  ['backupadm', '备份与存储', 'system'], ['latency1172', '延迟看板', 'dashboard'],
  /* (v1.18.x) 动态注入页补登记：8 页此前不在 MENU37（侧栏按钮由各 *-admin.js
     运行时注入、index.html 无 data-tab，自愈扫描也扫不到），普通管理员永远
     进不去、角色页也无从勾选。模块位与各页 injectNav 登记的 TAB_PERM 一致。 */
  ['trade118', '模拟交易市场', 'stock'], ['lottery1183', '彩票一体化', 'lottery'],
  ['wealth1186', '模拟理财', 'wallet'], ['arena1186', '加密竞速', 'wallet'],
  ['fx1187', '全球货币', 'wallet'], ['equity', '上市公司股权', 'wallet'],
  ['vpay', '虚拟支付', 'wallet'], ['chessai', '象棋 AI', 'system'],
  /* fix1298 动态页补登记:此前 8 页不在目录,普通管理员不可达且无法授权 */
  ['albumPriv', '相册隐私', 'content'], ['oss122', '开源工坊', 'system'],
  ['ownerInbox', '站长消息中心', 'content'], ['tax1232', '税务管理', 'wallet'],
  ['tree1238', '圣诞树活动', 'content'], ['v121', '人脸算法', 'system'],
  ['econ120', '通胀经济', 'wallet'], ['econ120war', '战争推演', 'wallet'],
].map(([tab, name, module]) => ({ tab, name, module }));

/* ---------- (Bug5) 菜单目录自愈 ----------
 * 根因复盘：历轮新增页只加了 index.html 侧栏按钮、漏登记 MENU37/TAB_PERM，前端按
 * 「不在可见清单」把入口藏掉或点开报权限不足，且角色页里根本没有这一页可勾。
 * 自愈：启动时扫描已注册的侧栏页签（public/admin/index.html 的 data-tab + 分组标题），
 * 与目录对比，缺失项自动补齐：名称取按钮文案，默认权限位按分组推断，
 * 站长恒可见（menusFor 对 owner 直接全量）。补齐清单记入 HEALED37 并经 /catalog 下发，
 * 启动日志亦打印，便于发版时核对。以后新增页忘了登记也不会再被藏。 */
const GROUP_DEFAULT_MODULE = {
  '智能': 'extra:menu_admin_ai', '概览': 'dashboard', '用户': 'users', '内容': 'content',
  '运营': 'content', '安全': 'security', '系统': 'system',
};
function scanRegisteredTabs(html) {
  const out = [];
  let group = '';
  const re = /<div class="side-h">([^<]+)<\/div>|<button[^>]*data-tab="([A-Za-z0-9_]+)"[^>]*>([\s\S]*?)<\/button>/g;
  let m;
  while ((m = re.exec(String(html || '')))) {
    if (m[1]) { group = m[1].trim(); continue; }
    const name = m[3].replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').trim() || m[2];
    out.push({ tab: m[2], name, group });
  }
  return out;
}
function healMenuCatalog(registered, base) {
  const menus = (base || MENU37).slice();
  const known = new Set(menus.map(x => x.tab));
  const healed = [];
  for (const t of registered || []) {
    if (!t || !t.tab || known.has(t.tab)) continue;
    const entry = {
      tab: t.tab, name: t.name || t.tab,
      module: GROUP_DEFAULT_MODULE[t.group] || 'system', group: t.group || '', healed: true,
    };
    menus.push(entry); known.add(t.tab); healed.push(entry);
  }
  return { menus, healed };
}
let HEALED37 = [];
try {
  const html = fs.readFileSync(path.join(__dirname, '../../public/admin/index.html'), 'utf8');
  const r = healMenuCatalog(scanRegisteredTabs(html), MENU37);
  MENU37.length = 0; MENU37.push(...r.menus);
  HEALED37 = r.healed;
  if (HEALED37.length) console.log('[rbac] 菜单目录自愈补齐 ' + HEALED37.length + ' 页：' + HEALED37.map(x => x.tab + '(' + x.name + '→' + x.module + ')').join('、'));
} catch (e) { console.log('[rbac] 菜单目录自愈扫描失败（不影响启动）：' + (e && e.message)); }

function roleOf(user) {
  if (!user || !user.admin_role_id) return null;
  const r = db.prepare('SELECT * FROM admin_roles37 WHERE id=?').get(user.admin_role_id);
  if (!r) return null;
  let perms = {}; try { perms = JSON.parse(r.perms || '{}'); } catch {}
  return {
    id: r.id, name: r.name, builtin: !!r.builtin,
    modules: perms.modules || [], extras: perms.extras || [],
    menu_allow: Array.isArray(perms.menu_allow) ? perms.menu_allow : [],
    menu_deny: Array.isArray(perms.menu_deny) ? perms.menu_deny : [],
  };
}
function menusFor(user) {
  /* (Bug5) 超级站长无条件全页可见：不看目录登记、不看角色模板、不看 admin_permissions。 */
  if (isOwner(user)) return MENU37.map(m => m.tab);
  const mods = effectivePerms(user);
  const extras = extraPerms(user);
  const visible = new Set(MENU37.filter(m => {
    if (m.module === null) return true;
    if (m.module === 'owner') return false;
    if (String(m.module).startsWith('extra:')) return extras.includes(m.module.slice(6));
    return mods.includes(m.module);
  }).map(m => m.tab));
  /* (Bug5) 角色按页勾选覆写：menu_allow 单独放行某页菜单，menu_deny 单独关掉某页
     （模块权限不变）。我的账号/我的权限恒可见，防管理员把自己锁在门外。 */
  const role = roleOf(user);
  if (role) {
    for (const t of role.menu_allow) if (MENU37.some(m => m.tab === t)) visible.add(t);
    for (const t of role.menu_deny) if (t !== 'account' && t !== 'myperms') visible.delete(t);
  }
  visible.add('account'); visible.add('myperms');
  return MENU37.map(m => m.tab).filter(t => visible.has(t));
}
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });

/* ---------- 目录与本人 ---------- */
router.get('/catalog', (req, res) => ok(res, { modules: PERM_CATALOG, extras: EXTRA_PERMS, menus: MENU37, healed: HEALED37, total: MENU37.length }));
router.get('/my-menus', (req, res) => ok(res, { menus: menusFor(req.admin), extras: extraPerms(req.admin), perms: effectivePerms(req.admin), is_owner: isOwner(req.admin), role: req.admin.role, catalog: MENU37.map(m => m.tab) }));
router.get('/my-perms', (req, res) => {
  const role = roleOf(req.admin);
  ok(res, {
    account: req.admin.account, is_owner: isOwner(req.admin), role_name: isOwner(req.admin) ? '超级站长' : (role ? role.name : '管理员'),
    modules: effectivePerms(req.admin), extras: extraPerms(req.admin), menus: menusFor(req.admin),
  });
});

/* ---------- 角色管理（仅超级站长） ---------- */
router.get('/roles', ownerOnly, (req, res) => {
  const rows = db.prepare('SELECT * FROM admin_roles37 ORDER BY id').all().map(r => {
    let perms = {}; try { perms = JSON.parse(r.perms || '{}'); } catch {}
    const users = db.prepare('SELECT COUNT(*) c FROM users WHERE admin_role_id=?').get(r.id).c;
    return { id: r.id, name: r.name, builtin: !!r.builtin, modules: perms.modules || [], extras: perms.extras || [], menu_allow: perms.menu_allow || [], menu_deny: perms.menu_deny || [], users };
  });
  ok(res, { rows });
});
/* (Bug5) 角色保存即生效：把模板模块/扩展位同步写入该角色全部账号的 admin_permissions
   （站长账号跳过，站长本就全权）；按页勾选覆写由 menusFor 实时读模板，无需逐账号落库。 */
function applyRoleToUsers(roleId, modules, extras) {
  const users = db.prepare('SELECT id, role FROM users WHERE admin_role_id=?').all(roleId)
    .filter(u => !isOwner(u));
  const del = db.prepare('DELETE FROM admin_permissions WHERE admin_id=?');
  const ins = db.prepare('INSERT INTO admin_permissions (admin_id, perm) VALUES (?, ?)');
  const rows = [...modules, ...extras];
  for (const u of users) {
    del.run(u.id);
    if (!rows.length) ins.run(u.id, '__none__');
    rows.forEach(k => ins.run(u.id, k));
  }
  return users.length;
}
router.post('/roles', ownerOnly, (req, res) => {
  const body = req.body || {};
  const name = String(body.name || '').trim().slice(0, 20);
  const modules = (Array.isArray(body.modules) ? body.modules : []).filter(k => PERM_KEYS.includes(k));
  const extras = (Array.isArray(body.extras) ? body.extras : []).filter(k => EXTRA_KEYS.includes(k));
  const tabs = new Set(MENU37.map(m => m.tab));
  const menu_allow = (Array.isArray(body.menu_allow) ? body.menu_allow : []).filter(t => tabs.has(t));
  const menu_deny = (Array.isArray(body.menu_deny) ? body.menu_deny : []).filter(t => tabs.has(t) && !menu_allow.includes(t));
  const perms = { modules, extras, menu_allow, menu_deny };
  const id = Number(body.id || 0);
  if (id) {
    const r = db.prepare('SELECT * FROM admin_roles37 WHERE id=?').get(id);
    if (!r) return res.status(404).json({ code: 404, msg: '角色不存在' });
    if (id === 1) return res.status(400).json({ code: 400, msg: '超级站长角色权限锁定为全量，不可修改（站长恒全权，无需勾选）' });
    const newName = r.builtin ? r.name : (name || r.name);
    db.prepare('UPDATE admin_roles37 SET name=?, perms=?, updated_at=? WHERE id=?').run(newName, JSON.stringify(perms), Date.now(), id);
    const applied = applyRoleToUsers(id, modules, extras);
    writeLog(req.admin.id, 'rbac37_role_update', 'role', id, { name: newName, modules, extras, menu_allow, menu_deny, applied_users: applied }, req.ip);
    return ok(res, { id, applied_users: applied, msg: '已保存并即时生效：已同步到该角色 ' + applied + ' 个账号，对方刷新后台菜单即按新权限显示' });
  }
  if (!name) return res.status(400).json({ code: 400, msg: '角色名不能为空' });
  if (db.prepare('SELECT 1 FROM admin_roles37 WHERE name=?').get(name)) return res.status(400).json({ code: 400, msg: '同名角色已存在' });
  const info = db.prepare('INSERT INTO admin_roles37 (name, builtin, perms, created_at, updated_at) VALUES (?, 0, ?, ?, ?)').run(name, JSON.stringify(perms), Date.now(), Date.now());
  writeLog(req.admin.id, 'rbac37_role_create', 'role', Number(info.lastInsertRowid), { name, modules, extras, menu_allow, menu_deny }, req.ip);
  ok(res, { id: Number(info.lastInsertRowid), applied_users: 0 });
});
router.post('/roles/:id/delete', ownerOnly, (req, res) => {
  const id = Number(req.params.id);
  const r = db.prepare('SELECT * FROM admin_roles37 WHERE id=?').get(id);
  if (!r) return res.status(404).json({ code: 404, msg: '角色不存在' });
  if (r.builtin) return res.status(400).json({ code: 400, msg: '内置角色不可删除' });
  db.prepare('UPDATE users SET admin_role_id=2 WHERE admin_role_id=?').run(id);
  db.prepare('DELETE FROM admin_roles37 WHERE id=?').run(id);
  writeLog(req.admin.id, 'rbac37_role_delete', 'role', id, { name: r.name }, req.ip);
  ok(res, { deleted: true });
});
router.post('/assign', ownerOnly, (req, res) => {
  const uid = Number((req.body || {}).user_id || 0), rid = Number((req.body || {}).role_id || 0);
  const u = db.prepare('SELECT id, role, account FROM users WHERE id=?').get(uid);
  if (!u) return res.status(404).json({ code: 404, msg: '用户不存在' });
  if (!isAdminUser(u)) return res.status(400).json({ code: 400, msg: '该账号不是管理员，先在「管理员管理」任命' });
  const role = roleOf({ admin_role_id: rid });
  if (!role) return res.status(404).json({ code: 404, msg: '角色不存在' });
  if (rid === 1 && !isOwner(u)) return res.status(400).json({ code: 400, msg: '「超级站长」角色只能给站长账号。如需把该账号提升为站长，请在「管理员管理」修改其账号角色；普通管理员请套用其它角色并逐页勾选。' });
  if (isOwner(u) && rid !== 1) return res.status(400).json({ code: 400, msg: '站长账号恒全权，不能套用受限角色（套了也不会生效）。' });
  const now = Date.now();
  db.prepare('DELETE FROM admin_permissions WHERE admin_id=?').run(uid);
  const ins = db.prepare('INSERT INTO admin_permissions (admin_id, perm) VALUES (?, ?)');
  const rows = [...(role.modules || []), ...(role.extras || [])];
  if (!rows.length) ins.run(uid, '__none__'); // 哨兵行：防「无行=全量」的存量口径把空权限放大
  rows.forEach(k => ins.run(uid, k));
  db.prepare('UPDATE users SET admin_role_id=? WHERE id=?').run(rid, uid);
  writeLog(req.admin.id, 'rbac37_assign', 'user', uid, { account: u.account, role_id: rid, role_name: role.name, modules: role.modules, extras: role.extras }, req.ip);
  ok(res, { user_id: uid, role_id: rid, role_name: role.name });
});

/* ---------- 账号权限查询（仅超级站长） ---------- */
router.get('/account', ownerOnly, (req, res) => {
  const account = String(req.query.account || '').trim();
  if (!account) return res.status(400).json({ code: 400, msg: '请输入账号' });
  const u = db.prepare('SELECT id, account, username, role, admin_role_id FROM users WHERE account=?').get(account);
  if (!u) return res.status(404).json({ code: 404, msg: '账号不存在' });
  const role = roleOf(u);
  const menus = menusFor(u);
  const allTabs = MENU37.map(m => m.tab);
  ok(res, {
    user: { id: u.id, account: u.account, username: u.username, role: u.role, is_owner: isOwner(u) },
    role_name: isOwner(u) ? '超级站长' : (role ? role.name : '（未分配角色）'),
    modules: effectivePerms(u), extras: extraPerms(u), menus,
    denied: allTabs.filter(t => !menus.includes(t)),
  });
});

module.exports = router;
module.exports.menusFor = menusFor;
module.exports.MENU37 = MENU37;
module.exports.HEALED37 = HEALED37;
module.exports.scanRegisteredTabs = scanRegisteredTabs;
module.exports.healMenuCatalog = healMenuCatalog;
