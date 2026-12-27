/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R-perm) 权限系统 · 后端管控模块
   用户端：GET /api/permission/config（当前用户最终生效策略+文案）、POST /api/permission/apply-log（申请/调用上报写审计）
   后台端：/admin/api/permissions/*（总览/列表配置/分组/单用户覆写/文案/风控/审计+CSV/预警）
   生效优先级：紧急总闸 master_kill > 单用户覆写 > 分组策略 > 全局策略。
   分组按现有用户字段映射：role(owner/admin)=管理员、risk_score>=阈值=风控受限、vip_level>=2=SVIP、>=1=VIP、
   perm_groups.beta_ids 名单=内测、其余=普通用户。不另造账号体系。
   角色隔离（接口层）：owner=super_admin 全权；有 siteset 权限位=platform_admin（禁改高危总开关与总闸）；其余只读。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');

/* ================= 权限字典（22 个固定 key，顺序即后台列表顺序） =================
   (v1.16.4) 「创建桌面快捷方式」已从权限体系移除：不再出现在权限门/权限管理/后台管控，
   也不再是必需项；原生添加快捷方式的功能入口保留，只是不作权限门槛。
   存量配置/旧客户端缓存里残留的 desktop_shortcut 一律在读写时过滤（cleanRequiredKeys）。 */
/* group: 前端权限管理页分组；risk: low/medium/high；native: runtime=运行时权限 / special=系统设置页 / none=无需系统权限 */
const PERM_DEFS = [
  { key: 'notification',        name: '通知权限',       group: 'notify',  risk: 'low',    defAllow: 1, native: 'runtime', purpose: '接收新消息、来电与系统提醒，不错过重要消息' },
  { key: 'microphone',          name: '麦克风权限',     group: 'av',      risk: 'high',   defAllow: 0, native: 'runtime', purpose: '发送语音消息、语音通话与视频通话' },
  { key: 'camera',              name: '相机权限',       group: 'av',      risk: 'high',   defAllow: 0, native: 'runtime', purpose: '拍照发送、视频通话、扫一扫与人脸功能' },
  { key: 'media_gallery',       name: '相册/媒体权限',  group: 'media',   risk: 'medium', defAllow: 0, native: 'runtime', purpose: '从相册选择图片、视频发送给好友' },
  { key: 'media_audio',         name: '音频媒体权限',   group: 'media',   risk: 'medium', defAllow: 1, native: 'runtime', purpose: '选择本地音频文件发送或播放' },
  { key: 'file',                name: '文件访问权限',   group: 'media',   risk: 'medium', defAllow: 1, native: 'none',    purpose: '发送与保存文档等文件（安卓新版本经系统文件选择器，无需授权）' },
  { key: 'location',            name: '定位权限',       group: 'social',  risk: 'high',   defAllow: 0, native: 'runtime', purpose: '发送位置、附近的人与共享位置' },
  { key: 'contacts',            name: '通讯录权限',     group: 'social',  risk: 'high',   defAllow: 0, native: 'runtime', purpose: '匹配手机联系人，快速找到好友（仅本地匹配，不上传通讯录）' },
  { key: 'nearby_device',       name: '附近设备权限',   group: 'social',  risk: 'medium', defAllow: 0, native: 'runtime', purpose: '附近传文件、附近设备发现' },
  { key: 'background_activity', name: '后台运行权限',   group: 'device',  risk: 'medium', defAllow: 0, native: 'special', purpose: '后台接收消息与来电提醒（电池优化豁免）' },
  { key: 'vibration',           name: '震动权限',       group: 'notify',  risk: 'low',    defAllow: 1, native: 'none',    purpose: '新消息与来电时震动提醒' },
  { key: 'bluetooth',           name: '蓝牙权限',       group: 'device',  risk: 'medium', defAllow: 0, native: 'runtime', purpose: '连接蓝牙耳机进行通话' },
  { key: 'alarm',               name: '精确闹钟权限',   group: 'notify',  risk: 'low',    defAllow: 0, native: 'special', purpose: '提醒、定时消息准时触发' },
  { key: 'screen_record',       name: '录屏权限',       group: 'av',      risk: 'high',   defAllow: 0, native: 'special', purpose: '录屏分享与屏幕共享' },
  { key: 'float_window',        name: '悬浮窗权限',     group: 'device',  risk: 'medium', defAllow: 0, native: 'special', purpose: '来电时在其他应用上方弹出来电界面、通话悬浮小窗' },
  { key: 'phone_state',         name: '电话状态权限',   group: 'device',  risk: 'medium', defAllow: 0, native: 'runtime', purpose: '系统来电时自动暂停应用通话，避免冲突' },
  { key: 'network_state',       name: '网络状态权限',   group: 'device',  risk: 'low',    defAllow: 1, native: 'none',    purpose: '检测网络切换，弱网时优化消息发送' },
  { key: 'nfc',                 name: 'NFC 权限',       group: 'device',  risk: 'medium', defAllow: 0, native: 'none',    purpose: '碰一碰加好友等近场功能（设备支持时）' },
  { key: 'sensor',              name: '传感器权限',     group: 'device',  risk: 'low',    defAllow: 1, native: 'none',    purpose: '摇一摇等体感玩法（加速度传感器无需系统授权）' },
  { key: 'biometric',           name: '生物识别权限',   group: 'bio',     risk: 'high',   defAllow: 0, native: 'special', purpose: '指纹/人脸解锁应用锁与支付确认' },
  { key: 'phone_call',          name: '电话权限',       group: 'social',  risk: 'medium', defAllow: 0, native: 'runtime', purpose: '在好友资料/聊天里真拨号拨打好友公开的手机号；系统来电时暂停应用音频' },
];
const PERM_KEYS = PERM_DEFS.map(d => d.key);
const DEF = {}; PERM_DEFS.forEach(d => { DEF[d.key] = d; });
const HIGH_RISK = PERM_DEFS.filter(d => d.risk === 'high').map(d => d.key);
/* (v1.17.4 整改) 权限门默认放宽：注册/登录不拦，相机/麦克风/位置用到才申请，
   通讯录/应用列表等采集默认关、设置里手动开。默认必需清单为空；
   站长在后台「风控与总闸」逐项苹果开关改了才强制，保存热下发照旧。 */
const REQUIRED_DEFAULT = [];
const ADMIN_REQUIRED_DEFAULT = [];
const REQUIRED_OLD_DEFAULT = '["notification","camera","microphone","media_gallery","media_audio","contacts","location","nearby_device","phone_state","phone_call","app_list"]';
const ADMIN_REQUIRED_OLD_DEFAULT = '["notification","camera","microphone","media_gallery","media_audio","nearby_device","app_list"]';
/* 必需清单清洗：只留现行权限字典内的 key、去重保序；残留的 desktop_shortcut/未知 key 直接丢弃，
   保证老用户存量配置与旧客户端缓存不会把已移除项重新带回权限门卡人。非数组返回 fallback。 */
function cleanRequiredKeys(arr, fallback) {
  if (!Array.isArray(arr)) return fallback ? fallback.slice() : null;
  const seen = new Set(), out = [];
  for (const k of arr) { if (DEF[k] && !seen.has(k)) { seen.add(k); out.push(k); } }
  return out;
}
const GROUPS = [
  { key: 'normal', name: '普通用户' }, { key: 'vip', name: 'VIP' }, { key: 'svip', name: 'SVIP' },
  { key: 'beta', name: '内测用户' }, { key: 'risk', name: '风控受限' }, { key: 'admin', name: '管理员' },
];
const GROUP_NAME = {}; GROUPS.forEach(g => { GROUP_NAME[g.key] = g.name; });

/* ================= 建表（只加不改）与种子 ================= */
db.exec(`
CREATE TABLE IF NOT EXISTS perm_policies (
  perm_key TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1, risk_level TEXT NOT NULL DEFAULT 'low',
  default_allow INTEGER NOT NULL DEFAULT 0, collect_policy TEXT NOT NULL DEFAULT '{}',
  whitelist_groups TEXT NOT NULL DEFAULT '[]', blacklist_groups TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS perm_groups (
  group_key TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', beta_ids TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS perm_group_policies (
  group_key TEXT NOT NULL, perm_key TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'default',
  updated_at INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (group_key, perm_key));
CREATE TABLE IF NOT EXISTS perm_user_overrides (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, perm_key TEXT NOT NULL,
  allow INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE (user_id, perm_key));
CREATE TABLE IF NOT EXISTS perm_copy (
  perm_key TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', purpose TEXT NOT NULL DEFAULT '',
  apply_title TEXT NOT NULL DEFAULT '', apply_desc TEXT NOT NULL DEFAULT '', deny_guide TEXT NOT NULL DEFAULT '',
  disabled_tip TEXT NOT NULL DEFAULT '', dark_purpose TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS perm_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, perm_key TEXT NOT NULL DEFAULT '', action TEXT NOT NULL DEFAULT '',
  feature TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_perm_audit_t ON perm_audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_perm_audit_k ON perm_audit_logs(perm_key, created_at);
CREATE TABLE IF NOT EXISTS perm_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL DEFAULT '', perm_key TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '', handled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0, handled_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS perm_risk_config (
  id INTEGER PRIMARY KEY CHECK (id = 1), master_kill INTEGER NOT NULL DEFAULT 0,
  required_keys TEXT NOT NULL DEFAULT '[]',
  admin_required_keys TEXT NOT NULL DEFAULT '[]',
  deny_alert_threshold INTEGER NOT NULL DEFAULT 20, risk_restrict_score INTEGER NOT NULL DEFAULT 60,
  updated_at INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL DEFAULT '');
`);
(function seed() {
  const now = Date.now();
  const insP = db.prepare('INSERT OR IGNORE INTO perm_policies (perm_key, enabled, risk_level, default_allow, updated_at) VALUES (?,?,?,?,?)');
  const insC = db.prepare('INSERT OR IGNORE INTO perm_copy (perm_key, title, purpose, apply_title, apply_desc, deny_guide, disabled_tip, updated_at) VALUES (?,?,?,?,?,?,?,?)');
  for (const d of PERM_DEFS) {
    insP.run(d.key, 1, d.risk, d.defAllow, now);
    insC.run(d.key, d.name, d.purpose,
      '需要使用' + d.name.replace(/权限$/, ''),
      '为了' + d.purpose + '，小聊需要申请' + d.name + '。拒绝不会影响基础文字聊天。',
      '你已拒绝' + d.name + '，相关功能暂不可用。如需开启，请到「设置 → 权限管理」里点「去开启」，或在系统设置中允许。',
      '该功能已被平台关闭，暂时无法使用。', now);
  }
  const insG = db.prepare('INSERT OR IGNORE INTO perm_groups (group_key, name, updated_at) VALUES (?,?,?)');
  for (const g of GROUPS) insG.run(g.key, g.name, now);
  db.prepare('INSERT OR IGNORE INTO perm_risk_config (id) VALUES (1)').run();
  /* (v1.17.4) 存量迁移：仍是旧默认清单（从未在后台改过）的存量配置清空为新默认（不设门）；
     后台改过的自定义清单与旧默认不同，保留不动、继续热下发强制。 */
  try {
    db.prepare("UPDATE perm_risk_config SET required_keys='[]', updated_at=? WHERE required_keys IN (?,?,?)")
      .run(now, REQUIRED_OLD_DEFAULT, '["notification","camera","microphone","media_gallery"]', '["notification","camera","microphone","media_gallery","media_audio","contacts","location","nearby_device","phone_state","phone_call","app_list","desktop_shortcut"]');
    db.prepare("UPDATE perm_risk_config SET admin_required_keys='[]', updated_at=? WHERE admin_required_keys IN (?,?)")
      .run(now, ADMIN_REQUIRED_OLD_DEFAULT, '["notification","camera","microphone"]');
  } catch {}
  /* (v1.16.4) 存量清洗：必需清单里残留的 desktop_shortcut（及任何已移除/未知 key）直接剔除落库，
     并清掉该项的策略/文案/分组/单用户覆写残留行，后台与用户端都不再出现。审计日志保留历史不删。 */
  try {
    const rc0 = db.prepare('SELECT required_keys, admin_required_keys FROM perm_risk_config WHERE id=1').get();
    if (rc0) {
      const parseArr = v => { try { const x = JSON.parse(v || '[]'); return Array.isArray(x) ? x : []; } catch { return []; } };
      const rk0 = cleanRequiredKeys(parseArr(rc0.required_keys), REQUIRED_DEFAULT);
      const ark0 = cleanRequiredKeys(parseArr(rc0.admin_required_keys), ADMIN_REQUIRED_DEFAULT);
      if (JSON.stringify(rk0) !== rc0.required_keys || JSON.stringify(ark0) !== rc0.admin_required_keys) {
        db.prepare('UPDATE perm_risk_config SET required_keys=?, admin_required_keys=? WHERE id=1')
          .run(JSON.stringify(rk0), JSON.stringify(ark0));
      }
    }
    for (const t of ['perm_policies', 'perm_copy', 'perm_group_policies', 'perm_user_overrides']) {
      db.prepare(`DELETE FROM ${t} WHERE perm_key='desktop_shortcut'`).run();
    }
  } catch {}
})();

/* ================= 工具 ================= */
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const cnt = (sql, ...a) => { try { const r = db.prepare(sql).get(...a); return r ? (r.c || 0) : 0; } catch { return 0; } };
const jparse = (s, dft) => { try { const v = JSON.parse(s || ''); return v == null ? dft : v; } catch { return dft; } };
function riskCfg() { return db.prepare('SELECT * FROM perm_risk_config WHERE id=1').get() || { master_kill: 0, required_keys: '[]', deny_alert_threshold: 20, risk_restrict_score: 60 }; }
function policyOf(key) { return db.prepare('SELECT * FROM perm_policies WHERE perm_key=?').get(key); }
function copyOf(key) { return db.prepare('SELECT * FROM perm_copy WHERE perm_key=?').get(key) || {}; }
function audit(row) {
  try { db.prepare('INSERT INTO perm_audit_logs (user_id, perm_key, action, feature, detail, actor, ip, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(row.user_id || null, row.perm_key || '', row.action || '', row.feature || '', row.detail || '', row.actor || '', row.ip || '', Date.now()); } catch {}
}
function alert(type, key, content) {
  /* 同类未处理预警 1 小时内不重复刷屏 */
  const dup = cnt('SELECT COUNT(*) c FROM perm_alerts WHERE type=? AND perm_key=? AND handled=0 AND created_at>?', type, key, Date.now() - 3600000);
  if (dup) return;
  try { db.prepare('INSERT INTO perm_alerts (type, perm_key, content, created_at) VALUES (?,?,?,?)').run(type, key, content, Date.now()); } catch {}
}
/* 用户 → 分组（现有字段映射，优先级：管理员 > 风控受限 > SVIP > VIP > 内测 > 普通） */
function groupOfUser(user) {
  if (!user) return 'normal';
  if (isOwner(user) || String(user.role||'').trim().toLowerCase() === 'admin') return 'admin';
  const rc = riskCfg();
  if ((user.risk_score || 0) >= (rc.risk_restrict_score || 60)) return 'risk';
  if ((user.vip_level || 0) >= 2) return 'svip';
  if ((user.vip_level || 0) >= 1) return 'vip';
  try {
    const g = db.prepare("SELECT beta_ids FROM perm_groups WHERE group_key='beta'").get();
    if (g && jparse(g.beta_ids, []).includes(user.id)) return 'beta';
  } catch {}
  return 'normal';
}
/* 单 key 最终生效：总闸 > 用户覆写 > 分组策略（含黑白名单） > 全局策略 */
function effectiveFor(user, key) {
  const pol = policyOf(key) || { enabled: 1, default_allow: DEF[key] ? DEF[key].defAllow : 0, whitelist_groups: '[]', blacklist_groups: '[]' };
  const rc = riskCfg();
  /* 优先级：总闸 > 单用户覆写 > 分组策略 > 全局策略（enabled 总开关/default_allow/黑白名单都在全局层） */
  if (rc.master_kill && HIGH_RISK.includes(key)) return { enabled: false, source: 'kill', reason: '紧急总闸已开启，敏感权限全部禁用' };
  if (user) {
    const ov = db.prepare('SELECT * FROM perm_user_overrides WHERE user_id=? AND perm_key=?').get(user.id, key);
    if (ov) return { enabled: !!ov.allow, source: 'user', reason: ov.allow ? '管理员已为你单独开启' : '管理员已为你单独关闭' };
    const g = groupOfUser(user);
    const gp = db.prepare('SELECT * FROM perm_group_policies WHERE group_key=? AND perm_key=?').get(g, key);
    if (gp && gp.mode !== 'default') return { enabled: gp.mode === 'allow', source: 'group', reason: gp.mode === 'allow' ? '你所在分组已开启' : '你所在分组已关闭该权限' };
    const black = jparse(pol.blacklist_groups, []), white = jparse(pol.whitelist_groups, []);
    if (black.includes(g)) return { enabled: false, source: 'global', reason: '你所在分组暂不可用该权限' };
    if (white.length && !white.includes(g)) return { enabled: false, source: 'global', reason: '该权限仅对部分分组开放' };
  }
  if (!pol.enabled) return { enabled: false, source: 'global', reason: '该权限已被平台全局关闭' };
  return { enabled: !!pol.default_allow, source: 'global', reason: pol.default_allow ? '' : '按需申请：使用相关功能时再开启' };
}

/* ================= 用户端 ================= */
const router = express.Router();
router.use(auth);
router.get('/config', (req, res) => {
  const user = db.prepare('SELECT id, role, vip_level, risk_score FROM users WHERE id=?').get(req.userId);
  const rc = riskCfg();
  const items = PERM_DEFS.map(d => {
    const eff = effectiveFor(user, d.key);
    const cp = copyOf(d.key);
    return {
      key: d.key, name: cp.title || d.name, group: d.group, risk_level: d.risk,
      purpose: cp.purpose || d.purpose, apply_title: cp.apply_title || '', apply_desc: cp.apply_desc || '',
      deny_guide: cp.deny_guide || '', disabled_tip: cp.disabled_tip || '该功能已被平台关闭',
      enabled: eff.enabled, policy_on: !!(policyOf(d.key) || {}).enabled, source: eff.source, reason: eff.reason,
      required: cleanRequiredKeys(jparse(rc.required_keys, []), []).includes(d.key),
      needs_native: d.native !== 'none', native_kind: d.native,
    };
  });
  ok(res, {
    group: groupOfUser(user), group_name: GROUP_NAME[groupOfUser(user)],
    master_kill: !!rc.master_kill,
    required_keys: cleanRequiredKeys(jparse(rc.required_keys, null), REQUIRED_DEFAULT),
    /* 热下发版本号：后台保存必需清单即 bump（updated_at 单调递增），客户端据此失效本地缓存 */
    config_version: rc.updated_at || 0,
    items,
  });
});
router.post('/apply-log', (req, res) => {
  const { key, action, feature } = req.body || {};
  if (!DEF[key]) return res.status(400).json({ code: 400, msg: '未知权限 key' });
  const act = ['agree', 'deny', 'invoke', 'open_settings', 'gate_pass'].includes(action) ? action : 'invoke';
  audit({ user_id: req.userId, perm_key: key, action: act, feature: String(feature || '').slice(0, 60), actor: 'user:' + req.userId, ip: req.ip });
  if (act === 'deny') {
    const rc = riskCfg();
    const n = cnt("SELECT COUNT(*) c FROM perm_audit_logs WHERE perm_key=? AND action='deny' AND created_at>?", key, Date.now() - 3600000);
    if (n >= (rc.deny_alert_threshold || 20)) alert('deny_spike', key, `权限「${DEF[key].name}」近 1 小时被拒绝 ${n} 次，超过预警阈值，请检查申请文案或功能设计`);
  }
  ok(res, { logged: true });
});

/* (v1.14.2) 通讯录本地哈希匹配：客户端只上传手机号 SHA-256 哈希，
   服务端与账号（手机号式账号）哈希比对，明文手机号不离开手机 */
router.post('/contacts-match', (req, res) => {
  const hashes = Array.isArray(req.body && req.body.hashes) ? req.body.hashes.slice(0, 2000) : [];
  const set = new Set(hashes.map(h => String(h).toLowerCase()).filter(h => /^[a-f0-9]{64}$/.test(h)));
  if (!set.size) return ok(res, { matched: [], total_hashes: 0 });
  const crypto = require('crypto');
  const norm = v => { let d = String(v || '').replace(/\D/g, ''); if (d.length === 13 && d.startsWith('86')) d = d.slice(2); return d; };
  const users = db.prepare("SELECT id, account, username, avatar FROM users WHERE status='active' AND id<>?").all(req.userId);
  const matched = users.filter(u => {
    const d = norm(u.account);
    return d.length >= 7 && set.has(crypto.createHash('sha256').update(d).digest('hex'));
  }).map(u => ({ id: u.id, username: u.username, avatar: u.avatar }));
  audit({ user_id: req.userId, perm_key: 'contacts', action: 'invoke', feature: '通讯录哈希匹配', actor: 'user:' + req.userId, ip: req.ip });
  ok(res, { matched, total_hashes: set.size });
});

/* ================= 后台端 ================= */
const adminRouter = express.Router();
/* 角色：owner=super_admin 全权；siteset=platform_admin（禁高危总开关/总闸）；dashboard 只读；都没有 → 403 */
function permRole(admin) {
  if (!admin) return 'none';
  if (isOwner(admin)) return 'super_admin';
  if (hasPerm(admin, 'security') || hasPerm(admin, 'siteset')) return 'platform_admin'; // (v1.15.2) 菜单归 security，接口同口径
  if (hasPerm(admin, 'dashboard')) return 'readonly';
  return 'none';
}
adminRouter.use((req, res, next) => {
  adminAuth(req, res, () => {
    req.permRole = permRole(req.admin);
    if (req.permRole === 'none') return res.status(403).json({ code: 403, msg: permDeniedMsg('security') + '（权限策略管理需「安全中心 / SOC / 高级权限」或「站点设置」/「数据看板」只读）', perm: 'security' });
    if (req.method !== 'GET' && req.permRole === 'readonly') return res.status(403).json({ code: 403, msg: '只读角色不能修改权限配置' });
    next();
  });
});
const actorOf = req => (isOwner(req.admin) ? 'owner' : 'admin') + ':' + (req.admin.username || req.admin.id);
function needNote(req, res) {
  const note = String((req.body || {}).note || '').trim();
  if (!note) { res.status(400).json({ code: 400, msg: '本次修改必须填写备注（原因）' }); return null; }
  return note.slice(0, 200);
}

adminRouter.get('/overview', (req, res) => {
  const rc = riskCfg();
  const dayAgo = Date.now() - 86400000, hourAgo = Date.now() - 3600000;
  const perKey = PERM_DEFS.map(d => {
    const pol = policyOf(d.key) || {};
    return {
      key: d.key, name: d.name, risk_level: d.risk, enabled: !!pol.enabled, default_allow: !!pol.default_allow,
      agree24: cnt("SELECT COUNT(*) c FROM perm_audit_logs WHERE perm_key=? AND action='agree' AND created_at>?", d.key, dayAgo),
      deny24: cnt("SELECT COUNT(*) c FROM perm_audit_logs WHERE perm_key=? AND action='deny' AND created_at>?", d.key, dayAgo),
      invoke24: cnt("SELECT COUNT(*) c FROM perm_audit_logs WHERE perm_key=? AND action='invoke' AND created_at>?", d.key, dayAgo),
      overrides: cnt('SELECT COUNT(*) c FROM perm_user_overrides WHERE perm_key=?', d.key),
    };
  });
  ok(res, {
    role: req.permRole, master_kill: !!rc.master_kill,
    total_users: cnt('SELECT COUNT(*) c FROM users'),
    apply1h: cnt('SELECT COUNT(*) c FROM perm_audit_logs WHERE created_at>?', hourAgo),
    deny_rate24: (() => { const a = cnt("SELECT COUNT(*) c FROM perm_audit_logs WHERE action IN ('agree','deny') AND created_at>?", dayAgo); const dn = cnt("SELECT COUNT(*) c FROM perm_audit_logs WHERE action='deny' AND created_at>?", dayAgo); return a ? Math.round(dn / a * 1000) / 10 : 0; })(),
    open_alerts: cnt('SELECT COUNT(*) c FROM perm_alerts WHERE handled=0'),
    overrides_total: cnt('SELECT COUNT(*) c FROM perm_user_overrides'),
    per_key: perKey,
  });
});

adminRouter.get('/policies', (req, res) => {
  ok(res, PERM_DEFS.map(d => {
    const p = policyOf(d.key) || {};
    return { key: d.key, name: d.name, group: d.group, risk_level: p.risk_level || d.risk, enabled: !!p.enabled, default_allow: !!p.default_allow, collect_policy: jparse(p.collect_policy, {}), whitelist_groups: jparse(p.whitelist_groups, []), blacklist_groups: jparse(p.blacklist_groups, []), updated_at: p.updated_at || 0, updated_by: p.updated_by || '', note: p.note || '' };
  }));
});
adminRouter.put('/policies/:key', (req, res) => {
  const key = req.params.key, d = DEF[key];
  if (!d) return res.status(400).json({ code: 400, msg: '未知权限 key' });
  const b = req.body || {}, cur = policyOf(key) || { enabled: 1, default_allow: d.defAllow, risk_level: d.risk };
  const nextEnabled = b.enabled !== undefined ? !!b.enabled : !!cur.enabled;
  const highChange = HIGH_RISK.includes(key) && (nextEnabled !== !!cur.enabled || (b.default_allow !== undefined && !!b.default_allow !== !!cur.default_allow));
  if (highChange && req.permRole !== 'super_admin') return res.status(403).json({ code: 403, msg: '高危权限的总开关仅超级管理员（站长）可修改' });
  if (highChange || nextEnabled !== !!cur.enabled) { const n = needNote(req, res); if (n === null) return; b._note = n; }
  const note = String(b.note || '').slice(0, 200);
  db.prepare(`UPDATE perm_policies SET enabled=?, default_allow=?, risk_level=?, collect_policy=?, whitelist_groups=?, blacklist_groups=?, updated_at=?, updated_by=?, note=? WHERE perm_key=?`)
    .run(nextEnabled ? 1 : 0,
      b.default_allow !== undefined ? (b.default_allow ? 1 : 0) : (cur.default_allow ? 1 : 0),
      ['low', 'medium', 'high'].includes(b.risk_level) ? b.risk_level : (cur.risk_level || d.risk),
      JSON.stringify(b.collect_policy && typeof b.collect_policy === 'object' ? b.collect_policy : jparse(cur.collect_policy, {})),
      JSON.stringify(Array.isArray(b.whitelist_groups) ? b.whitelist_groups.filter(g => GROUP_NAME[g]) : jparse(cur.whitelist_groups, [])),
      JSON.stringify(Array.isArray(b.blacklist_groups) ? b.blacklist_groups.filter(g => GROUP_NAME[g]) : jparse(cur.blacklist_groups, [])),
      Date.now(), actorOf(req), note, key);
  audit({ perm_key: key, action: 'policy_change', detail: `enabled=${nextEnabled ? 1 : 0} note=${note}`, actor: actorOf(req), ip: req.ip });
  if (HIGH_RISK.includes(key) && nextEnabled) alert('sensitive_enabled', key, `高危权限「${d.name}」全局开关被开启（操作者 ${actorOf(req)}）`);
  ok(res, { saved: true });
});

adminRouter.get('/groups', (req, res) => {
  const out = GROUPS.map(g => {
    const row = db.prepare('SELECT * FROM perm_groups WHERE group_key=?').get(g.key) || {};
    const pols = db.prepare('SELECT * FROM perm_group_policies WHERE group_key=?').all(g.key);
    const policyMap = {}; pols.forEach(p => { policyMap[p.perm_key] = p.mode; });
    let members = null;
    if (g.key === 'normal') members = cnt("SELECT COUNT(*) c FROM users WHERE role='member' AND (vip_level IS NULL OR vip_level=0)");
    if (g.key === 'vip') members = cnt('SELECT COUNT(*) c FROM users WHERE vip_level=1');
    if (g.key === 'svip') members = cnt('SELECT COUNT(*) c FROM users WHERE vip_level>=2');
    if (g.key === 'admin') members = cnt("SELECT COUNT(*) c FROM users WHERE role IN ('owner','admin')");
    if (g.key === 'beta') members = jparse(row.beta_ids, []).length;
    if (g.key === 'risk') members = cnt('SELECT COUNT(*) c FROM users WHERE risk_score>=?', riskCfg().risk_restrict_score || 60);
    return { key: g.key, name: g.name, members, beta_ids: jparse(row.beta_ids, []), policies: policyMap };
  });
  ok(res, out);
});
adminRouter.put('/groups/:gk/policies/:key', (req, res) => {
  const { gk, key } = req.params;
  if (!GROUP_NAME[gk] || !DEF[key]) return res.status(400).json({ code: 400, msg: '参数错误' });
  const mode = ['default', 'allow', 'deny'].includes((req.body || {}).mode) ? req.body.mode : null;
  if (!mode) return res.status(400).json({ code: 400, msg: 'mode 必须是 default/allow/deny' });
  const note = String((req.body || {}).note || '').slice(0, 200);
  db.prepare(`INSERT INTO perm_group_policies (group_key, perm_key, mode, updated_at, updated_by, note) VALUES (?,?,?,?,?,?)
    ON CONFLICT (group_key, perm_key) DO UPDATE SET mode=excluded.mode, updated_at=excluded.updated_at, updated_by=excluded.updated_by, note=excluded.note`)
    .run(gk, key, mode, Date.now(), actorOf(req), note);
  audit({ perm_key: key, action: 'group_change', detail: `group=${gk} mode=${mode} note=${note}`, actor: actorOf(req), ip: req.ip });
  ok(res, { saved: true });
});
adminRouter.put('/groups/beta', (req, res) => {
  const ids = Array.isArray((req.body || {}).beta_ids) ? req.body.beta_ids.map(Number).filter(x => x > 0).slice(0, 500) : null;
  if (!ids) return res.status(400).json({ code: 400, msg: 'beta_ids 必须是用户 ID 数组' });
  db.prepare("UPDATE perm_groups SET beta_ids=?, updated_at=?, updated_by=? WHERE group_key='beta'").run(JSON.stringify(ids), Date.now(), actorOf(req));
  audit({ action: 'group_change', detail: `beta_ids=${ids.join(',')}`, actor: actorOf(req), ip: req.ip });
  ok(res, { saved: true, count: ids.length });
});

adminRouter.get('/overrides', (req, res) => {
  const uid = Number(req.query.user_id) || 0;
  const rows = uid
    ? db.prepare('SELECT o.*, u.username FROM perm_user_overrides o LEFT JOIN users u ON u.id=o.user_id WHERE o.user_id=? ORDER BY o.created_at DESC').all(uid)
    : db.prepare('SELECT o.*, u.username FROM perm_user_overrides o LEFT JOIN users u ON u.id=o.user_id ORDER BY o.created_at DESC LIMIT 200').all();
  ok(res, rows);
});
adminRouter.post('/overrides', (req, res) => {
  const b = req.body || {};
  const uid = Number(b.user_id), key = b.key;
  if (!uid || !DEF[key]) return res.status(400).json({ code: 400, msg: 'user_id 与 key 必填且合法' });
  const note = needNote(req, res); if (note === null) return;
  const target = db.prepare('SELECT id, username FROM users WHERE id=?').get(uid);
  if (!target) return res.status(404).json({ code: 404, msg: '用户不存在' });
  db.prepare(`INSERT INTO perm_user_overrides (user_id, perm_key, allow, note, created_by, created_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT (user_id, perm_key) DO UPDATE SET allow=excluded.allow, note=excluded.note, created_by=excluded.created_by, created_at=excluded.created_at`)
    .run(uid, key, b.allow ? 1 : 0, note, actorOf(req), Date.now());
  audit({ user_id: uid, perm_key: key, action: 'override_set', detail: `allow=${b.allow ? 1 : 0} note=${note}`, actor: actorOf(req), ip: req.ip });
  ok(res, { saved: true });
});
adminRouter.delete('/overrides/:id', (req, res) => {
  const note = needNote(req, res); if (note === null) return;
  const row = db.prepare('SELECT * FROM perm_user_overrides WHERE id=?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ code: 404, msg: '覆写不存在' });
  db.prepare('DELETE FROM perm_user_overrides WHERE id=?').run(row.id);
  audit({ user_id: row.user_id, perm_key: row.perm_key, action: 'override_del', detail: `note=${note}`, actor: actorOf(req), ip: req.ip });
  ok(res, { deleted: true });
});

adminRouter.get('/copy', (req, res) => ok(res, PERM_DEFS.map(d => ({ key: d.key, name: d.name, ...(copyOf(d.key)) }))));
adminRouter.put('/copy/:key', (req, res) => {
  const key = req.params.key; if (!DEF[key]) return res.status(400).json({ code: 400, msg: '未知权限 key' });
  const b = req.body || {}, cur = copyOf(key);
  const f = (v, old) => (typeof v === 'string' ? v.slice(0, 500) : (old || ''));
  db.prepare('UPDATE perm_copy SET title=?, purpose=?, apply_title=?, apply_desc=?, deny_guide=?, disabled_tip=?, dark_purpose=?, updated_at=?, updated_by=? WHERE perm_key=?')
    .run(f(b.title, cur.title), f(b.purpose, cur.purpose), f(b.apply_title, cur.apply_title), f(b.apply_desc, cur.apply_desc), f(b.deny_guide, cur.deny_guide), f(b.disabled_tip, cur.disabled_tip), f(b.dark_purpose, cur.dark_purpose), Date.now(), actorOf(req), key);
  audit({ perm_key: key, action: 'copy_change', detail: `note=${String(b.note || '').slice(0, 120)}`, actor: actorOf(req), ip: req.ip });
  ok(res, { saved: true });
});

adminRouter.get('/risk', (req, res) => { const rc = riskCfg(); ok(res, { role: req.permRole, master_kill: !!rc.master_kill, required_keys: cleanRequiredKeys(jparse(rc.required_keys, null), REQUIRED_DEFAULT), admin_required_keys: cleanRequiredKeys(jparse(rc.admin_required_keys, null), ADMIN_REQUIRED_DEFAULT), deny_alert_threshold: rc.deny_alert_threshold, risk_restrict_score: rc.risk_restrict_score, updated_at: rc.updated_at, updated_by: rc.updated_by, config_version: rc.updated_at || 0, perms: PERM_DEFS.map(d => ({ key: d.key, name: d.name, risk_level: d.risk })) }); });
adminRouter.put('/risk', (req, res) => {
  const b = req.body || {}, cur = riskCfg();
  const killChange = b.master_kill !== undefined && !!b.master_kill !== !!cur.master_kill;
  if (killChange) {
    if (req.permRole !== 'super_admin') return res.status(403).json({ code: 403, msg: '紧急总闸仅超级管理员（站长）可操作' });
    const n = needNote(req, res); if (n === null) return; b._note = n;
  }
  const rk = cleanRequiredKeys(b.required_keys, null), ark = cleanRequiredKeys(b.admin_required_keys, null);
  /* config_version 单调递增：同毫秒连存两次版本号也必须变化，客户端缓存才失效 */
  const nextVersion = Math.max(Date.now(), (cur.updated_at || 0) + 1);
  db.prepare('UPDATE perm_risk_config SET master_kill=?, required_keys=?, admin_required_keys=?, deny_alert_threshold=?, risk_restrict_score=?, updated_at=?, updated_by=? WHERE id=1')
    .run(b.master_kill !== undefined ? (b.master_kill ? 1 : 0) : cur.master_kill,
      rk ? JSON.stringify(rk) : JSON.stringify(cleanRequiredKeys(jparse(cur.required_keys, null), REQUIRED_DEFAULT)),
      ark ? JSON.stringify(ark) : JSON.stringify(cleanRequiredKeys(jparse(cur.admin_required_keys, null), ADMIN_REQUIRED_DEFAULT)),
      Number.isFinite(+b.deny_alert_threshold) && b.deny_alert_threshold !== undefined ? Math.max(1, +b.deny_alert_threshold) : cur.deny_alert_threshold,
      Number.isFinite(+b.risk_restrict_score) && b.risk_restrict_score !== undefined ? Math.min(100, Math.max(0, +b.risk_restrict_score)) : cur.risk_restrict_score,
      nextVersion, actorOf(req));
  audit({ action: killChange ? 'master_kill' : 'risk_change', detail: `master_kill=${b.master_kill !== undefined ? (b.master_kill ? 1 : 0) : cur.master_kill} note=${String(b.note || '').slice(0, 120)}`, actor: actorOf(req), ip: req.ip });
  if (killChange && b.master_kill) alert('master_kill_on', '', `紧急总闸已被开启（操作者 ${actorOf(req)}），全部高危权限即时禁用`);
  const savedCfg = riskCfg();
  ok(res, { saved: true, config_version: savedCfg.updated_at || nextVersion,
    required_keys: cleanRequiredKeys(jparse(savedCfg.required_keys, null), REQUIRED_DEFAULT),
    admin_required_keys: cleanRequiredKeys(jparse(savedCfg.admin_required_keys, null), ADMIN_REQUIRED_DEFAULT) });
});

adminRouter.get('/audit', (req, res) => {
  const q = req.query || {};
  const where = [], args = [];
  if (q.key && DEF[q.key]) { where.push('perm_key=?'); args.push(q.key); }
  if (q.action) { where.push('action=?'); args.push(String(q.action).slice(0, 30)); }
  if (q.user_id) { where.push('user_id=?'); args.push(Number(q.user_id)); }
  if (q.from) { where.push('created_at>=?'); args.push(Number(q.from)); }
  if (q.to) { where.push('created_at<=?'); args.push(Number(q.to)); }
  const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = cnt('SELECT COUNT(*) c FROM perm_audit_logs' + w, ...args);
  const page = Math.max(1, Number(q.page) || 1), size = Math.min(100, Math.max(10, Number(q.size) || 30));
  const rows = db.prepare('SELECT * FROM perm_audit_logs' + w + ' ORDER BY id DESC LIMIT ? OFFSET ?').all(...args, size, (page - 1) * size);
  ok(res, { total, page, size, rows });
});
adminRouter.get('/audit/export.csv', (req, res) => {
  if (req.permRole === 'readonly') return res.status(403).json({ code: 403, msg: '只读角色不能导出权限审计' }); // (v1.15.2)
  const rows = db.prepare('SELECT * FROM perm_audit_logs ORDER BY id DESC LIMIT 5000').all();
  const escCsv = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = ['id,time,user_id,perm_key,action,feature,actor,detail,ip'];
  for (const r of rows) lines.push([r.id, new Date(r.created_at).toISOString(), r.user_id || '', r.perm_key, r.action, escCsv(r.feature), escCsv(r.actor), escCsv(r.detail), r.ip || ''].join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="perm-audit.csv"');
  res.send('﻿' + lines.join('\n'));
});

adminRouter.get('/alerts', (req, res) => ok(res, db.prepare('SELECT * FROM perm_alerts ORDER BY handled ASC, id DESC LIMIT 100').all()));
adminRouter.post('/alerts/:id/handle', (req, res) => {
  db.prepare('UPDATE perm_alerts SET handled=1, handled_at=? WHERE id=?').run(Date.now(), Number(req.params.id));
  ok(res, { handled: true });
});

module.exports = { router, adminRouter, PERM_DEFS, PERM_KEYS, HIGH_RISK, effectiveFor, groupOfUser, REQUIRED_DEFAULT, ADMIN_REQUIRED_DEFAULT, cleanRequiredKeys };
