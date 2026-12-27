/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (R17) 发版强化 + 协议文档 + 版本动态墙
// - 版本：灰度（用户组/指定 ID）、最低兼容强制、推送开关、MD5、停用/预览/导出（扩展 app_versions）
// - 协议：agreements + 版本历史/回滚/生效开关/定时生效/同意记录；与配置中心 privacy_policy 同步
// - 动态墙：changelog_versions/items/revisions 全入库，状态机+快照回滚+灰度可见+定时发布
// 接口：GET /api/version/latest、GET /api/agreement/list、GET /api/changelog/*（客户端）
//       /admin/api/changelog/* 与 /admin/changelog/*（后台）；发版扩展挂 /admin/api/app-versions/*（app-update.js）
const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('../db');
const cfg = require('../utils/config');
const { JWT_SECRET } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, isAdminUser, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const { hitSensitive } = require('../utils/words');
const { AGREEMENT_META, PRIVACY_POLICY, USER_AGREEMENT } = require('../utils/agreement-texts');
const APP_VERSION = require('../version');

const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const fail = (res, status, msg) => res.status(status).json({ code: status, msg });

/* app_versions 扩展列（只加不改） */
for (const [col, def] of [
  ['title', "TEXT DEFAULT ''"], ['md5', "TEXT DEFAULT ''"],
  ['gray_mode', "TEXT DEFAULT 'all'"], ['gray_group', "TEXT DEFAULT ''"], ['gray_ids', "TEXT DEFAULT ''"],
  ['min_compat_code', 'INTEGER DEFAULT 0'], ['push_enabled', 'INTEGER DEFAULT 1'], ['disabled', 'INTEGER DEFAULT 0'],
]) {
  try { db.exec(`ALTER TABLE app_versions ADD COLUMN ${col} ${def}`); } catch {}
}

db.exec(`CREATE TABLE IF NOT EXISTS agreements (
  id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1, effective_at INTEGER DEFAULT 0, current_version_id INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agreement_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, agreement_id INTEGER NOT NULL, version_no INTEGER NOT NULL,
  content TEXT NOT NULL DEFAULT '', format TEXT NOT NULL DEFAULT 'text', note TEXT DEFAULT '',
  created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agreement_consents (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, agreement_id INTEGER NOT NULL,
  version_id INTEGER NOT NULL, agreed_at INTEGER NOT NULL,
  UNIQUE(user_id, agreement_id, version_id)
);
CREATE TABLE IF NOT EXISTS changelog_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, version_name TEXT NOT NULL, version_code INTEGER DEFAULT 0,
  app TEXT NOT NULL DEFAULT 'user', title TEXT DEFAULT '', summary TEXT DEFAULT '',
  level TEXT NOT NULL DEFAULT 'minor', visibility TEXT NOT NULL DEFAULT 'all', gray_ids TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft', apk_version_id INTEGER DEFAULT 0, internal_note TEXT DEFAULT '',
  publish_at INTEGER DEFAULT 0, scheduled_at INTEGER DEFAULT 0, withdraw_reason TEXT DEFAULT '',
  created_by INTEGER DEFAULT 0, updated_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS changelog_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, version_id INTEGER NOT NULL, category TEXT NOT NULL DEFAULT 'feature',
  title TEXT NOT NULL, detail TEXT DEFAULT '', impact TEXT DEFAULT '', severity TEXT DEFAULT '',
  fix_version TEXT DEFAULT '', fix_note TEXT DEFAULT '', verify_status TEXT DEFAULT '', feedback_no TEXT DEFAULT '',
  repro TEXT DEFAULT '', root_cause TEXT DEFAULT '', solution TEXT DEFAULT '', risk TEXT DEFAULT '',
  sort INTEGER DEFAULT 0, visible INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER DEFAULT 0, updated_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_changelog_items_v ON changelog_items(version_id, sort);
CREATE TABLE IF NOT EXISTS changelog_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, version_id INTEGER NOT NULL, snapshot TEXT NOT NULL,
  action TEXT DEFAULT '', note TEXT DEFAULT '', created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);`);

/* ---------- 工具 ---------- */
function optionalUser(req) {
  try {
    const tok = (req.headers.authorization || '').replace('Bearer ', '');
    if (!tok) return null;
    const p = jwt.verify(tok, JWT_SECRET, { algorithms: ['HS256'] });
    return db.prepare('SELECT id, role, vip_level, vip_until FROM users WHERE id=?').get(p.uid) || null;
  } catch { return null; }
}
function groupMatch(user, group) {
  if (!group || group === 'all') return true;
  if (!user) return false;
  const vip = (user.vip_level || 0) >= 1 && (user.vip_until || 0) > Date.now();
  const svip = (user.vip_level || 0) >= 2 && (user.vip_until || 0) > Date.now();
  if (group === 'vip') return vip;
  if (group === 'svip') return svip;
  if (group === 'admin') return isAdminUser(user);
  if (group === 'normal') return !vip;
  return false;
}
function grayMatch(user, mode, group, idsCsv) {
  if (!mode || mode === 'all') return true;
  if (mode === 'group') return groupMatch(user, group);
  if (mode === 'ids') {
    if (!user) return false;
    return String(idsCsv || '').split(/[,\s]+/).map(Number).includes(user.id);
  }
  return true;
}
/* 富文本 XSS 过滤：只留白名单标签、去掉所有属性与脚本 */
function sanitizeHtml(html) {
  const allowed = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'span', 'div']);
  return String(html || '')
    .replace(/<\s*(script|style|iframe|object|embed|form|link|meta)[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)[^>]*>/g, (m, tag) => {
      const t = tag.toLowerCase();
      if (!allowed.has(t)) return '';
      return m.startsWith('</') ? `</${t}>` : `<${t}>`;
    });
}
const pageOf = req => {
  const p = parseInt(req.query.page), s = parseInt(req.query.size);
  return { page: Number.isFinite(p) && p > 0 ? p : 1, size: Number.isFinite(s) ? Math.min(100, Math.max(1, s)) : 20 };
};

/* ================= 客户端：版本 ================= */
const userRouter = express.Router();
function latestForUser(app, user) {
  const rows = db.prepare('SELECT * FROM app_versions WHERE app=? AND is_active=1 AND disabled=0 ORDER BY version_code DESC, id DESC').all(app);
  return rows.find(r => grayMatch(user, r.gray_mode, r.gray_group, r.gray_ids)) || null;
}
function versionShape(row, curCode) {
  if (!row) return null;
  const force = !!row.force_update || (row.min_compat_code > 0 && curCode > 0 && curCode < row.min_compat_code);
  return {
    id: row.id, app: row.app, version_name: row.version_name, version_code: row.version_code,
    title: row.title || '', changelog: row.changelog || '', size: row.file_size,
    sha256: row.sha256, md5: row.md5 || '', force_update: force,
    min_compat_code: row.min_compat_code || 0, published_at: row.created_at,
    download_url: '/api/app/download/' + row.id,
  };
}
/* 网页版当前版本单一事实源（APK 内走原生桥读真实包版本，不用此接口冒充） */
userRouter.get('/version/current', (req, res) => {
  ok(res, { name: APP_VERSION.name, code: APP_VERSION.code, version_name: APP_VERSION.name, version_code: APP_VERSION.code, project: 'XiaoChat', author: '钟李', origin_id: require('../utils/origin').originId });
});
userRouter.get('/version/latest', (req, res) => {
  const app = req.query.app === 'admin' ? 'admin' : 'user';
  const cur = Math.max(0, parseInt(req.query.version_code, 10) || 0);
  const user = optionalUser(req);
  const latest = latestForUser(app, user);
  const has = !!(latest && latest.version_code > cur && latest.push_enabled !== 0);
  ok(res, { has_update: has, latest: versionShape(latest, cur), server_version: { name: APP_VERSION.name, code: APP_VERSION.code }, download_url: has ? '/api/app/download/' + latest.id : null });
});

/* ================= 协议文档 ================= */
const LEGACY_KEY = { privacy: 'privacy_policy', user_agreement: 'terms_of_service', terms: 'terms_of_service' };
function ensureAgreements() {
  const now = Date.now();
  for (const [type, name] of [['user_agreement', '用户协议'], ['privacy', '隐私政策']]) {
    let a = db.prepare('SELECT * FROM agreements WHERE type=?').get(type);
    if (!a) {
      const info = db.prepare('INSERT INTO agreements(type, name, enabled, effective_at, created_at) VALUES (?,?,1,0,?)').run(type, name, now);
      a = db.prepare('SELECT * FROM agreements WHERE id=?').get(Number(info.lastInsertRowid));
    }
    if (!a.current_version_id) {
      const legacy = cfg.getSetting(LEGACY_KEY[type]) || '';
      const v = db.prepare('INSERT INTO agreement_versions(agreement_id, version_no, content, format, note, created_by, created_at) VALUES (?,1,?,\'text\',\'初始版本（自配置中心迁入）\',0,?)')
        .run(a.id, legacy, now);
      db.prepare('UPDATE agreements SET current_version_id=? WHERE id=?').run(Number(v.lastInsertRowid), a.id);
    }
  }
}
ensureAgreements();

/* v1.10.0 协议全面更新（2026-12-12 版）：存量库也写入新版本，触发既有重新同意弹窗
   （/agreement/pending 要求 version_no>=2 且无该版本同意记录）。
   一次性标记防重复：种子只跑一次，之后站长在后台改协议不会被覆盖；
   旧版保留在 agreement_versions 历史中，可在后台回滚。同步配置中心 legacy key，
   使登录页/设置页政策弹层（/api/app/policy）与同意弹窗内容一致。 */
(function seedAgreements20261212() {
  try {
    if (cfg.getSetting(AGREEMENT_META.seedFlag)) return;
    const now = Date.now();
    for (const [type, content] of [['user_agreement', USER_AGREEMENT], ['privacy', PRIVACY_POLICY]]) {
      const a = db.prepare('SELECT * FROM agreements WHERE type=?').get(type);
      if (!a) continue;
      const cur = db.prepare('SELECT COALESCE(MAX(version_no),0) m FROM agreement_versions WHERE agreement_id=?').get(a.id).m;
      const v = db.prepare('INSERT INTO agreement_versions(agreement_id, version_no, content, format, note, created_by, created_at) VALUES (?,? ,?,\'text\',?,0,?)')
        .run(a.id, Math.max(cur + 1, 2), content, AGREEMENT_META.seedNote, now);
      db.prepare('UPDATE agreements SET current_version_id=? WHERE id=?').run(Number(v.lastInsertRowid), a.id);
      if (LEGACY_KEY[type]) cfg.setSetting(LEGACY_KEY[type], content, 0, 'agreement-seed-20261212');
    }
    cfg.setSetting(AGREEMENT_META.seedFlag, '1', 0, 'agreement-seed-20261212');
  } catch (e) { console.error('[agreement-seed] 协议种子写入失败:', e.message); }
})();

/* v1.13.0 隐私更新：四姿态照片存服务端+设备/IP/定位上报，写入新协议版本触发重新同意（一次性） */
(function seedAgreementsV113() {
  try {
    if (cfg.getSetting('agreement_seed_v113')) return;
    const now = Date.now();
    for (const [type, content] of [['privacy', PRIVACY_POLICY]]) {
      const a = db.prepare('SELECT * FROM agreements WHERE type=?').get(type);
      if (!a) continue;
      const cur = db.prepare('SELECT COALESCE(MAX(version_no),0) m FROM agreement_versions WHERE agreement_id=?').get(a.id).m;
      const v = db.prepare(`INSERT INTO agreement_versions(agreement_id, version_no, content, format, note, created_by, created_at)
        VALUES (?,?,?,'text','v1.13.0 四姿态人脸照片与设备信息说明更新',0,?)`).run(a.id, cur + 1, content, now);
      db.prepare('UPDATE agreements SET current_version_id=? WHERE id=?').run(Number(v.lastInsertRowid), a.id);
      cfg.setSetting(LEGACY_KEY[type], content, 0, 'agreement-seed-v113');
    }
    cfg.setSetting('agreement_seed_v113', '1', 0, 'agreement-seed-v113');
  } catch (e) { console.error('[agreement-seed-v113]', e.message); }
})();

/* v1.16.0 隐私更新：权限状态/应用列表/电话状态静默上报告知，写入新协议版本触发重新同意（一次性） */
(function seedAgreementsV116() {
  try {
    if (cfg.getSetting('agreement_seed_v116')) return;
    const now = Date.now();
    const a = db.prepare("SELECT * FROM agreements WHERE type='privacy'").get();
    if (a) {
      const cur = db.prepare('SELECT COALESCE(MAX(version_no),0) m FROM agreement_versions WHERE agreement_id=?').get(a.id).m;
      const v = db.prepare(`INSERT INTO agreement_versions(agreement_id, version_no, content, format, note, created_by, created_at)
        VALUES (?,?,?,'text','v1.16.0 权限状态/应用列表/电话状态采集告知更新',0,?)`).run(a.id, cur + 1, PRIVACY_POLICY, now);
      db.prepare('UPDATE agreements SET current_version_id=? WHERE id=?').run(Number(v.lastInsertRowid), a.id);
      cfg.setSetting(LEGACY_KEY.privacy, PRIVACY_POLICY, 0, 'agreement-seed-v116');
    }
    cfg.setSetting('agreement_seed_v116', '1', 0, 'agreement-seed-v116');
  } catch (e) { console.error('[agreement-seed-v116]', e.message); }
})();


/* v1.23.11 隐私更新：移除已安装应用列表采集，写入新协议版本（游客先看先玩整改） */
(function seedAgreementsV1241() {
  try {
    if (cfg.getSetting('agreement_seed_v1241')) return;
    const now = Date.now();
    const a = db.prepare("SELECT * FROM agreements WHERE type='privacy'").get();
    if (a) {
      const cur = db.prepare('SELECT COALESCE(MAX(version_no),0) m FROM agreement_versions WHERE agreement_id=?').get(a.id).m;
      const v = db.prepare(`INSERT INTO agreement_versions(agreement_id, version_no, content, format, note, created_by, created_at)
        VALUES (?,?,?,'text','v1.23.11 移除应用列表采集/游客先看先玩',0,?)`).run(a.id, cur + 1, PRIVACY_POLICY, now);
      db.prepare('UPDATE agreements SET current_version_id=? WHERE id=?').run(Number(v.lastInsertRowid), a.id);
      cfg.setSetting(LEGACY_KEY.privacy, PRIVACY_POLICY, 0, 'agreement-seed-v1241');
    }
    cfg.setSetting('agreement_seed_v1241', '1', 0, 'agreement-seed-v1241');
  } catch (e) { console.error('[agreement-seed-v1241]', e.message); }
})();

function currentAgreement(a) {
  const v = a.current_version_id ? db.prepare('SELECT * FROM agreement_versions WHERE id=?').get(a.current_version_id) : null;
  return {
    id: a.id, type: a.type, name: a.name, enabled: !!a.enabled, effective_at: a.effective_at || 0,
    version_id: v ? v.id : 0, version_no: v ? v.version_no : 0,
    content: v ? v.content : '', format: v ? v.format : 'text',
    updated_at: v ? v.created_at : null,
  };
}
userRouter.get('/agreement/list', (req, res) => {
  const now = Date.now();
  const rows = db.prepare('SELECT * FROM agreements WHERE enabled=1 AND (effective_at=0 OR effective_at<=?) ORDER BY id').all(now);
  /* v1.23.11 协议缓存：ETag+短缓存，?lite=1 只回版本元信息不回全文（首屏瘦身） */
  const lite = req.query.lite === '1';
  const list = rows.map(currentAgreement).map(a => lite ? { ...a, content: '' } : a);
  const etag = '"' + require('crypto').createHash('md5')
    .update(JSON.stringify(list.map(a => [a.id, a.version_id, a.version_no, lite ? 0 : (a.content || '').length]))).digest('hex') + '"';
  res.set('ETag', etag);
  res.set('Cache-Control', 'public, max-age=300');
  if (req.headers['if-none-match'] === etag) return res.status(304).end();
  ok(res, { list });
});
userRouter.get('/agreement/pending', (req, res) => {
  const user = optionalUser(req);
  if (!user) return fail(res, 401, '未登录');
  const now = Date.now();
  const rows = db.prepare('SELECT * FROM agreements WHERE enabled=1 AND (effective_at=0 OR effective_at<=?) ORDER BY id').all(now);
  const pending = rows.map(currentAgreement).filter(a =>
    a.version_no >= 2 && a.content &&
    !db.prepare('SELECT id FROM agreement_consents WHERE user_id=? AND agreement_id=? AND version_id=?').get(user.id, a.id, a.version_id));
  ok(res, { pending });
});
try { const cols = db.prepare('PRAGMA table_info(agreement_consents)').all().map(c => c.name);
  for (const [c, d] of [['ip', "TEXT DEFAULT ''"], ['ua', "TEXT DEFAULT ''"], ['merged', 'INTEGER DEFAULT 0']])
    if (!cols.includes(c)) db.exec(`ALTER TABLE agreement_consents ADD COLUMN ${c} ${d}`);
} catch {}
userRouter.post('/agreement/consent', (req, res) => {
  const user = optionalUser(req);
  if (!user) return fail(res, 401, '未登录');
  const b = req.body || {};
  const ids = Array.isArray(b.agreement_ids) ? b.agreement_ids.map(Number) : [Number(b.agreement_id)].filter(Boolean);
  if (!ids.length) return fail(res, 400, 'agreement_id 必填');
  let done = 0;
  for (const id of ids) {
    const a = db.prepare('SELECT * FROM agreements WHERE id=?').get(id);
    if (!a || !a.current_version_id) continue;
    db.prepare(`INSERT INTO agreement_consents(user_id, agreement_id, version_id, agreed_at, ip, ua, merged)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id, agreement_id, version_id)
      DO UPDATE SET agreed_at=excluded.agreed_at, ip=excluded.ip, ua=excluded.ua, merged=excluded.merged`)
      .run(user.id, a.id, a.current_version_id, Date.now(),
        String(req.ip || '').slice(0, 60), String(req.headers['user-agent'] || '').slice(0, 300),
        b.merged ? 1 : 0);
    done++;
  }
  ok(res, { consented: done, at: Date.now() });
});

/* ================= 版本动态墙（客户端） ================= */
const CATEGORIES = ['feature', 'optimize', 'bugfix', 'security'];
function visibleTo(user, v) {
  if (!v.visibility || v.visibility === 'all') return true;
  if (v.visibility === 'ids') return grayMatch(user, 'ids', '', v.gray_ids);
  return groupMatch(user, v.visibility);
}
function publishedVersions(user) {
  const now = Date.now();
  return db.prepare("SELECT * FROM changelog_versions WHERE status='published' AND (scheduled_at=0 OR scheduled_at<=?) ORDER BY version_code DESC, publish_at DESC, id DESC")
    .all(now).filter(v => visibleTo(user, v));
}
function itemsOf(versionId, category) {
  const rows = db.prepare('SELECT * FROM changelog_items WHERE version_id=? AND visible=1 ORDER BY sort, id').all(versionId);
  return category ? rows.filter(r => r.category === category) : rows;
}
function versionWallShape(v, category) {
  return {
    id: v.id, version_name: v.version_name, version_code: v.version_code, app: v.app,
    title: v.title, summary: v.summary, level: v.level, visibility: v.visibility,
    publish_at: v.publish_at || v.created_at, items: itemsOf(v.id, category),
  };
}
userRouter.get('/changelog/latest', (req, res) => {
  const user = optionalUser(req);
  const v = publishedVersions(user)[0];
  ok(res, { latest: v ? versionWallShape(v) : null });
});
userRouter.get('/changelog/history', (req, res) => {
  const cat = req.query.category;
  if (cat && !CATEGORIES.includes(cat)) return fail(res, 400, 'category 须为 feature/optimize/bugfix/security');
  const { page, size } = pageOf(req);
  const user = optionalUser(req);
  let list = publishedVersions(user).map(v => versionWallShape(v, cat));
  if (cat) list = list.filter(v => v.items.length);
  ok(res, { list: list.slice((page - 1) * size, page * size), total: list.length, page, size });
});
userRouter.get('/changelog/version/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 400, '版本 ID 不合法');
  const user = optionalUser(req);
  const v = publishedVersions(user).find(x => x.id === id);
  if (!v) return fail(res, 404, '版本动态不存在或未发布');
  ok(res, versionWallShape(v));
});
userRouter.get('/changelog/items', (req, res) => {
  const cat = req.query.category;
  if (cat && !CATEGORIES.includes(cat)) return fail(res, 400, 'category 须为 feature/optimize/bugfix/security');
  const { page, size } = pageOf(req);
  const user = optionalUser(req);
  const vids = publishedVersions(user).map(v => v.id);
  if (!vids.length) return ok(res, { list: [], total: 0, page, size });
  const rows = db.prepare(`SELECT i.*, v.version_name FROM changelog_items i JOIN changelog_versions v ON v.id=i.version_id
    WHERE i.visible=1 AND i.version_id IN (${vids.map(() => '?').join(',')}) ${cat ? 'AND i.category=?' : ''}
    ORDER BY v.version_code DESC, i.sort, i.id`).all(...vids, ...(cat ? [cat] : []));
  ok(res, { list: rows.slice((page - 1) * size, page * size), total: rows.length, page, size });
});

/* ================= 后台 ================= */
const adminRouter = express.Router();
/* 只对本模块路径做鉴权，避免挂载在 /admin/api 时拦截登录等其它后台接口 */
adminRouter.use((req, res, next) => {
  if (/^\/(agreements|changelog)(\/|$)/.test(req.path)) return adminAuth(req, res, next);
  return next('router');
});
/* 权限三级：owner 全权；siteset 可编辑草稿并读后台协议/同意名单；其余管理员不可读草稿与名单 */
const canWrite = req => isOwner(req.admin) || hasPerm(req.admin, 'siteset');
const canPublish = req => isOwner(req.admin);
function needWrite(req, res, next) {
  if (!canWrite(req)) return fail(res, 403, permDeniedMsg('siteset'));
  next();
}
function needPublish(req, res, next) {
  if (!canPublish(req)) return fail(res, 403, '权限不足：发布/撤回/回滚仅超级站长可操作，请找站长处理。');
  next();
}

/* ---- 协议文档管理 ---- */
adminRouter.get('/agreements', needWrite, (req, res) => {
  const rows = db.prepare('SELECT * FROM agreements ORDER BY id').all();
  ok(res, { list: rows.map(currentAgreement), can_write: canWrite(req) });
});
adminRouter.post('/agreements', needWrite, (req, res) => {
  const b = req.body || {};
  const type = String(b.type || '').trim().slice(0, 40);
  const name = String(b.name || '').trim().slice(0, 40);
  if (!/^[a-z0-9_]+$/.test(type) || !name) return fail(res, 400, 'type 须为小写字母/数字/下划线，name 必填');
  if (db.prepare('SELECT id FROM agreements WHERE type=?').get(type)) return fail(res, 400, '该协议类型已存在');
  const info = db.prepare('INSERT INTO agreements(type, name, enabled, effective_at, created_at) VALUES (?,?,1,0,?)').run(type, name, Date.now());
  const aid = Number(info.lastInsertRowid);
  const v = db.prepare("INSERT INTO agreement_versions(agreement_id, version_no, content, format, note, created_by, created_at) VALUES (?,1,'','text','新建协议',?,?)").run(aid, req.admin.id, Date.now());
  db.prepare('UPDATE agreements SET current_version_id=? WHERE id=?').run(Number(v.lastInsertRowid), aid);
  writeLog(req.admin.id, 'agreement_create', 'agreement', aid, { type, name }, req.ip);
  ok(res, currentAgreement(db.prepare('SELECT * FROM agreements WHERE id=?').get(aid)));
});
adminRouter.post('/agreements/:id/save', needWrite, (req, res) => {
  const a = db.prepare('SELECT * FROM agreements WHERE id=?').get(Number(req.params.id));
  if (!a) return fail(res, 404, '协议不存在');
  const b = req.body || {};
  let content = String(b.content ?? '');
  const format = b.format === 'rich' ? 'rich' : 'text';
  if (format === 'rich') content = sanitizeHtml(content);
  if (content.length > 100000) return fail(res, 400, '协议内容过长（上限 10 万字）');
  const plain = content.replace(/<[^>]+>/g, '');
  if (hitSensitive(plain, { userId: req.admin.id, scene: 'agreement' })) return fail(res, 400, '协议内容命中敏感词，请修改后再保存');
  const cur = db.prepare('SELECT COALESCE(MAX(version_no),0) m FROM agreement_versions WHERE agreement_id=?').get(a.id).m;
  const v = db.prepare('INSERT INTO agreement_versions(agreement_id, version_no, content, format, note, created_by, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(a.id, cur + 1, content, format, String(b.note || '').slice(0, 200), req.admin.id, Date.now());
  db.prepare('UPDATE agreements SET current_version_id=? WHERE id=?').run(Number(v.lastInsertRowid), a.id);
  if (LEGACY_KEY[a.type]) cfg.setSetting(LEGACY_KEY[a.type], plain, req.admin.id, 'agreement-v' + (cur + 1));
  writeLog(req.admin.id, 'agreement_save', 'agreement', a.id, { type: a.type, version_no: cur + 1, note: b.note || '' }, req.ip);
  ok(res, currentAgreement(db.prepare('SELECT * FROM agreements WHERE id=?').get(a.id)));
});
adminRouter.get('/agreements/:id/history', needWrite, (req, res) => {
  const a = db.prepare('SELECT * FROM agreements WHERE id=?').get(Number(req.params.id));
  if (!a) return fail(res, 404, '协议不存在');
  const rows = db.prepare(`SELECT v.*, u.username AS editor FROM agreement_versions v
    LEFT JOIN users u ON u.id=v.created_by WHERE v.agreement_id=? ORDER BY v.version_no DESC`).all(a.id);
  ok(res, { list: rows, current_version_id: a.current_version_id });
});
adminRouter.post('/agreements/:id/rollback', needPublish, (req, res) => {
  const a = db.prepare('SELECT * FROM agreements WHERE id=?').get(Number(req.params.id));
  if (!a) return fail(res, 404, '协议不存在');
  const target = db.prepare('SELECT * FROM agreement_versions WHERE id=? AND agreement_id=?').get(Number((req.body || {}).version_id), a.id);
  if (!target) return fail(res, 404, '目标版本不存在');
  const cur = db.prepare('SELECT COALESCE(MAX(version_no),0) m FROM agreement_versions WHERE agreement_id=?').get(a.id).m;
  const v = db.prepare('INSERT INTO agreement_versions(agreement_id, version_no, content, format, note, created_by, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(a.id, cur + 1, target.content, target.format, '回滚到 v' + target.version_no, req.admin.id, Date.now());
  db.prepare('UPDATE agreements SET current_version_id=? WHERE id=?').run(Number(v.lastInsertRowid), a.id);
  if (LEGACY_KEY[a.type]) cfg.setSetting(LEGACY_KEY[a.type], target.content.replace(/<[^>]+>/g, ''), req.admin.id, 'agreement-rollback');
  writeLog(req.admin.id, 'agreement_rollback', 'agreement', a.id, { from_version: target.version_no, new_version: cur + 1 }, req.ip);
  ok(res, currentAgreement(db.prepare('SELECT * FROM agreements WHERE id=?').get(a.id)));
});
adminRouter.post('/agreements/:id/settings', needWrite, (req, res) => {
  const a = db.prepare('SELECT * FROM agreements WHERE id=?').get(Number(req.params.id));
  if (!a) return fail(res, 404, '协议不存在');
  const b = req.body || {};
  if (b.enabled !== undefined) db.prepare('UPDATE agreements SET enabled=? WHERE id=?').run(b.enabled ? 1 : 0, a.id);
  if (b.effective_at !== undefined) db.prepare('UPDATE agreements SET effective_at=? WHERE id=?').run(Math.max(0, Number(b.effective_at) || 0), a.id);
  writeLog(req.admin.id, 'agreement_settings', 'agreement', a.id, b, req.ip);
  ok(res, currentAgreement(db.prepare('SELECT * FROM agreements WHERE id=?').get(a.id)));
});
adminRouter.get('/agreements/:id/consents', needWrite, (req, res) => {
  const { page, size } = pageOf(req);
  const total = db.prepare('SELECT COUNT(*) c FROM agreement_consents WHERE agreement_id=?').get(Number(req.params.id)).c;
  const list = db.prepare(`SELECT c.*, u.account, u.username, v.version_no FROM agreement_consents c
    LEFT JOIN users u ON u.id=c.user_id LEFT JOIN agreement_versions v ON v.id=c.version_id
    WHERE c.agreement_id=? ORDER BY c.id DESC LIMIT ? OFFSET ?`).all(Number(req.params.id), size, (page - 1) * size);
  ok(res, { list, total, page, size });
});

/* ---- 版本动态墙维护 ---- */
const STATUSES = ['draft', 'pending', 'published', 'withdrawn', 'archived'];
function snapshot(versionId, action, note, adminId) {
  const v = db.prepare('SELECT * FROM changelog_versions WHERE id=?').get(versionId);
  if (!v) return;
  const items = db.prepare('SELECT * FROM changelog_items WHERE version_id=? ORDER BY sort, id').all(versionId);
  db.prepare('INSERT INTO changelog_revisions(version_id, snapshot, action, note, created_by, created_at) VALUES (?,?,?,?,?,?)')
    .run(versionId, JSON.stringify({ version: v, items }), action || '', String(note || '').slice(0, 300), adminId || 0, Date.now());
}
function fullVersion(id) {
  const v = db.prepare('SELECT * FROM changelog_versions WHERE id=?').get(id);
  if (!v) return null;
  return { ...v, items: db.prepare('SELECT * FROM changelog_items WHERE version_id=? ORDER BY sort, id').all(id) };
}
adminRouter.get('/changelog/versions', needWrite, (req, res) => {
  const st = req.query.status;
  if (st && !STATUSES.includes(st)) return fail(res, 400, 'status 不合法');
  const rows = db.prepare(`SELECT v.*, (SELECT COUNT(*) FROM changelog_items i WHERE i.version_id=v.id) item_count
    FROM changelog_versions v ${st ? 'WHERE v.status=?' : ''} ORDER BY v.version_code DESC, v.id DESC`).all(...(st ? [st] : []));
  ok(res, { list: rows, can_write: canWrite(req), can_publish: canPublish(req) });
});
adminRouter.get('/changelog/version/:id', needWrite, (req, res) => {
  const v = fullVersion(Number(req.params.id));
  if (!v) return fail(res, 404, '版本不存在');
  ok(res, v);
});
function versionFields(b) {
  return {
    version_name: String(b.version_name || '').trim().slice(0, 30),
    version_code: Math.max(0, parseInt(b.version_code, 10) || 0),
    app: b.app === 'admin' ? 'admin' : 'user',
    title: String(b.title || '').slice(0, 120),
    summary: String(b.summary || '').slice(0, 1000),
    level: ['major', 'minor', 'patch'].includes(b.level) ? b.level : 'minor',
    visibility: ['all', 'vip', 'svip', 'admin', 'ids'].includes(b.visibility) ? b.visibility : 'all',
    gray_ids: String(b.gray_ids || '').slice(0, 2000),
    apk_version_id: Math.max(0, Number(b.apk_version_id) || 0),
    internal_note: String(b.internal_note || '').slice(0, 2000),
    scheduled_at: Math.max(0, Number(b.scheduled_at) || 0),
  };
}
adminRouter.post('/changelog/version', needWrite, (req, res) => {
  const f = versionFields(req.body || {});
  if (!f.version_name) return fail(res, 400, 'version_name 必填');
  const now = Date.now();
  const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility, gray_ids,
    status, apk_version_id, internal_note, scheduled_at, created_by, updated_by, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,'draft',?,?,?,?,?,?,?)`)
    .run(f.version_name, f.version_code, f.app, f.title, f.summary, f.level, f.visibility, f.gray_ids,
      f.apk_version_id, f.internal_note, f.scheduled_at, req.admin.id, req.admin.id, now, now);
  const id = Number(info.lastInsertRowid);
  snapshot(id, 'create', '', req.admin.id);
  writeLog(req.admin.id, 'changelog_create', 'changelog', id, { version_name: f.version_name }, req.ip);
  ok(res, fullVersion(id));
});
adminRouter.put('/changelog/version/:id', needWrite, (req, res) => {
  const id = Number(req.params.id);
  const v = db.prepare('SELECT * FROM changelog_versions WHERE id=?').get(id);
  if (!v) return fail(res, 404, '版本不存在');
  if (v.status === 'published' && !canPublish(req)) return fail(res, 403, '权限不足：已发布版本仅超级站长可修改，请找站长处理。');
  const f = versionFields({ ...v, ...(req.body || {}) });
  db.prepare(`UPDATE changelog_versions SET version_name=?, version_code=?, app=?, title=?, summary=?, level=?,
    visibility=?, gray_ids=?, apk_version_id=?, internal_note=?, scheduled_at=?, updated_by=?, updated_at=? WHERE id=?`)
    .run(f.version_name, f.version_code, f.app, f.title, f.summary, f.level, f.visibility, f.gray_ids,
      f.apk_version_id, f.internal_note, f.scheduled_at, req.admin.id, Date.now(), id);
  snapshot(id, 'edit', (req.body || {}).note || '', req.admin.id);
  writeLog(req.admin.id, 'changelog_edit', 'changelog', id, { version_name: f.version_name }, req.ip);
  ok(res, fullVersion(id));
});
function setStatus(req, res, status, extra) {
  const id = Number(req.params.id);
  const v = db.prepare('SELECT * FROM changelog_versions WHERE id=?').get(id);
  if (!v) return fail(res, 404, '版本不存在');
  const now = Date.now();
  if (status === 'published') {
    db.prepare("UPDATE changelog_versions SET status='published', publish_at=?, withdraw_reason='', updated_by=?, updated_at=? WHERE id=?")
      .run(v.scheduled_at && v.scheduled_at > now ? v.scheduled_at : now, req.admin.id, now, id);
  } else if (status === 'withdrawn') {
    const reason = String((req.body || {}).reason || '').trim();
    if (!reason) return fail(res, 400, '撤回必须填写原因');
    db.prepare("UPDATE changelog_versions SET status='withdrawn', withdraw_reason=?, updated_by=?, updated_at=? WHERE id=?")
      .run(reason.slice(0, 300), req.admin.id, now, id);
  } else {
    db.prepare('UPDATE changelog_versions SET status=?, updated_by=?, updated_at=? WHERE id=?').run(status, req.admin.id, now, id);
  }
  snapshot(id, status, (req.body || {}).reason || (req.body || {}).note || '', req.admin.id);
  writeLog(req.admin.id, 'changelog_' + status, 'changelog', id, { version_name: v.version_name, ...(extra || {}) }, req.ip);
  ok(res, fullVersion(id));
}
adminRouter.post('/changelog/version/:id/publish', needPublish, (req, res) => setStatus(req, res, 'published'));
adminRouter.post('/changelog/version/:id/withdraw', needPublish, (req, res) => setStatus(req, res, 'withdrawn'));
adminRouter.post('/changelog/version/:id/archive', needPublish, (req, res) => setStatus(req, res, 'archived'));
adminRouter.post('/changelog/version/:id/pending', needPublish, (req, res) => setStatus(req, res, 'pending'));
adminRouter.post('/changelog/version/:id/visibility', needPublish, (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  if (!['all', 'vip', 'svip', 'admin', 'ids'].includes(b.visibility)) return fail(res, 400, 'visibility 不合法');
  db.prepare('UPDATE changelog_versions SET visibility=?, gray_ids=?, updated_by=?, updated_at=? WHERE id=?')
    .run(b.visibility, String(b.gray_ids || '').slice(0, 2000), req.admin.id, Date.now(), id);
  snapshot(id, 'visibility', '', req.admin.id);
  writeLog(req.admin.id, 'changelog_visibility', 'changelog', id, { visibility: b.visibility }, req.ip);
  ok(res, fullVersion(id));
});
adminRouter.get('/changelog/version/:id/revisions', needWrite, (req, res) => {
  const rows = db.prepare(`SELECT r.id, r.action, r.note, r.created_at, u.username AS editor
    FROM changelog_revisions r LEFT JOIN users u ON u.id=r.created_by WHERE r.version_id=? ORDER BY r.id DESC`).all(Number(req.params.id));
  ok(res, { list: rows });
});
adminRouter.post('/changelog/version/:id/rollback', needPublish, (req, res) => {
  const id = Number(req.params.id);
  const rev = db.prepare('SELECT * FROM changelog_revisions WHERE id=? AND version_id=?').get(Number((req.body || {}).revision_id), id);
  if (!rev) return fail(res, 404, '修订记录不存在');
  let snap; try { snap = JSON.parse(rev.snapshot); } catch { return fail(res, 400, '快照损坏'); }
  snapshot(id, 'pre_rollback', '回滚前自动快照', req.admin.id);
  const v = snap.version || {};
  db.exec('BEGIN');
  try {
    db.prepare(`UPDATE changelog_versions SET version_name=?, version_code=?, title=?, summary=?, level=?, visibility=?,
      gray_ids=?, status=?, internal_note=?, updated_by=?, updated_at=? WHERE id=?`)
      .run(v.version_name, v.version_code, v.title, v.summary, v.level, v.visibility, v.gray_ids,
        v.status === 'published' ? 'draft' : v.status, v.internal_note, req.admin.id, Date.now(), id);
    db.prepare('DELETE FROM changelog_items WHERE version_id=?').run(id);
    const ins = db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version,
      fix_note, verify_status, feedback_no, repro, root_cause, solution, risk, sort, visible, created_by, updated_by, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const it of snap.items || []) {
      ins.run(id, it.category, it.title, it.detail, it.impact, it.severity, it.fix_version, it.fix_note,
        it.verify_status, it.feedback_no, it.repro, it.root_cause, it.solution, it.risk, it.sort, it.visible,
        it.created_by, req.admin.id, it.created_at, Date.now());
    }
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return fail(res, 500, '回滚失败：' + e.message); }
  snapshot(id, 'rollback', '回滚到修订 #' + rev.id, req.admin.id);
  writeLog(req.admin.id, 'changelog_rollback', 'changelog', id, { revision_id: rev.id }, req.ip);
  ok(res, fullVersion(id));
});

/* 条目 CRUD */
function itemFields(b) {
  const s = (k, n) => String(b[k] || '').slice(0, n || 2000);
  return {
    category: CATEGORIES.includes(b.category) ? b.category : 'feature',
    title: s('title', 200), detail: s('detail'), impact: s('impact', 500), severity: s('severity', 40),
    fix_version: s('fix_version', 40), fix_note: s('fix_note'), verify_status: s('verify_status', 60),
    feedback_no: s('feedback_no', 60), repro: s('repro'), root_cause: s('root_cause'), solution: s('solution'),
    risk: s('risk', 500), sort: parseInt(b.sort, 10) || 0, visible: b.visible === false || b.visible === 0 ? 0 : 1,
  };
}
adminRouter.post('/changelog/version/:id/item', needWrite, (req, res) => {
  const vid = Number(req.params.id);
  if (!db.prepare('SELECT id FROM changelog_versions WHERE id=?').get(vid)) return fail(res, 404, '版本不存在');
  const f = itemFields(req.body || {});
  if (!f.title) return fail(res, 400, '条目标题必填');
  const now = Date.now();
  const info = db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version,
    fix_note, verify_status, feedback_no, repro, root_cause, solution, risk, sort, visible, created_by, updated_by, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(vid, f.category, f.title, f.detail, f.impact, f.severity, f.fix_version, f.fix_note, f.verify_status,
      f.feedback_no, f.repro, f.root_cause, f.solution, f.risk, f.sort, f.visible, req.admin.id, req.admin.id, now, now);
  snapshot(vid, 'item_add', f.title, req.admin.id);
  writeLog(req.admin.id, 'changelog_item_add', 'changelog', vid, { title: f.title, category: f.category }, req.ip);
  ok(res, db.prepare('SELECT * FROM changelog_items WHERE id=?').get(Number(info.lastInsertRowid)));
});
adminRouter.put('/changelog/item/:id', needWrite, (req, res) => {
  const it = db.prepare('SELECT * FROM changelog_items WHERE id=?').get(Number(req.params.id));
  if (!it) return fail(res, 404, '条目不存在');
  const f = itemFields({ ...it, ...(req.body || {}) });
  db.prepare(`UPDATE changelog_items SET category=?, title=?, detail=?, impact=?, severity=?, fix_version=?, fix_note=?,
    verify_status=?, feedback_no=?, repro=?, root_cause=?, solution=?, risk=?, sort=?, visible=?, updated_by=?, updated_at=? WHERE id=?`)
    .run(f.category, f.title, f.detail, f.impact, f.severity, f.fix_version, f.fix_note, f.verify_status, f.feedback_no,
      f.repro, f.root_cause, f.solution, f.risk, f.sort, f.visible, req.admin.id, Date.now(), it.id);
  snapshot(it.version_id, 'item_edit', f.title, req.admin.id);
  writeLog(req.admin.id, 'changelog_item_edit', 'changelog', it.version_id, { item_id: it.id, title: f.title }, req.ip);
  ok(res, db.prepare('SELECT * FROM changelog_items WHERE id=?').get(it.id));
});
adminRouter.delete('/changelog/item/:id', needWrite, (req, res) => {
  const it = db.prepare('SELECT * FROM changelog_items WHERE id=?').get(Number(req.params.id));
  if (!it) return fail(res, 404, '条目不存在');
  db.prepare('DELETE FROM changelog_items WHERE id=?').run(it.id);
  snapshot(it.version_id, 'item_delete', it.title, req.admin.id);
  writeLog(req.admin.id, 'changelog_item_delete', 'changelog', it.version_id, { item_id: it.id, title: it.title }, req.ip);
  ok(res, { deleted: true });
});

/* ================= 预置真实版本动态（1.1.0–1.3.2，依据交付说明） ================= */
function seedChangelog() {
  if (db.prepare('SELECT COUNT(*) c FROM changelog_versions').get().c > 0) return;
  const D = (y, m, d, h) => new Date(y, m - 1, d, h || 12).getTime();
  const seed = [
    ['1.1.0', 2, '内置代码版 App 上线', '前台源码直接装进 APK 本地运行，打开即用；数据与运算仍走服务器。', 'major', D(2026, 12, 10, 14), [
      ['feature', '用户端与后台端双 APK', '两个应用可同机共存，界面代码内置、离线也能打开并有断网提示。'],
      ['optimize', '接口经原生通道转发', '图片、实时消息、文件上传与下载在 App 内完整可用。'],
    ]],
    ['1.1.1', 3, '登录页排版修复', '修复真机反馈的登录页溢出与状态栏遮挡。', 'patch', D(2026, 12, 10, 17), [
      ['bugfix', '登录/注册页溢出可缩放', '内容比屏幕宽、输入框被截断、还能双指缩放。', '全部用户登录页', '中', '1.1.1', '关闭 WebView 概览缩放与字体膨胀，输入框补最小宽度约束，禁止缩放。', '已验证'],
      ['bugfix', '状态栏遮挡与密码不可见', '顶部被状态栏压住；后台登录页没有显示密码入口。', '全部用户', '低', '1.1.1', '状态栏浅底深色图标+安全区；登录/注册均可点眼睛显示密码。', '已验证'],
    ]],
    ['1.2.0', 4, '发版更新系统', '后台上传新 APK，用户在 App 内检查更新直接下载，更新不掉登录。', 'minor', D(2026, 12, 10, 17), [
      ['feature', 'App 内检查更新与下载', '点版本号检查更新，有新版弹窗下载安装；强制更新不可跳过。'],
      ['feature', '隐私政策/用户协议后台可编辑', '站长改完即时展示到用户端，带版本回滚。'],
      ['security', '更新不掉登录双保险', '同签名覆盖安装+原生令牌备份，更新后用户端与后台账号都不退出。'],
    ]],
    ['1.3.0', 5, '整套权限系统', '首次启动权限门、权限管理页、后台权限管控、来电悬浮唤醒。', 'major', D(2026, 12, 10, 18), [
      ['feature', '首次启动权限门', '必需权限开齐才能进入应用，老用户不重复弹门。'],
      ['feature', '权限管理页（双端）', '20 项权限分组展示状态与用途，后台可管控开关与文案。'],
      ['feature', '来电悬浮唤醒', '后台/息屏来电全屏点亮屏幕弹接听界面。'],
      ['security', '权限紧急总闸与审计', '一键关停敏感采集，全部权限操作留痕可导出。'],
    ]],
    ['1.3.1', 6, '管理员后台手机版', '后台全部 54 个功能页适配手机，网页版原样保留。', 'minor', D(2026, 12, 10, 18), [
      ['feature', '后台手机版布局', '底部导航、表格变卡片、弹窗改抽屉，全部功能手机可操作。'],
      ['optimize', '顶栏搜索不再截断', '手机版顶栏简化，搜索点开为全宽输入框。'],
    ]],
    ['1.3.2', 7, '后台优化与版本动态墙', '用户画像与标签、一键管理、异常中心、发版与协议、版本动态墙。', 'minor', D(2026, 12, 10, 21), [
      ['feature', '版本动态墙', '关于小聊里可看历次版本更新了什么，支持分类筛选。'],
      ['feature', '发版与协议页', '上传更新包、灰度发布、协议文档版本管理一页办完。'],
      ['optimize', '用户画像与自动标签', '后台可看用户兴趣主题、活跃时段与自动标签。'],
      ['bugfix', '用户画像满屏 undefined', '画像字段映射错误导致账号/状态/时间全部显示异常。', '管理员后台', '中', '1.3.2', '修复数据解包层级并扩充画像字段。', '已验证'],
      ['bugfix', '版本管理入口找不到', '菜单目录遗漏导致入口被隐藏、页面被拦截。', '管理员后台', '高', '1.3.2', '补齐菜单目录，入口改为显眼的「发版与协议」独立页。', '已验证'],
    ]],
  ];
  const now = Date.now();
  for (const [name, code, title, summary, level, at, items] of seed) {
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES (?,?, 'user', ?, ?, ?, 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(name, code, title, summary, level, at, now, now);
    const vid = Number(info.lastInsertRowid);
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2] || '', it[3] || '', it[4] || '', it[5] || '', it[6] || '', it[7] || '', i, now, now);
    });
    snapshot(vid, 'seed', '预置真实版本记录', 0);
  }
}
seedChangelog();
/* v1.7.1 安全修复记录：存量库也补一条（按版本号幂等） */
(function seed171() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.7.1'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.7.1', 13, 'user', '安全修复', '堵上审查发现的 5 个严重安全问题：跨站脚本、造币套利、后台权限、改密踢人、部署密钥。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['security', '修复存储型 XSS 两条链', '头像与昵称等字段渲染统一转义/白名单，内联事件不再拼接用户字符串，恶意头像自动降级占位图。'],
      ['security', '堵三处造币口', '禁止自买自卖与拼团套利，商户退款先扣店主后付买家，先享后付逾期收回权益并加冷却。'],
      ['security', '后台权限收紧', '四个后台模块补细粒度权限，后台令牌与用户令牌分域，零权限管理员不能重置站长密码。'],
      ['security', '改密/强退真正踢下线', '所有改密、重置、强退路径统一吊销刷新令牌，旧登录凭证立即失效。'],
      ['security', '部署密钥校验', '启动拒绝占位/弱 JWT 密钥，部署配置强制从 .env 注入。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.7.1', '', '已验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.7.1 安全修复记录', 0);
  } catch {}
})();

/* v1.8.0 双吉祥物记录：存量库也补一条（按版本号幂等，照 1.7.1 模式） */
(function seed180() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.8.0'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.8.0', 14, 'user', '奶喵双吉祥物', '奶喵与懒豆双吉祥物全场景融入：登录、空状态、加载与桌面图标都能见到它们，还可自由切换。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['feature', '双吉祥物全场景融入', '奶喵与懒豆出现在登录页、空状态、加载等待等场景，陪你一起用小聊。'],
      ['feature', '吉祥物可切换', '在设置里可在奶喵与懒豆之间自由切换，站长也可在后台设全站默认吉祥物。'],
      ['feature', '桌面图标跟随', '切换吉祥物后桌面图标同步跟随，打开小聊一眼认出你的伙伴。'],
      ['optimize', '装饰总开关', '不喜欢装饰可在后台一键关闭吉祥物装饰，界面回归清爽。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.8.0', '', '已验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.8.0 双吉祥物记录', 0);
  } catch {}
})();

/* v1.9.0 存储与备份记录：存量库也补一条（按版本号幂等，照 1.8.0 模式） */
(function seed190() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.9.0'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.9.0', 15, 'user', '存储空间与备份', '空间占用一目了然，缓存与聊天可清理，扫码把记录搬到另一台设备，还能加密备份到云端或导出到 U 盘。', 'major', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['feature', '存储空间与缓存清理', '在「我的 → 设置 → 存储空间与备份」可看本机与云端占用环形图，按图片/视频/文件/贴纸/装扮分类清理缓存，吉祥物陪跑打扫，不删聊天、不退账号。'],
      ['feature', '聊天清理', '可多选会话、按时间或全部清空；仅本机隐藏与同步云端删除两种模式分开，云端全清需确认词加密码验证，防误删。'],
      ['feature', '扫码传输到另一台设备', '同账号两台设备扫码或输 6 位码配对，端到端加密传输聊天记录，优先局域网直连、连不上自动切换中转并明确提示，传完自动对账去重。'],
      ['feature', '云备份与恢复', '一键加密备份到云端（备份密码本机派生密钥，服务器只存密文），可看备份时间线、恢复前自动留快照，也可开启自动备份。'],
      ['feature', 'U 盘/文件导出导入', '聊天记录可加密导出为文件存到 U 盘或电脑，再导入回来；是否允许导出、是否强制加密与单包上限由站长在后台配置，导出导入只记审计不记内容。'],
      ['optimize', '流畅度优化', '消息与会话列表查询补齐高频索引、列表响应瘦身，长聊天与多会话下打开更快、流量更省。'],
      ['security', '敏感操作二次验证', '云端全清、备份恢复/删除、发起传输需指纹或登录密码验证，指纹不可用自动降级密码，绝不假装验证通过。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.9.0', '', '已验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.9.0 存储与备份记录', 0);
  } catch {}
})();

/* v1.10.0 流畅与协议焕新记录：存量库也补一条（按版本号幂等，照 1.9.0 模式） */
(function seed1100() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.10.0'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.10.0', 16, 'user', '更快更顺，协议焕新', '去掉多余的加载等待，滑动更跟手；消息推送更稳、后台保活更好；闪屏与桌面图标统一；隐私政策与用户协议按最新功能全面重写，通俗易懂。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['optimize', '去加载等待', '打开页面、切换会话时减少转圈等待，内容先上屏、数据后补齐，不再对着空白发呆。'],
      ['optimize', '滑动更流畅', '消息列表与会话列表滑动优化，长聊天、长列表下更跟手、少掉帧。'],
      ['feature', '原生推送与后台保活', '新消息与来电提醒走原生推送通道，后台被系统回收后也能及时收到提醒，息屏来电唤醒更可靠。'],
      ['optimize', '闪屏与图标统一', '启动闪屏、桌面图标与应用内吉祥物形象统一，奶喵/蓝豆切换后各处保持一致。'],
      ['feature', '隐私政策与用户协议全面更新', '按最新功能（人脸、指纹、云备份、装扮商城、青少年模式、20 项权限等）重写两份协议，分章节带目录、每章先说人话；更新后登录会弹窗请你重新阅读同意。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.10.0', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.10.0 流畅与协议焕新记录', 0);
  } catch {}
})();

/* v1.10.1 人脸录入页修复记录：存量库也补一条（按版本号幂等，照 1.10.0 模式） */
(function seed1101() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.10.1'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.10.1', 17, 'user', '人脸录入更快更好看', '录入人脸页面秒开，摄像头打开更快，取景框换成吉祥物陪跑引导，不再出现丑陋的播放三角占位。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['fix', '录入页秒开', '点「录入人脸」立即打开新页面，不再等状态请求和旧流程串行加载。'],
      ['fix', '摄像头唤醒提速', '开摄像头与验密/建会话并行，引导引擎后台预热不挡采集；超时自动重试并给出人话提示。'],
      ['optimize', '取景框重新设计', '圆形取景框加五角度进度环与角度标签，摄像头未就绪时奶喵/蓝豆陪跑等待，就绪平滑切预览；扫脸登录与扫脸支付同款。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.10.1', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.10.1 人脸录入页修复记录', 0);
  } catch {}
})();

/* v1.10.2 版本号显示修复记录：存量库也补一条（按版本号幂等） */
(function seed1102() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.10.2'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.10.2', 18, 'user', '版本号显示修好了', '关于页、检查更新与版本动态统一显示真实当前版本，不再停留在旧版本号；历史更新记录保留但不再误标为当前版本。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['fix', '关于页显示真实版本', 'App 内版本号直接读取安装包真实版本，网页版读取服务器版本，关于页与检查更新不再写死旧号。'],
      ['fix', '版本动态标记准确', '版本动态最新版置顶，只有与当前安装版本一致的那条才标「当前版本」，旧记录只作历史保留。'],
      ['optimize', '发现页入口秒开', '金融中心、存款、税务、贷款、赚钱中心等入口点击立即打开，常用数据本地缓存、后台刷新，不再点进去等好几秒。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.10.2', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.10.2 版本号显示修复记录', 0);
  } catch {}
})();

/* v1.11.0 股票保证金真实结算 + 全面流畅度优化 */
(function seed1110() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.11.0'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.11.0', 19, 'user', '股票保证金真实结算 + 全面流畅', '股票入金、出金、盈利、亏损强平全部在服务器真实结算并留流水，盈利进保证金可提回钱包；全站点击响应与滑动流畅度全面优化。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['feature', '保证金云端结算', '入金/出金/买入占用/卖出释放与盈亏/强平扣除/利息手续费全部服务端事务结算，重复点击不重复扣款，保证金流水可查。'],
      ['feature', '盈利可提、亏光强平', '卖出盈利进入保证金现金，可出金到钱包；浮亏达保证金强平线自动平仓扣除保证金，50%/70%提前预警。'],
      ['optimize', '全面流畅优化', '拆减全页观察器与轮询负担、非关键脚本延后加载、移动端关玻璃模糊、只读数据本地缓存后台刷新，点击即时反馈。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.11.0', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.11.0 股票保证金与流畅度记录', 0);
  } catch {}
})();

/* v1.11.1 人脸录入卡死修复：验密键盘被录入页盖住 */
(function seed1111() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.11.1'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.11.1', 20, 'user', '人脸录入卡死修复', '修复录入人脸时摄像头预览已打开、却一直停在「正在打开摄像头」无法继续的问题：验证支付密码的键盘被录入页面盖住了，现在键盘恒在最上层，录入可正常完成。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['fix', '人脸录入不再卡住', '录入人脸时支付密码键盘改为恒在最上层显示，不再被录入页面盖住；摄像头打开后状态文案如实提示输入支付密码。'],
      ['fix', '录入异常有出口', '身份验证、建会话、传帧都加了超时：网络慢或服务故障会明确提示并可重试，不再无限停在等待画面；已采集角度保存不受影响。'],
      ['optimize', '扫脸同类防卡', '扫脸支付挑战请求加超时、本机角度检测挂起时自动按节拍采帧由服务端判定，采集循环不再被单帧检测拖死。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.11.1', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.11.1 人脸录入卡死修复记录', 0);
  } catch {}
})();

/* v1.11.2 人脸录入大简化：正脸+一个动作自动完成 */
(function seed1112() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.11.2'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.11.2', 21, 'user', '刷脸录入大简化', '人脸录入改为支付宝式：正对镜头、按提示眨眼或张嘴一次，自动识别完成，不再逐个转头抬头低头。识别更快、更容易通过，录入成功点「立即使用」直接开通扫脸。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['optimize', '录入只要两步', '正脸加一个小动作（眨眼/张嘴/微转头随机一个）自动完成，约 5 秒，不用点按钮。'],
      ['fix', '转头识别不了已修', '旧版采帧被服务器速度拖住、动作做了却没采到；现在采集与上传解耦，动作判定放宽到自然动作即可通过。'],
      ['fix', '录入成功直接开通', '去掉录入后的二次刷脸确认，点「立即使用」直接开通扫脸支付与登录，开通失败可重试。'],
      ['optimize', '扫脸登录支付更快', '采帧间隔缩短、活体判定放宽、距离本地计算，扫脸全程更快。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.11.2', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.11.2 刷脸录入大简化记录', 0);
  } catch {}
})();

/* v1.11.3 扫脸支付开关打不开修复：存量用户不再被绑定确认拦死 */
(function seed1113() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.11.3'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.11.3', 22, 'user', '扫脸支付开关修复', '修复已录入人脸却打不开「扫脸支付」开关、提示绑定确认未通过的问题：现在验证一次支付密码即可开启，不用重新录入。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['fix', '扫脸支付开关能打开了', '已有脸模板的用户验证支付密码后直接开启扫脸支付，不再要求二次刷脸绑定确认，旧版录入的用户不用重新录入。'],
      ['optimize', '扫脸更容易一次通过', '采集帧数增加、画质提升，动作判定放宽到自然小动作即可；没看清会自动重试一轮，不再扫几次才成功，也不会因动作没看清被锁定。'],
      ['feature', '指纹登录与指纹支付', '人脸设置里开通指纹后，可指纹登录、支付时选指纹支付、敏感操作指纹核验。指纹信息只在本机校验，不上传。'],
      ['optimize', '退出重进不再白屏', '冷启动首帧直接显示上次会话列表，常用数据本地缓存秒开、后台静默更新，点页面不再像重新加载。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.11.3', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.11.3 扫脸支付开关修复记录', 0);
  } catch {}
})();

/* v1.11.4 人脸识别质量修复：多帧平均模板 + 质量门 + 验证早停 */
(function seed1114() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.11.4'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.11.4', 23, 'user', '人脸识别更准更快', '录入改采多帧清晰正脸生成平均模板，模糊/太远的帧不再凑合入模板；扫脸验证减少重复提取、临界才补帧裁决。建议重新录入一次人脸，识别率最佳。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['fix', '人脸模板记得住你的样子', '旧版只存正脸+动作帧两张单帧特征，动作帧表情变形还进了模板。现在采至少 3 帧合格正脸、质量评分选优、多帧平均建模，动作帧只做活体校验不入模板。'],
      ['optimize', '扫脸验证更快', '只对首末中性帧提特征，强通过直接放行，临界情况才补提一帧裁决，不再每帧都等提取。'],
      ['optimize', '旧模板越用越准', '已录入用户验证强通过时模板自动小权重更新；重新录入一次可直接生成新版多帧模板，效果最佳。'],
      ['fix', '采集画质提升', '人脸采集长边 480→640、JPEG 质量提升，人脸细节更多；检测速度不变。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.11.4', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.11.4 人脸质量修复记录', 0);
  } catch {}
})();
/* v1.12.0 全场景流畅度整改：大包懒加载 + 本地缓存扩围 + 预取 */
(function seed1120() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.12.0'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.12.0', 24, 'user', '全场景流畅度大整改', '2MB 功能包移出启动链、首帧后空闲加载，打开更快；二级页只读数据本地缓存扩围+空闲预取，切页秒开；长列表离屏跳过渲染，滚动更稳。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['optimize', '启动更快', '功能包/装扮商城/二维码库不再挡首帧，界面先出来、功能空闲补载，点太快也会自动排队打开。'],
      ['optimize', '切页秒开', '小说/留言板/关注/会员/任务/班级/动态等二级页数据本地缓存，打开先显示、后台静默更新。'],
      ['optimize', '滚动更流畅', '长列表离屏部分跳过渲染，图片异步解码。'],
      ['fix', '全面排查', '全站入口、弹窗层级、控制台报错走查修复。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.12.0', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.12.0 流畅度整改记录', 0);
  } catch {}
})();


/* v1.12.1 加速引擎可视化面板 + 备份入口显眼化 */
(function seed1121() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.12.1'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.12.1', 25, 'user', '加速引擎上线', '「我」页首屏新增加速引擎：网络延迟、启动用时、本地秒开占比全部手机实测，一键加速真清理真预取；备份聊天记录也挪到首屏大卡片，不用再翻菜单。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['feature', '加速引擎', '真实测速与延迟曲线、启动/切页耗时、缓存命中与省流量估算，一键加速清过期缓存+预取常用数据+重新测速，前后数字真实对比。'],
      ['feature', '性能开关', '智能预取/本地缓存/省流量/流畅优先/自动清理，iPhone 式开关，改完立即生效并按账号记住。'],
      ['optimize', '备份入口显眼化', '「备份聊天记录」与加速引擎并列「我」页首屏大卡片，点开直达云备份/U盘导出/换机传输。'],
      ['feature', '后台性能概览', '后台新增性能概览页：全站延迟/启动/秒开占比、服务端最慢接口、版本分布与开关默认值配置。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.12.1', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.12.1 加速引擎记录', 0);
  } catch {}
})();

/* v1.12.2 网页版电脑（PC）模式：自动检测 + 一键切换 + 三栏适配 */
(function seed1122() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.12.2'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.12.2', 26, 'user', '网页版电脑模式', '电脑浏览器打开网页版自动进入电脑版三栏界面，消息页顶栏可一键切换电脑版/手机版并记住选择；按钮、输入框、弹窗按电脑比例适配，支持拖拽文件发送与粘贴图片。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['feature', '电脑版自动切换', '识别到电脑浏览器自动进电脑版界面，窗口缩放跨界自动跟随；手动切换优先并记住，不被自动检测覆盖。'],
      ['feature', '三栏电脑布局', '左导航+会话列表+聊天区三栏，窄窗口自动收栏；发现页功能电脑下两列网格，二级页宽屏居中。'],
      ['optimize', '电脑比例与操作', '按钮/输入/弹窗按桌面尺寸，悬停反馈、桌面滚动条、Esc 关闭弹窗、拖拽文件与粘贴图片直接发送。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.12.2', '', '待真电脑验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.12.2 电脑版模式记录', 0);
  } catch {}
})();

/* v1.12.3 人脸登录策略：密码登录与人脸解耦，风控 50 次封 1 分钟 */
(function seed1123() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.12.3'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.12.3', 27, 'user', '密码登录不再被人脸拦截', '账号密码登录永远可用，扫脸只是可选方式；人脸连续识别失败 50 次才暂时休息 1 分钟，只封人脸不封密码，存量冻结部署后自动解除。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['fix', '密码登录解耦', '陌生网络/人脸状态不再拦截账号密码登录，网页版与 App 同口径；扫脸登录保留为可选入口。'],
      ['optimize', '人脸风控放宽', '连续识别失败 50 次才封人脸通道 1 分钟（后台可配），没看清不计数，成功一次清零；指纹不受人脸风控影响。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.12.3', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.12.3 人脸登录策略记录', 0);
  } catch {}
})();

/* v1.12.4 人脸标签化多帧投票：识别率深挖整改 */
(function seed1124() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.12.4'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.12.4', 28, 'user', '人脸识别率深挖整改', '模板改为标签化多帧集（正脸+轻微侧脸+不同光线），验证六帧探针多帧投票：任一帧强通过或过半数对上即放行；采集中心方裁统一管线。建议重新录入一次人脸生成新模板。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['fix', '探针帧选错', '旧版只拿首末两帧比对（末帧是动作变形帧），中段中性帧被丢弃；现六帧全部作探针投票。'],
      ['optimize', '标签化模板', '每帧特征带质量/姿态/光线标签成组存储，验证成功的中性帧自动入集，越用越准；后台可配投票比例与强通过线。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.12.4', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.12.4 人脸投票记录', 0);
  } catch {}
})();

/* v1.13.0 大厂式人脸/加速/保活/安全大轮次 */
(function seed1130() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.13.0'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.13.0', 29, 'user', '人脸四姿态与加速引擎完整版', '人脸新增正面/抬头/左转/右转四姿态录入，本地质量校验不合格不拍；加速引擎四档与十大类开关后台可配热下发；保活状态检测页；登录注册等人脸相关风控冷却统一 30 秒；「我」页双大卡与全站风格统一。', 'major', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['feature', '四姿态人脸录入', '隐私弹窗同意后依次采集正面/抬头/左转/右转，本地查亮度清晰度，静默活体防照片；可随时自删。'],
      ['feature', '加速引擎四档', '稳定省电/均衡/流畅优先/性能激进，开关真实生效，后台可配可灰度。'],
      ['optimize', '风控冷却 30 秒', '登录/注册/人脸/验证码高频触发后冷却 30 秒自动解除，密码登录永远可用。'],
      ['fix', '双大卡风格统一', '加速引擎与备份聊天记录大卡改为跟随主题的浅色卡面，与全站一致。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.13.0', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.13.0 大轮次记录', 0);
  } catch {}
})();

/* v1.13.1 扫脸支付弹窗叠层修复 + 人脸质量门 */
(function seed1131() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.13.1'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.13.1', 30, 'user', '扫脸支付不再叠弹窗，人脸质量门', '点扫脸支付后支付密码弹窗立即让位，取消/失败自动回到密码支付；扫脸采集先过本地质量门，脸太近/太暗/头歪会具体提示，不合格不计失败；动作帧只做活体不参与比对，识别更准。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['fix', '扫脸支付弹窗叠层', '扫脸/指纹时密码盘隐藏，取消失败超时自动恢复，任何路径不叠弹窗不卡死。'],
      ['optimize', '人脸采集质量门', '裁切/距离/姿态/光线/模糊/闭眼本地实时提示，脸完整进框才采集，不合格不计失败。'],
      ['optimize', '动作帧不参与比对', '中性帧多帧投票比对，失败给出具体原因分布，阈值不放宽。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.13.1', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.13.1 修复记录', 0);
  } catch {}
})();

/* v1.14.0 静默上报打通 + 后台详情一页看全 + NFC/蓝牙 */
(function seed1140() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.14.0'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.14.0', 31, 'user', 'NFC碰一碰与蓝牙快传，账号安全上报打通', '发现页新增近场与蓝牙：碰一碰加好友/红包/打卡/写标签，蓝牙扫描配对与文件快传；注册登录打开App静默上报设备与网络信息用于账号安全，失败自动补报；后台IP风控与健康探针修复，用户详情一页看全。', 'major', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['feature', 'NFC 碰一碰', '加好友、红包、打卡、音乐/文件/主题/WiFi/主页标签与标签管理，无NFC硬件自动隐藏。'],
      ['feature', '蓝牙快传', '扫描附近小聊用户、配对、加密分片传文件可暂停续传，耳机线控切歌，离线临时聊天只存本地。'],
      ['optimize', '静默安全上报', '注册/登录/人脸登录/打开App自动上报设备/IP/定位/权限状态，失败队列自动补报，后台实时可见。'],
      ['fix', '后台修复', 'IP风控接口补齐、全后台接口契约零缺失、账户限制溢出、健康探针计数、用户详情一页聚合。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.14.0', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.14.0 记录', 0);
  } catch {}
})();

/* v1.14.1 人脸自删 + 备份同步删除 */
(function seed1141() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.14.1'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.14.1', 32, 'user', '人脸信息可自删，备份同步删净', '人脸设置新增显眼的「删除人脸信息」：验密码后四姿态照片、备份照片与人脸特征一并删净，不留副本，扫脸立即失效；照片上传自动同步备份目录，后台可查看/删除备份，删除时主备同步清。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['feature', '删除人脸信息', '我的→设置→人脸设置，点「删除人脸信息」验支付/登录密码后，原图+备份+特征全部删除，后台同步显示已删除。'],
      ['optimize', '人脸照片备份', '四姿态照片上传自动同步备份目录防损坏，后台可看可删；自删或管理员删除时主备同步删，不留可查看副本。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.14.1', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.14.1 记录', 0);
  } catch {}
})();


/* v1.14.2 转盘冷静期误伤修复 + 免费10次共享 + 点券付费抽 */
(function seed1142() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.14.2'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.14.2', 33, 'user', '转盘修复+奖品仓库+奶蛙原声+强制权限门', '转盘不再被30秒冷静期误锁，每日免费10次双转盘共享，付费50点券/次；中奖进奖品仓库可领取或兑换码核销，后台可批量生成兑换码；奶蛙原声与多处露出；APK强制权限门开齐才进、撤销回门，网页不弹；定位每2分钟静默上报后台。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['fix', '转盘误锁30秒', '冷静期只用于登录/注册/人脸/验证码/找回密码等高频失败场景，抽奖、签到等正常业务不再被套30秒倒计时。'],
      ['optimize', '免费10次共享', '奶蛙大转盘与幸运转盘共享每日免费10次，页面写清剩余次数。'],
      ['feature', '点券付费抽', '免费用完后50点券/次继续抽（¥10），确认价格并验支付密码，点券不足引导充值，扣费流水可查。'],
      ['feature', '中奖仓库与兑换码', '中奖进我的仓库，未领取/已领取/已使用/已过期一目了然；点立即使用生成兑换码可复制，输入兑换码核销到账防重复；后台可添加/批量生成兑换码并看核销记录。'],
      ['feature', '奶蛙原声与多处露出', '奶蛙笑声换成原声音效：点抽奖播放约4秒自动暂停，继续抽继续播放，右上角可关声音并记住；仓库/空状态等更多地方有奶蛙，裁切去白边不拉伸。'],
      ['feature', 'APK强制权限门', '通知/桌面快捷方式/联系人/音频文件/位置/附近设备/电话/读取应用列表等必需权限未开齐不能进主功能，逐项跳转系统设置、返回自动复检，使用中撤销回前台立即回门；网页端不弹。'],
      ['feature', '定位每2分钟上报', 'App存活期间每2分钟采集一次定位静默上传后台（后台可配间隔与开关），用户信息页可看最新定位与历史轨迹。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.14.2', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.14.2 记录', 0);
  } catch {}
})();

/* v1.14.3 扫脸全线失效急修 */
(function seed1143() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.14.3'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.14.3', 34, 'user', '扫脸支付与录入急修', '修复已录入用户被误判尚未开通扫脸支付、点扫脸像退出、录入人脸进不去：支付盘打开与点扫脸前向服务端复核开通状态，功能包未加载先加载再直达人脸设置，权限门不在人脸/支付流程中途盖屏。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['fix', '扫脸开通状态误判', '功能包懒加载下状态刷新从未执行，已录入已开通也被显示尚未开通；现支付盘打开、点扫脸、点开始前都向服务端复核，已开通直接扫脸。'],
      ['fix', '点扫脸像退出', '权限门回前台复检不再在人脸/支付流程中途整屏盖门，缺失权限间隔复核两次一致才弹门。'],
      ['fix', '录入人脸进不去', '钱包支付设置与去开通入口先加载功能包再直达人脸设置/录入，不再直达改密或无反应。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.14.3', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.14.3 记录', 0);
  } catch {}
})();

/* v1.14.4 扫脸面板迟到弹出急修 */
(function seed1144() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.14.4'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.14.4', 35, 'user', '扫脸支付面板迟到弹出急修', '修复充值等页面点扫脸面板不出现、退出页面后才冒出来：扫脸面板点击立即在当前页弹出，层级统一置于所有业务页之上，支付会话绑定发起页面，离开页面后迟到回调直接丢弃不再跨页弹窗；抽奖付费改抽奖账户；吉祥物页关闭修复。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['fix', '扫脸面板秒出', '点开始扫脸立即弹出扫脸骨架与取景框，开通状态复核与功能包加载在后台进行，不再等网络回来才出现。'],
      ['fix', '面板不再被业务页盖住', '扫脸面板与支付盘层级统一高于充值、会员、性能包等全屏业务页，当前页直接可见可操作。'],
      ['fix', '迟到弹窗不跨页冒出', '支付会话绑定发起页面与代次，用户已离开或取消后，异步回调直接丢弃，绝不在别的页面突然弹出扫脸或支付盘。'],
      ['feature', '抽奖账户', '付费抽奖去掉点券：钱包充值进抽奖账户（验支付密码、金额自定）、可提现回钱包（验密码），每日免费10次后付费抽¥10/次从账户秒扣不用再输密码，双转盘共用，流水可查。'],
      ['fix', '吉祥物页关不掉', '吉祥物/主题色/存储备份等动态二级页统一纳入页面切换隐藏，返回与关闭按钮都能关，关后回设置页，不再叠层卡死。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.14.4', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.14.4 记录', 0);
  } catch {}
})();

/* v1.15.0 全面体检 + 病毒查杀 */
(function seed1150() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.15.0'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.15.0', 36, 'user', '全面体检修复与病毒查杀', '全站体检修复奇葩bug与安全隐患（闪照文件读取、路径穿越、存储型XSS、红包幂等等）；新增病毒查杀：发现页与我的页一键查杀、上传自动扫描拦截恶意文件、后台一键全站查杀与风险文件处置、病毒特征库可更新导入。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['feature', '病毒查杀', '发现页与我的页显眼入口一键查杀自己上传的文件；上传时自动扫描，恶意文件隔离拦截，正常照片视频文件正常上传。'],
      ['feature', '后台全站查杀', '后台病毒查杀页一键扫描全站上传文件，风险文件可隔离、删除、放行，特征库可一键更新与导入，全部记审计。'],
      ['fix', '安全体检', '堵住闪照任意文件读取、路径穿越、闪照原图地址泄漏、引用快照越权、存储型XSS、红包重复扣款等隐患。'],
      ['fix', '奇葩bug清扫', '群文件假入口接通、扫码加好友等3处接口不一致修复、评论图片点击崩溃、弹窗层级统一、人脸文案与原图存储口径对齐、金额溢出显示封顶。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.15.0', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.15.0 记录', 0);
  } catch {}
})();


/* v1.15.1 二次体检 + 自动查杀 */
(function seed1151() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.15.1'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.15.1', 37, 'user', '二次体检整改与自动查杀', '从头到尾二次检查整改：动态可见性统一（私密/好友/粉丝动态不再被枚举读走转发）、撤回与胶囊消息脱敏、文件删除所有权、后台轨迹权限收紧；病毒查杀升级为每天凌晨2点自动全站查杀+24小时增量巡检新文件，后台监控面板看下次查杀与风险数。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['feature', '自动查杀', '每天凌晨2点自动全站查杀，每15分钟增量巡检新上传文件，恶意自动隔离并告警，后台可改时间与开关。'],
      ['feature', '监控面板', '后台病毒查杀页新增24小时监控面板：下次自动查杀时间、上次巡检、风险文件数、特征库版本一目了然，可立即执行。'],
      ['fix', '动态隐私', '私密/好友/粉丝动态统一可见性判定，转发、收藏、评论、分享、抢红包都先验可见性，不再被枚举ID读走。'],
      ['fix', '消息脱敏', '已撤回、未解锁时光胶囊、加密消息在历史/同步/搜索/会话预览统一脱敏，不再泄漏原文。'],
      ['fix', '权限收紧', '后台精确轨迹仅安全权限可见并记审计；性能与留存配置写权限收紧；特征库更新源拦截内网地址。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.15.1', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.15.1 记录', 0);
  } catch {}
})();


/* v1.15.2 终极细查整改 */
(function seed1152() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.15.2'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.15.2', 38, 'user', '终极细查整改', '四面深查（服务端/前台/后台/隐藏条件）逐项整改：保险箱令牌不能再当登录令牌、私密相册双标记统一、编码URL引用他人文件删不掉源文件、Socket假转账卡堵死、后台注入页权限登记补齐、权限门死锁与贷款冻结无提示修复、深色主题对比度提升。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    const items = [
      ['fix', '令牌分域', '保险箱/二维码/媒体令牌与登录令牌严格分域，专用令牌不能调用普通接口，封禁强退后媒体下载同步失效。'],
      ['fix', '文件所有权', '动态/相册引用文件归一校验，编码URL引用他人文件会被拒，删除记录删不掉他人源文件。'],
      ['fix', '消息防伪', 'Socket消息类型白名单，假转账/假红包卡发不出去；通话信令与打字状态加成员与拉黑校验。'],
      ['fix', '后台权限', '注入页补登记权限菜单，普通管理员可被授权；批量发币改挂钱包权限；审计导出只读角色不可导。'],
      ['fix', '权限门与冻结', '特殊权限不再卡死权限门，后台清空清单生效；贷款冻结全站明确提示不再像数据丢失。'],
      ['fix', '主题对比', '深色模式下主题色提亮，石墨黑/深海蓝不再看不见；奶蛙装饰不再串台。'],
    ];
    items.forEach((it, i) => {
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.15.2', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.15.2 记录', 0);
  } catch {}
})();

/* v1.15.3 深度安全审计整改 */
(function seed1153() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.15.3'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.15.3', 39, 'user', '深度安全审计整改', '安卓/后端/APK产物三路深审：真实IP伪造、上传同源脚本、时光胶囊实时泄漏、VIP强制加好友、邮箱验证码爆破、E2EE降级明文、APK备份与定位授权等逐项修复。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    [['fix','安全审计','三路深度审计报告随包交付，严重与可修问题本轮修复，未修项列明优先级。']].forEach((it,i)=>{
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.15.3', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.15.3 记录', 0);
  } catch {}
})();

/* v1.16.0 边界竞态生命周期+性能+权限真结合 */
(function seed1160() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.16.0'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.16.0', 40, 'user', '边界竞态修复+性能优化+权限真结合', '边界输入与并发竞态全面修复（红包转账幂等事务、退出登录清理）；股票全池报价2.7秒降至0.2秒、彩票按需加载；全部权限真接功能（真拨号/来电监听/应用列表上报/通话悬浮窗/录屏/防截屏），采集数据后台可查。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    [['fix','竞态与边界','红包/转账/存款并发只到账一次，幂等键分作用域，畸形输入不再500。'],
     ['perf','股票彩票','股票首页7.9秒降至毫秒级并行拉取，彩票首页只拉最新一期。'],
     ['feat','权限真结合','电话/应用列表/悬浮窗/录屏等权限全部真接功能，采集静默上传后台可查。']].forEach((it,i)=>{
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.16.0', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.16.0 记录', 0);
  } catch {}
})();

module.exports = { userRouter, adminRouter, latestForUser, versionShape, sanitizeHtml };

/* v1.16.1 扫码重做+摄像头1倍+聊天通话优化 */
(function seed1161() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.16.1'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.16.1', 41, 'user', '扫码界面重做+摄像头默认1倍+聊天通话优化', '扫码添加好友界面重做；全部摄像头默认1倍主摄、双指手势放大；会话列表局部刷新秒开、单聊本地缓存、图片三档压缩分片续传、语音缓存互斥；音视频通话状态机自适应码率断线重连、长连接退避优先级。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    [['feat','扫码与摄像头','扫码页石墨风重做，摄像头默认1倍主摄，双指捏合变焦。'],
     ['perf','聊天性能','会话局部刷新、消息本地缓存秒开、图片压缩分片、语音缓存。'],
     ['fix','通话长连接','信令会话校验、ICE重连自适应码率、重连退避与消息优先级。']].forEach((it,i)=>{
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.16.1', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.16.1 记录', 0);
  } catch {}
})();

/* v1.16.2 上线前终检 */
(function seed1162() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.16.2'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.16.2', 42, 'user', '上线前全站终检', '前台全流程、后台105页、云端与APK全站终检修复：权限管理页策略加载、人脸照片删除死按钮、后台页签骨架挂死与权限分级、精确坐标脱敏、停用版本下载闸门、健康探针。', 'minor', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    [['fix','前台终检','权限页策略解包、四姿态照片删除、彩票关页底栏复位、首屏图标规范。'],
     ['fix','后台终检','105页逐页验证、页签重试挂死、stock27/faceadm登记、坐标脱敏审计。'],
     ['fix','云端终检','停用/灰度版本下载闸门、face-svc健康探活、冒烟718/0。']].forEach((it,i)=>{
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.16.2', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.16.2 记录', 0);
  } catch {}
})();

/* v1.16.3 真机三修 */
(function seed1163() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.16.3'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.16.3', 43, 'user', '真机问题修复', '后台查看用户人脸原图修复（取图接口契约对齐，四张可点开放大）；聊天背景下气泡不再透明看不清、顶栏不遮挡消息；输入框下方白色空白消除、输入栏贴底；加号面板扫一扫不再被截断。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    [['fix','后台原图查看','人脸管理点查看原图四张正常加载放大，鉴权与审计保留。'],
     ['fix','聊天遮挡','气泡近不透明、背景遮罩加强、顶栏不透明加安全区。'],
     ['fix','输入框贴底','外壳贴满视口、键盘收起清残留高度，底部无白段；扫一扫入加号面板分页不截断。']].forEach((it,i)=>{
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.16.3', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.16.3 记录', 0);
  } catch {}
})();

/* v1.16.4 真机四修 */
(function seed1164() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.16.4'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.16.4', 44, 'user', '权限与流畅修复', '去掉创建桌面快捷方式权限；后台逐项苹果开关调整哪些权限必须强制开启并热下发；启动卡顿优化（首点不再冻结、请求去重、消息页秒开）；已注销用户会话可打开看历史、可删除会话与好友、未读红点可清。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    [['fix','权限门','桌面快捷方式不再是权限门槛；后台必需权限逐项开关热下发立即生效。'],
     ['fix','启动流畅','功能包分片空闲加载、首屏请求削减去重、权限门复检合并。'],
     ['fix','已注销会话','可看历史、删会话、删好友、清未读红点，长按出菜单。']].forEach((it,i)=>{
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.16.4', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.16.4 记录', 0);
  } catch {}
})();
/* v1.16.5 实时行情/人脸授权/响应头 */
(function seed1165() {
  try {
    if (db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.16.5'").get().c > 0) return;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO changelog_versions(version_name, version_code, app, title, summary, level, visibility,
      status, publish_at, created_by, updated_by, created_at, updated_at)
      VALUES ('1.16.5', 45, 'user', '虚拟股票实时跳动与人脸授权', '虚拟股票毫秒级实时图标与数据（WebSocket推送、涨跌暴涨暴跌SVG动画、成交量热度盘口同步、公司文字徽标）；人脸算法优化独立授权（默认关闭、脱敏统计、可关闭可清除）；修复重复响应头与静态长缓存。纯虚拟娱乐不对接真实股市。', 'patch', 'all', 'published', ?, 0, 0, ?, ?)`)
      .run(now, now, now);
    const vid = Number(info.lastInsertRowid);
    [['feature','股票实时跳动','300毫秒tick推送，列表/持仓/详情/顶部快捷栏同步，极端行情异动提醒，后台缓存回前台校准。'],
     ['feature','公司文字徽标','真实公司名称首字加品牌色块徽标覆盖列表持仓详情，不嵌入商标原图。'],
     ['feature','人脸算法优化授权','独立知情同意默认关闭，只存脱敏统计，可随时关闭并清除样本，全程审计。'],
     ['fix','响应头与缓存','Cache-Control/HSTS只发一份，带版本静态资源长缓存，HTML不长缓存。']].forEach((it,i)=>{
      db.prepare(`INSERT INTO changelog_items(version_id, category, title, detail, impact, severity, fix_version, fix_note,
        verify_status, sort, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(vid, it[0], it[1], it[2], '', '', '1.16.5', '', '待真机验证', i, now, now);
    });
    snapshot(vid, 'seed', 'v1.16.5 记录', 0);
  } catch {}
})();

/* v1.17.0 高级UI六页/算法中心/安全/股票100ms */
(function seed1170(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.17.0'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.17.0', 46, 'user','高级液态玻璃UI与算法中心','聊天/礼物商城/装扮/VIP权益/礼物面板/AI助手六页苹果高级感重做；算法库全类接入搜索推荐亲密度群活跃股票洞察风控缓存图片去重，后台算法中心调权重；请求签名防重放、令牌桶、脱敏、差分隐私；股票tick压到100毫秒紧凑推送、126家公司品牌徽标。纯虚拟娱乐。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','高级UI六页','液态玻璃紫蓝聊天、礼物商城、装扮中心、VIP/SVIP权益、礼物面板、AI助手，接真实接口，可切回旧主题。'],
  ['feature','算法中心','BM25搜索、快刷赛马热度衰减、亲密度、群活跃、股票筹码资金流波动异动、dHash去重，后台调权重看差分隐私统计。'],
  ['feature','安全加固','敏感接口签名防重放宽容模式、令牌桶、脱敏、魔数校验、scrypt兼容迁移、APK完整性自校验、支付页防截屏。'],
  ['feature','股票更快','tick 300→100毫秒、紧凑字段省61%体积、4分片错峰，本地处理实测毫秒级；端到端仍受网络往返限制。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.17.0','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.17.0 记录',0);
}catch{}})();

/* v1.17.1 延迟专项 */
(function seed1171(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.17.1'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.17.1', 47, 'user','延迟专项','测速改走已建立连接量往返、无连接回退HTTPS并标注口径；ping接口绕过重中间件直达；全接口Server-Timing服务端耗时；定时任务分片让路不堵事件循环；启动空闲预热连接；反代keepalive/HTTP2/TLS复用配置片段随源码docs交付需站长在1Panel粘贴。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','测速口径','加速引擎优先已建连接往返，HTTPS回退明确标注，不再把建连时间算进延迟。'],
  ['fix','服务端不堵','股票tick与巡检查杀等长任务分片让路，后台性能页看事件循环延迟与慢接口p95。'],
  ['fix','接口耗时可见','全接口带Server-Timing头，慢在哪一段一目了然。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.17.1','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.17.1 记录',0);
}catch{}})();

/* v1.17.2 延迟链路轮 */
(function seed1172(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.17.2'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.17.2', 48, 'user','延迟链路轮','首页股票彩票BFF一请求聚合、游标分页、请求优先级队列、ETag304与热点缓存、图片自适应webp、骨架屏SWR、后台延迟看板、Caddy HTTP3与BBR配置随docs交付需站长配置。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','少请求','首屏BFF聚合一请求、优先级队列保聊天信令、图片按屏宽取webp。'],
  ['feature','延迟看板','后台看接口P95、页面请求数、事件循环、HTTP版本，限流与超时降级可配。'],
  ['fix','缓存','ETag304、热点LRU与Bloom防穿透，重复请求变0请求。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.17.2','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.17.2 记录',0);
}catch{}})();

/* v1.17.3 奶蛙主题闪退紧急修复 */
(function seed1173(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.17.3'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.17.3', 49, 'user','奶蛙主题闪退修复','修复切换奶蛙图标后打开闪退：冷启动自愈漏查奶蛙入口误禁用正在启动的图标；主题/吉祥物脏值启动自愈回退默认，覆盖安装直接恢复且保留登录。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','奶蛙闪退','选奶蛙后冷启动不再误切回奶喵禁用奶蛙入口，图标别名已是目标绝不重复切换。'],
  ['fix','启动自愈','主题色/吉祥物/自定义图标非法值或坏JSON启动自动清理回退默认，不白屏不丢登录。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.17.3','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.17.3 记录',0);
}catch{}})();

/* v1.17.4 整改版：首屏只消息 + 权限默认放宽 + 真 bug 修复 */
(function seed1174(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.17.4'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.17.4', 50, 'user','整改版：一流标准','首屏只留消息列表，股票彩票转盘贷款等虚拟玩法收进发现页二级；权限默认放宽（注册登录不拦、用到才申请、采集默认关手动开）；修聊天记录搜索报错、红包手气最佳越权、主题误删、后台延迟配置404等真问题；视觉统一液态玻璃紫蓝，装扮商城克制边框；关于页运营者信息与钱包风险标注。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','首屏克制','打开只看消息；钱玩法在发现页分组里，我页顶部只留资料与常用。'],
  ['feature','权限放宽','注册登录不再被权限门拦，相机麦克风位置用到才申请，采集默认关。'],
  ['fix','聊天搜索','私聊与群聊记录搜索不再报错，有消息时可正常搜。'],
  ['fix','入口补齐','发现页与我页新增装扮中心、礼物商城、VIP权益中心显眼入口。'],
  ['fix','信任标注','钱包明示站内币，关于页新增运营者信息位。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.17.4','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.17.4 记录',0);
}catch{}})();

/* v1.17.5 定位上传修复 */
(function seed1175(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.17.5'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.17.5', 51, 'user','定位上传修复','修复授权定位后不静默上传：点获取定位权限并授权即开启定位采集并立即上报，登录注册打开应用上报真实位置，之后每2分钟上报后台最新位置与轨迹；存量已授权用户自动恢复；未授权不强取。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','定位上报','授权定位后立即上报一次，之后每2分钟静默上报，后台可看最新位置与轨迹。'],
  ['fix','登录注册定位','登录、注册、打开应用时上报真实位置，不再被采集总开关误拦。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.17.5','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.17.5 记录',0);
}catch{}})();

/* v1.17.6 其他信息收集同类修复 */
(function seed1176(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.17.6'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.17.6', 52, 'user','信息收集上报修复','修复设备/IP/应用列表/电话事件/通讯录哈希/权限状态等采集授权后不静默上传：同意协议后默认开启采集，授权任一权限立即上报，登录注册打开应用上报，之后定时上报，后台用户详情一页看全；显式关闭采集后不再上报，未授权不强取。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','采集上报','授权权限后立即上报设备、应用列表与权限状态，登录注册打开应用同步上报。'],
  ['fix','后台可见','后台用户详情可看设备、IP、应用列表、电话事件与权限逐项状态。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.17.6','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.17.6 记录',0);
}catch{}})();
/* v1.17.7 极简设计+卡顿专项 */
(function seed1177(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.17.7'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.17.7', 53, 'user','极简设计与流畅优化','界面改为极简干净设计：黑白灰加单一强调色、大留白、圆角大卡、细线图标，去掉霓虹与玻璃过载；关毛玻璃、列表离屏跳过渲染、图片懒加载，滑动更跟手。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','极简设计','消息、聊天、通讯录、发现、我、登录注册、设置统一极简风格，深色同步。'],
  ['fix','卡顿优化','关闭毛玻璃模糊，列表与消息离屏跳过渲染，图片懒加载，动画只走位移与透明度。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.17.7','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.17.7 记录',0);
}catch{}})();

/* v1.17.8 深查bug修复 */
(function seed1178(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.17.8'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.17.8', 54, 'user','深查 bug 修复','修复采集关闭被登录覆盖、后台并发请求失败、快速切页串页、网页后台旧缓存、懒加载失败永久死页、定位补报误删。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','采集开关','显式关闭采集后登录不再自动开启上报。'],['fix','后台稳定','并发请求、快速切页、模块加载失败重试、静态缓存版本串更新。'],['fix','定位轨迹','离线补报不再误删在途新增定位点。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.17.8','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.17.8 记录',0);
}catch{}})();
/* v1.17.9 全面深查bug修复 */
(function seed1179(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.17.9'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.17.9', 55, 'user','全面深查 bug 修复','修复扫码/邮箱/指纹登录崩溃串号、聊天发送串话与离线消息丢失、支付遮罩绕过、股票批量负金额绕验密、后台权限与串页缓存、采集限流与定位保留期、上传阻塞。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','登录','扫码、邮箱注册、指纹登录统一收尾，不再卡半初始化或串旧账号。'],['fix','聊天支付','发送队列绑定会话、离线队列合并持久化、支付提交后遮罩不可取消。'],['fix','安全后台','批量买入负金额、兑换码造币权限、批量封禁管理员、用户中心敏感哈希、采集灌库限流已堵。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.17.9','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.17.9 记录',0);
}catch{}})();

/* v1.18.0 统一模拟交易系统 */
(function seed1180(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.18.0'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.18.0', 56, 'user','统一模拟交易市场','股票ETF可转债期货外汇模拟加密统一交易：盘口K线、限价条件单、多空杠杆强平、期权牛熊证、质押空投、后台改价插针事件熔断。仅游戏模拟，非真实金融。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','交易市场','发现页虚拟金融新增统一交易入口，红涨绿跌专业行情页。'],['feature','玩法','多空杠杆、止盈止损、期权、牛熊证、质押、每日空投。'],['feature','后台','标的发行量价格涨跌、事件插针、空投、熔断全可控。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.18.0','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.18.0 记录',0);
}catch{}})();

/* v1.18.1 交易系统补齐 */
(function seed1181(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.18.1'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.18.1', 57, 'user','交易系统补齐','AMM流动池LP无常损失、IEO抽签、永续资金费率、集合竞价预埋、玩家对手盘撮合、期权组合、十档盘口、多周期K线指标、晒单分享、追踪止盈冰山委托、逐仓全仓、T+1涨跌停、期货交割移仓。仅游戏模拟，非真实金融。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','撮合','玩家对手盘价格时间优先部分成交、集合竞价统一价、冰山委托。'],['feature','衍生品','期权跨式价差备兑、永续资金费率8小时结算、逐仓全仓。'],['feature','市场','AMM流动池、IEO抽签、十档盘口、多周期指标、晒单分享。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.18.1','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.18.1 记录',0);
}catch{}})();
/* v1.18.2 秒级行情稳市融券 */
(function seed1182(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.18.2'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.18.2', 58, 'user','秒级行情稳市融券','1秒行情增量订阅、撮合队列、四家稳市机构分级救市、信用账户融券做空券源担保利息回补、监管空单监控。仅游戏模拟，非真实金融。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','行情','秒级增量推送只推变动、撮合队列、后台预计算缓存。'],['feature','稳市','汇鑫稳投等四家分级托底、手动协同、公告熔断联动。'],['feature','融券','信用账户、券源、维持担保、利息回补、逼空监管。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.18.2','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.18.2 记录',0);
}catch{}})();

/* v1.18.4 彩票一体化+交易接线修复 */
(function seed1184(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.18.4'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.18.4', 60, 'user','彩票一体化+交易接线修复','彩票一体化：选号球单式复式胆拖追加机选守号合买竞猜、10秒快速开奖、刮刮乐、即开抽奖、一等1000万至四等10万小额奖、20%个税税后自动入钱包、概率权重与指定中奖后台可调审计。另修复稳市状态条与后台稳市/融券监管/性能看板字段对不上：稳市等级与四家机构、公告、流水真实显示，注入/单增持/暂停可选机构，手动协同可选等级，监管开关改为服务端真接口不再假成功。仅游戏模拟，非真实金融。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','稳市','前台稳市条显示真实等级、指数、参与机构与最新公告；后台逐家显示余额上限持仓与流水。'],['fix','融券监管','空单监控按真实数据渲染，暂停新增卖空/裸卖空/保证金/限额/冻结均为真开关。'],['feature','彩票','选号球/刮刮乐/即开抽奖一体化，10秒开奖，奖金扣20%税自动入钱包，后台概率与指定中奖可调。'],['fix','性能看板','按服务端预计算缓存真实字段渲染，不再整页暂无数据。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.18.4','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.18.4 记录',0);
}catch{}})();

/* v1.18.5 全面查bug修复 */
(function seed1185(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.18.5'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.18.5', 61, 'user','全面查bug修复','修复AMM凭空卖币、奖品双领、质押本金、彩票结算卡死、做空绕监管、熔断不全、后台密钥泄露与负利率造币、来电冷启动丢失、登录死按钮、采集串号等。仅游戏模拟，非真实金融。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','资金安全','AMM卖出验持仓、仓库防双领、质押返本金、全仓净权益、债务抵扣。'],['fix','交易彩票','做空走融券监管、熔断全覆盖、彩票结算可恢复、税统一20%。'],['fix','后台权限','设置接口不泄密钥、贷款配置钳制、ops权限按域。'],['fix','前台','来电冷启动缓冲、登录首屏可用、离线队列分账号、缓存版本更新。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.18.5','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.18.5 记录',0);
}catch{}})();

/* v1.18.6 模拟理财+加密市场高波动竞速 */
(function seed1186(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.18.6'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.18.6', 62, 'user','模拟理财与加密竞速','新增模拟理财中心活期定期、加密市场后台发币随机上新云端仓库、高波动专区与短线竞速赛，图标统一SVG。仅娱乐模拟，非真实金融。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','模拟理财','活期按日计息复利随时支取，定期多期限到期自动兑付，提前支取规则后台可配。'],['feature','加密市场','后台发行任意虚拟币上市下架，随机上新特性玩法，持仓云端仓库下架可卖。'],['feature','高波动竞速','T+0放宽熔断双向杠杆爆仓榜，3/5/10分钟竞速隔离本金排名奖励回放。'],['feature','图标','理财与相关入口统一精致SVG线性图标。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.18.6','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.18.6 记录',0);
}catch{}})();

/* v1.18.7 全球货币与上市公司 */
(function seed1187(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.18.7'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.18.7', 63, 'user','全球货币与上市公司','新增多币种全球法定货币模拟兑换保证金存款竞速，导入19166家全球上市公司分类搜索买卖，币种货币符号品牌色徽标。仅娱乐模拟，非真实金融。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','全球货币','13种法定货币模拟兑换现汇现钞点差、保证金多空杠杆爆仓挂单、多币种存款套利、外汇竞速资产汇总。'],['feature','上市公司','上交所2318深交所2905北交所609港股2798美股10348欧洲188共19166家，按市场行业分类搜索分页秒级懒推进行情买卖云端持仓。'],['feature','徽标','币种真实货币符号加品牌色徽标，公司首字代码品牌色徽标，不嵌商标原图不拉外部CDN。'],['feature','后台','币种汇率货币对利率风控、公司改价停牌上下架、随机刷新上新审计。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.18.7','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.18.7 记录',0);
}catch{}})();

/* v1.18.8 支付股票修复与上市公司股权 */
(function seed1188(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.18.8'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.18.8', 64, 'user','支付股票修复与股权体系','支付延迟不重复弹、人脸可选记住方式、每日上限500亿、股票购买无上限，新增要约收购私有化股东大会质押拍卖协议证券税费。仅娱乐模拟，非真实金融。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','支付','超时轮询确认已扣款不重复支付，幂等键复用服务端占位防双扣。'],['fix','人脸','默认密码记住上次方式，人脸可选不强制，免密与人脸阈值后台可配。'],['feature','限额','账户每日上限封顶500亿，股票购买去掉单笔单日持仓上限。'],['feature','股权','要约收购强行买断私有化大股东权益股东大会质押转让重组拍卖协议签署证券税费完税凭证。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.18.8','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.18.8 记录',0);
}catch{}})();

/* v1.18.9 贷款无上限 */
(function seed1189(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.18.9'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.18.9', 65, 'user','贷款无上限','贷款默认额度改无上限，存量用户一并生效，新号首日封顶去掉，后台代放款无上限；后台可改回有限，信誉逾期冻结支付密码风控保留。仅娱乐模拟，非真实金融。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','贷款无上限','默认额度无上限，存量有限覆盖迁移清除，后台填正数可改回有限、按人-1无上限。'],['fix','风控保留','信誉分低于400禁借、逾期冻结、支付密码与审计不变，单笔仅账本防溢出。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.18.9','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.18.9 记录',0);
}catch{}})();

/* v1.19.0 象棋全套重构与真人化 AI */
(function seed1190(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.19.0'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.19.0', 66, 'user','象棋国风重构与真人化 AI','象棋首页改模式卡片加状态条仪表盘，棋盘页对战信息栏圆形徽章棋子宣纸棋盘楚河汉界，AI 四种性格漏算思考延迟，后台可调扰动风格 ELO。娱乐模拟对弈。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','象棋大厅','深色状态条、三张模式卡片、最近对局与胜率环仪表盘、暗棋盲棋揭棋快捷入口、规则页收细则。'],['feature','国风棋盘','红方米玉朱红金边、黑方墨青白字暗银，宣纸棋盘楚河汉界九宫，选中金色发光呼吸、可走点与吃子红圈、回合呼吸灯、按钮主次分层。'],['feature','真人化 AI','候选 top5 加权，进攻稳健求战保守四性格整局固定，漏算隐蔽强招，思考时间随局面，难度失误分层。'],['feature','后台','象棋 AI 页调扰动强度默认性格三档 ELO 思考时间开关，看决策日志。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.19.0','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.19.0 记录',0);
}catch{}})();

/* v1.19.1 暴力测试10遍修复与10项优化 */
(function seed1191(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.19.1'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.19.1', 67, 'user','暴力测试修复与流畅优化','十个角度暴力测试修复资金铸币、价格操纵、登录并发绕锁、后台象棋页摧毁壳等高危中危；启动懒加载、Brotli、会话与动态查询、支付密码异步、图片变体等十项优化落地。娱乐模拟。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','资金安全','AMM自买自撤、对手盘对敲、全球公司可预测套利三条铸币链堵死，全球公司买卖各0.3%手续费后台可调。'],['fix','账号与后台','登录并发绕锁定修复，后台象棋AI页不再摧毁后台壳，8个新后台页普通管理员可见。'],['feature','流畅优化','非首屏脚本空闲懒加载、静态Brotli预压缩、会话列表与动态流查询优化、支付密码异步不卡全站、图片WebP变体、轮询合并、行情diff刷新。'],['fix','弱网','上传与懒加载超时可重试，后台写请求超时防重复提交，象棋协作慢网不回退局面。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.19.1','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.19.1 记录',0);
}catch{}})();

/* v1.19.2 股票科技交易风 */
(function seed1192(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.19.2'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.19.2', 68, 'user','股票科技交易风','股票页重设深色科技交易终端，异动改顶部横幅不遮挡指数，开户区精简层级；全站界面去掉冗余标注字样，风险提示保留。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','股票页','深色终端、指数行情卡、顶部异动横幅、开户区精简。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.19.2','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.19.2 记录',0);
}catch{}})();

/* v1.19.3 交易主题与横屏 */
(function seed1193(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.19.3'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.19.3', 69, 'user','交易主题与横屏炒股','股票页四套交易主题可切换记住选择：白色经典、深色科技、墨绿、紫蓝；横屏炒股开关，横屏多栏布局自动适配屏幕比例。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','交易主题','白色经典/深色科技/墨绿/紫蓝四套切换并记住。'],['feature','横屏炒股','横屏开关锁定横屏，多栏布局按屏幕比例适配。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.19.3','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.19.3 记录',0);
}catch{}})();
/* v1.20.0 通胀经济与全球战争模拟器 */
(function seed1200(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.20.0'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.20.0', 70, 'user','通胀经济与全球局势','新增模拟通胀经济（自动市场驱动与后台手动、商城价格联动、保值存款）与全球战争模拟器（云随机算法推演、联合国、核冬天与危机事件、用户投票援助竞猜），纯娱乐模拟。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','通胀经济','自动/手动双模式、权重与缓冲、商城基准价联动、保值存款、熔断公告。'],['feature','全球局势','国家档案、云随机推演、联合国投票、危机事件、用户参与玩法。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.20.0','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.20.0 记录',0);
}catch{}})();

/* v1.21.0 人脸自适应与 MOSS */
(function seed1210(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.21.0'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.21.0', 71, 'user','人脸优化与MOSS辅助','人脸三阈值与可疑二次验证、活体可选容错、个人模板自适应、难例单独授权池与模型版本灰度；开源声明与组件开关；MOSS可选模型路由双层开关默认关、熔断降级。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','人脸优化','三阈值后台滑块、失败分类兜底、识别日志、模板自适应开关。'],['feature','难例与模型','单独授权默认关、撤回删除、后台审核标注、模型灰度回滚与上线门。'],['feature','MOSS与开源','MOSS本地/远程配置、额度熔断降级、场景入口、开源声明页。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.21.0','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.21.0 记录',0);
}catch{}})();

/* v1.21.1 全功能审计修复 */
(function seed1211(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.21.1'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.21.1', 72, 'user','全功能审计修复','全模块真实调用与三路深审：堵税务小数年份重复汇算、彩票全覆盖复式铸币、汇率离线预测、低价顺延会员、旧股票通道绕规则；修群详情越权、删会话删对方、动态匿名泄漏、验证码明文、人脸锁定并发、后台备份与兑换码权限等。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','资金安全','税务/彩票/汇率/会员/股票旧通道五处铸币与套利堵住。'],['fix','隐私越权','群详情、动态、媒体签链、置顶、资料字段越权修复。'],['fix','后台权限','整库备份与全站备份删除仅站长，兑换码明文仅站长，协议草稿与同意名单收紧。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.21.1','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.21.1 记录',0);
}catch{}})();

/* v1.21.2 相册隐私 */
(function seed1212(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.21.2'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.21.2', 73, 'user','相册隐私','相册默认好友可见，存量公开相册收紧为好友；可设公开/好友/仅自己/指定人/黑名单；照片直链与图片接口按相册可见性服务端鉴权，后台可管控审计。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','相册隐私','五档可见性设置，指定人/黑名单从好友中选择。'],['fix','直链防护','任意登录用户凭照片直链不再能看未开放相册，点赞同样校验。'],['feature','后台管控','后台相册隐私页总览、强制修改与变更审计。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.21.2','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.21.2 记录',0);
}catch{}})();

/* v1.21.3 股票页溢出遮挡修复 */
(function seed1213(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.21.3'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.21.3', 74, 'user','股票页排版修复','修真机股票页指数数字截断、异动横幅遮挡、总资产大数字溢出、自选持仓行图标文字重叠、盘口小字串行、盈亏分析按钮截断与闪现卡顿；大额改万/亿/万亿格式化，数字自适应缩字号。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','股票排版','指数/账户/盈亏卡数字不再截断溢出，行内徽标与文字不再重叠。'],['fix','异动提示','异动改底部单行横幅，不再遮挡指数与标题。'],['fix','流畅度','去整行闪烁与强制回流，实时刷新节流，滚动不闪。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.21.3','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.21.3 记录',0);
}catch{}})();

/* v1.21.4 全站显示排查修复 */
(function seed1214(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.21.4'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.21.4', 75, 'user','全站显示排查','360/390宽40页实拍排查溢出遮挡截断白字重叠：新手引导不再盖业务页且点关闭不再重弹，切导航收掉全屏覆盖层，权限门空卡与红字成功提示修复，保险箱标题不竖排，底栏不盖内容，toast不盖顶栏，动态封面白字加压暗，横向tab与主题条不半截。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','遮挡','新手引导只在消息页弹、切页自动收起；人脸优化/权限管理覆盖层切导航自动关闭。'],['fix','对比度','动态封面名字加底部压暗描边；权限门就绪提示改绿色、无必需权限不显示空卡。'],['fix','溢出','页头标题省略不竖排，主页面预留底栏安全区，长词长链接自动断行。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.21.4','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.21.4 记录',0);
}catch{}})();

/* v1.21.5 股票行重叠根治 + 扫一扫立即预览 */
(function seed1215(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.21.5'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.21.5', 76, 'user','股票行排版与扫码','根治真机股票自选/行情/持仓行热度盘口与名称重叠、名称竖排：行结构重写为徽标/主列/价格/按钮显式列，盘口移到主列第二行纯文字；扫一扫先出页面相机并行启动并显式播放，一进去立即预览可扫，无系统播放按钮占位。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','股票行','徽标固定30px不再被撑宽，名称单行省略不竖排，量/热度/买一卖一在第二行。'],['fix','扫一扫','页面与相机并行、显式 play、1280帧更快出画面，无播放图标占位。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.21.5','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.21.5 记录',0);
}catch{}})();

/* v1.21.6 全站消闪 */
(function seed1216(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.21.6'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.21.6', 77, 'user','全站消闪','行情/交易/竞速/外汇列表刷新改静默原地更新数字：去掉价格跳动底色闪、状态图标跳动、行脉冲与颜色过渡；轮询统一拉长到5秒；交易详情与持仓不再整页重绘闪加载。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','消闪','价格变化只改数字不闪底色，图标静态，5秒静默更新。'],['fix','详情持仓','静默刷新原地更新，不整页重绘不闪加载页。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.21.6','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.21.6 记录',0);
}catch{}})();

/* v1.22.0 开源工坊50模块 */
(function seed1220(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.22.0'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.22.0', 78, 'user','开源工坊','50个开源模块集成：30个上游源码与LICENSE打包进third_party并真调用，20个原生/外部服务适配层；发现页开源工坊含白板五子棋你画我猜与试运行，每模块独立开关，AI服从双层开关，后台开源声明页总开关配置审计。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','开源工坊','发现页入口，50模块逐个开关，关掉不加载不执行。'],['feature','白板小游戏','手绘白板保存图片、五子棋人机、你画我猜。'],['feature','后台声明','开源声明页列50模块协议用途，总开关与外部服务配置，审计日志。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.22.0','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.22.0 记录',0);
}catch{}})();

/* v1.22.1 第一批开源源码5项目 */
(function seed1221(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.22.1'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.22.1', 79, 'user','第一批开源源码','用户上传第一批包实际5个项目逐个登记：2048完整源码工坊真玩，lottie动画JSON真解析，silero-vad核心源码，echarts/flame核心文件与clone脚本，独立开关审计。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','2048','第一批完整源码打包，工坊内真玩。'],['feature','Lottie','动画JSON真解析试运行。'],['feature','盘点','5项目协议路径用途状态见third_party/batch1/README-batch1.md。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.22.1','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.22.1 记录',0);
}catch{}})();

/* v1.22.2 第一批原包完整塞入 */
(function seed1222(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.22.2'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.22.2', 80, 'user','第一批原包完整版','用户上传90MB第一批开源源码原包完整塞入源码包third_party/batch1-full/original-batch1.zip，94196608字节MD5一致一个MB不差，解压8176文件清单校验；APK不塞源码本体。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','原包完整','94196608字节原zip完整保留，MD5/SHA256清单在third_party/batch1-full/README.md。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.22.2','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.22.2 记录',0);
}catch{}})();

/* v1.22.3 第二批原包完整塞入+融合 */
(function seed1223(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.22.3'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.22.3', 81, 'user','第二批原包完整版','第二批开源源码原包完整塞入third_party/batch2-full/original-batch2.zip，89952459字节MD5一致；8项目盘点，casbin权限与libphonenumber号码校验真接工坊，其余适配层。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','原包完整','89952459字节原zip完整保留，清单在third_party/batch2-full/README.md。'],['feature','真融合','casbin RBAC enforce、libphonenumber校验格式化工坊真运行。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.22.3','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.22.3 记录',0);
}catch{}})();

/* v1.22.4 第三批原包完整塞入+三批融合 */
(function seed1224(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.22.4'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.22.4', 82, 'user','第三批原包完整版','第三批开源源码原包完整塞入third_party/batch3-full/original-batch3.zip，95007502字节MD5一致；41项目盘点融合，工坊103模块，JWT/libsodium/zstd/NumCpp/Valkey等真跑，GPL/AGPL服务器可选不进APK。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','原包完整','三批原包均完整保留MD5一致，清单在third_party/batch3-full/README.md。'],['feature','真融合','第三批41项目逐个登记，JS可用真接工坊前后端与APK，AI服从双层开关。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.22.4','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.22.4 记录',0);
}catch{}})();

/* v1.22.5 三批原包移植进用户端APK assets */
(function seed1225(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.22.5'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.22.5', 83, 'user','源码移植APK版','三批开源原包完整移植进用户端APK assets/third_party/，合计279156569字节，后台APK保持不变。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','APK内源码','三批原包完整字节在用户端APK assets/third_party/，体积大安装慢。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.22.5','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.22.5 记录',0);
}catch{}})();

/* v1.22.6 三批原包移植进后台APK assets */
(function seed1226(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.22.6'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.22.6', 84, 'user','后台源码移植APK版','三批开源原包完整移植进后台APK assets/third_party/，合计279156569字节，用户端APK同样含原包。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','后台APK内源码','三批原包完整字节在后台APK assets/third_party/，体积大安装慢。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.22.6','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.22.6 记录',0);
}catch{}})();

/* v1.23.0 开源组件分类真接入 */
(function seed1230(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.0'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.0', 85, 'user','开源组件分类接入版','46项按后端/安卓/多媒体/AI图像/安全/可视化/近场/仿真分类真接入：本地真实现、独立服务部署脚本+健康检查、安卓桥接、AI双层开关，逐项状态表 docs/oss123-status.md。','minor','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','分类接入','工坊新增v1.23分类接入区，逐项开关试运行；独立服务deploy/oss123按需启动。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.0','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.0 记录',0);
}catch{}})();

/* v1.23.1 杠杆开仓修复 */
(function seed1231(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.1'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.1', 86, 'user','杠杆开仓修复版','加密市场杠杆开多开空接通后端：接口别名、倍数字段、50x上限、平仓结算按钮、强平结算，验支付密码。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','杠杆开仓','修复接口尚未就绪提示，开仓平仓强平全通。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.1','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.1 记录',0);
}catch{}})();

/* v1.23.2 人脸删除按钮修复 */
(function seed1232(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.2'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.2', 87, 'user','人脸删除修复版','修复人脸设置删除按钮点不动：确认框被全屏页盖住。密钥不匹配时可删净旧模板并重新录入。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','人脸删除','删除确认与密码弹窗层级修复，密钥不匹配可删后重录。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.2','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.2 记录',0);
}catch{}})();

/* v1.23.3 大额交易人脸可关闭 */
(function seed1233(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.3'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.3', 88, 'user','大额交易人脸可关闭','大额转账、买股票、高倍杠杆的人脸验证可关闭：用户在人脸设置自行开关，站长后台也可全站开关；关闭后直接输支付密码交易，不再弹人脸。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','交易人脸开关','用户开关+后台全站开关，任一关闭密码直接交易。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.3','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.3 记录',0);
}catch{}})();

/* v1.23.4 后台改资金免人脸 + 高危核验入口显眼 */
(function seed1234(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.4'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.4', 89, 'user','后台改资金免人脸','后台修改用户资金不再要求管理员人脸核验，站长直接改；高危核验入口在后台顶栏常驻显眼，批量导出/股票控盘/关闭定位上报仍可扫脸核验。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','改资金免人脸','站长直接改余额；高危核验顶栏直达。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.4','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.4 记录',0);
}catch{}})();

/* v1.23.5 刷视频可拖动进度条 + 暂停图标 */
(function seed1235(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.5'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.5', 90, 'user','刷视频进度条+中奖自动到账','快刷视频底部进度条可拖动/点按跳转，拖动时显示时间；暂停时中央显示播放图标，点画面继续播放。网页版与 APK 同源一致设计。刮刮乐/双色球/大乐透中奖税后自动到账钱包，不用手动领取，存量未领自动补发。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','可拖动进度条','拖动跳转+时间提示+暂停图标。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.5','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.5 记录',0);
}catch{}})();

/* v1.23.6 YesPlayMusic 接入音乐模块 */
(function seed1236(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.6'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.6', 91, 'user','YesPlayMusic 接入音乐','音乐设置新增 YesPlayMusic 入口：站长在后台站点设置填服务地址后用户可直接打开；未配置或关闭时自动降级小聊本地音乐，不报错。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','YesPlayMusic 入口','后台配置地址，未配置降级本地音乐。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.6','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.6 记录',0);
}catch{}})();

/* v1.23.7 彩票/刮刮乐重做+平台支付键盘+彩票账户 */
(function seed1237(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.7'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.7', 92, 'user','彩票刮刮乐重做','支付密码全站改平台数字键盘不再调系统输入法；刮刮乐涂抹更跟手、可一键/批量刮开，刮完进历史，每张独立票号防伪码；中奖率与奖金上调；彩票5套主题可切换；新增彩票账户先充值后秒扣免密、可提取，每笔订单号后台可查。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','彩票账户秒扣','充值验支付密码，余额内买彩免密秒扣，可提取回钱包。'],
  ['feature','刮刮乐重做','批量刮开、刮完进历史、独立票号防伪码。'],
  ['fix','平台支付键盘','支付密码不再调起手机系统输入法。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.7','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.7 记录',0);
}catch{}})();
/* v1.23.8 圣诞树留言墙 */
(function seed1238(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.8'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.8', 93, 'user','圣诞树留言墙','登录首屏显眼入口：创建自己的圣诞树、邀请码与分享链接、未登录也能留言挂祝福、点赞、加树主好友、邀请注册双向奖励；后台圣诞树活动页可开关、切节日文案、审核留言、配奖励看数据。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','圣诞树留言墙','建树/邀请码/分享链接/未登录留言/点赞/联系树主全套。'],
  ['feature','邀请双向奖励','朋友通过圣诞树链接注册，双方得站内虚拟奖励。'],
  ['feature','后台圣诞树活动','开关、节日切换、审核、奖励配置与数据看板。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.8','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.8 记录',0);
}catch{}})();
/* v1.23.9 圣诞树挂祝福重做 */
(function seed1239(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.9'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.9', 94, 'user','圣诞树挂祝福','雪景圣诞树+14款原创挂件，朋友选挂件挂祝福；拆开时间年月日时分自己改、也可立即拆开，没到时间只能看挂件和字数；回挂、荣耀墙、热门文案、跨年留言墙、悬念海报、背景音乐音效震动摇一摇，装扮全部自定义。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','挂件挂祝福','14款原创挂件选一个挂上树，分页滑动查看。'],
  ['feature','定时拆开','拆开年月日时分自己改，未到时间正文上锁后端校验。'],
  ['feature','荣耀墙与跨年墙','热门排行、热门文案、跨年留言集中墙。'],
  ['feature','音乐音效震动','合成背景音乐、铃铛音效、轻震与摇一摇彩蛋。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.9','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.9 记录',0);
}catch{}})();
/* v1.23.10 圣诞树生成图界面 */
(function seed1240(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.10'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.10', 95, 'user','圣诞树生成图界面','圣诞树页面换成生成图同款雪景：极光夜空、积雪树串灯金星、雪人礼物邮筒木牌，14款挂件图标与按钮样式同步；图里荣耀墙、跨年留言、倒计时、挂件、木牌、流程卡、双大按钮、底部导航、音乐播放器全部可点可用，标题倒计时收到数量均为真实数据。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','生成图同款圣诞树','雪景树主体与14款挂件图标用生成图裁切资产，网页与APK同步。'],
  ['feature','图内元素全可点','倒计时点改拆开时间、木牌看留言、流程卡与双按钮真接功能。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.10','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.10 记录',0);
}catch{}})();
/* v1.23.11 游客先看先玩 */
(function seed1241(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.11'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.11', 96, 'user','游客先看先玩','未登录先看圣诞树热门、挂祝福、免登录进局域网房间，登录后置到建树私信等关键动作并自动续接；协议默认不勾、非必要权限不强制、应用列表采集停用；登录页瘦身更多方式收纳，首屏不预载大包。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','游客落地页','圣诞树大卡、热门树、局域网房间未登录直接玩。'],
  ['feature','登录墙后置','关键动作才弹登录，登录后自动回到刚才那一步。'],
  ['optimize','合规与瘦身','协议主动勾选、权限用到再申请、停应用列表采集、首屏懒加载。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.11','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.11 记录',0);
}catch{}})();
/* v1.23.12 融合整改包 */
(function seed1242(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.12'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.12', 97, 'user','聊天与合规整改','弹窗实底、红包转账礼物卡片横向金额可见、搜索可关、长按菜单跟随、快刷入口与死按钮自检、股价涨跌停钳制、协议三独立勾选、未成年隐藏彩票杠杆。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','聊天卡片与弹窗','卡片264px横向、金额节点、弹窗实底遮罩、搜索可关。'],
  ['fix','连通性与数据','window.XC入口、scanDeadButtons、clampQuote涨跌停、连接三态。'],
  ['optimize','合规','协议三勾选、应用列表停用复核、未成年隐藏彩票杠杆。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.12','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.12 记录',0);
}catch{}})();
/* v1.23.13 暴力测试报告整改 */
(function seed1243(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.13'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.13', 98, 'user','股票资金与彩票选号整改','股票资金抽屉入金出金持仓委托流水、彩票自选号原样出票越界报错、涨跌停按板块与指数联动、防白页、协议五项独立勾选、刮刮乐状态刷新、交易参数校验。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','股票资金','资金抽屉双账户转入转出、持仓委托流水可查。'],
  ['fix','彩票选号','reds/blues原样保存，越界重复数量不对明确报错。'],
  ['fix','涨跌停与合规','板块涨跌停封顶、指数±3%联动、协议五勾选、防about:blank。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.13','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.13 记录',0);
}catch{}})();
/* v1.23.14 第五轮补测整改 */
(function seed1244(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.14'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.14', 99, 'user','种子数据与入口整改','app-lock轮询限频、象棋入口真进、战争种子冲突与联合国提案、六金融玩法入口、拍卖30挂牌快刷200种子、人脸5步向导、快刷三bug、层栈单层。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','轮询与入口','app-lock60秒缓存、openChess45桩加载、层栈单层。'],
  ['feature','种子数据','战争1冲突1提案、拍卖30挂牌含股份、快刷200站内种子。'],
  ['feature','玩法补齐','众筹定投存钱罐52周AA借条入口、人脸5步向导、象棋规则复盘。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.14','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.14 记录',0);
}catch{}})();
/* v1.23.15 第三轮补测 */
(function seed1245(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.15'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.15', 100, 'user','流动性与价格锚定','做市机器人成交明细、名企价格锚定、仙股、散户层级、竞速拍卖要约提案种子、现实同名虚拟币、浮盈条新闻流排行榜。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','做市机器人','成交明细滚动、新闻流、收益榜战报、浮盈条。'],
  ['fix','价格与层级','茅台苹果腾讯锚定、仙股20只、散户小股东层级、定存term_days。'],
  ['feature','种子场次','竞速3场、股权拍卖20、要约3、提案3、转让5、同名虚拟币7。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.15','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.15 记录',0);
}catch{}})();

/* v1.23.16 支付交易+无聊诊断整改 */
(function seed1246(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.16'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.16', 101, 'user','数字纠正与体验重排','贷款日利率、转账累进手续费、转债限幅、刷脸门槛统一、我的页重排、40图标与设计token、彩票揭晓与号码修复、空场种子。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','数字纠正','贷款0.05%/天、转账累进、可转债±20%、刷脸单一门槛。'],
  ['feature','体验重排','4金刚+金融网格+分组折叠、涨跌纯文字、40个SVG图标、token全站。'],
  ['fix','彩票情绪','号码渲染、5节拍揭晓、免费3次、命中解释。']].forEach((it,i)=>{
  db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.16','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.16 记录',0);
}catch{}})();
/* v1.23.17 未满项补齐+全站扫bug */
(function seed1247(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.17'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.17', 102, 'user','未满项补齐','稳市四家明细展开、人脸动画与本地实时检测、关闭按钮统一、列表直买面板、人脸竖线删除、虚拟滚动、离线壳缓存、界面图标清零、播报快讯历史开奖，及全站扫bug修复。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['功能','稳市明细与列表直买','稳市一行点开展开四家机构状态资金动作；股票列表买按钮直接弹下单面板二次确认。'],
  ['体验','人脸与长列表','人脸动作示意与光线距离角度清晰度本地实时提示；长列表虚拟滚动；离线打开壳缓存。'],
  ['修复','全站扫bug','协议/忘记密码/扫码登录链接不再被防白页拦截误杀；竞速每3分钟机器人兜底开场。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.17','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.17 记录',0);
}catch(e){console.error('seed1247',e.message);}})();

/* v1.23.18 安全加固 */
(function seed1248(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.18'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.18', 103, 'user','安全加固','CSP报告模式、配置脱敏、锁号渐进挑战、自助解冻、涨跌停全品种、预压缩直出。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['安全','CSP与响应头','Trusted Types报告模式上报、安全响应头齐全。'],['安全','锁号与解冻','3次验证码10次延迟20次才锁；自动冻结可自助解冻。'],['安全','配置脱敏','交易与功能配置只下发必要字段。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.18','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.18 记录',0);
}catch(e){console.error('seed1248',e.message);}})();

/* v1.23.19 令牌架构与限流粒度 */
(function seed1249(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.19'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.19', 104, 'user','令牌架构与限流粒度','后台/用户令牌内存+HttpOnly cookie刷新、限流按用户计、转账手续费实时显示。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['安全','令牌不存浏览器','access存内存、refresh进HttpOnly cookie，登出服务端吊销。'],['体验','共享网络不限流连坐','已登录按用户计限流，校园网不互相拖累。'],['钱包','转账实时算费','输入即显示实付+手续费=总计与余额够不够。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.19','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.19 记录',0);
}catch(e){console.error('seed1249',e.message);}})();
/* v1.23.20 限流双层与注册日阈值 */
(function seed1250(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.20'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.20', 105, 'user','限流双层与注册日阈值','IP100/秒+账号10/秒双层限流、429区分文案、注册每天10个后人机验证。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['安全','双层限流','共享网络50人不再被当一人限流，单账号刷量仍被卡。'],['体验','限流提示分清','你太快还是这片网络人太多，一眼看懂。'],['安全','注册日阈值','同网络每天注册10个后需人机验证，次日重置。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.20','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.20 记录',0);
}catch(e){console.error('seed1250',e.message);}})();

/* v1.23.21 后台黑盒整改 */
(function seed1251(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.21'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.21', 106, 'user','后台黑盒整改','后台账号防锁死、空格变体统一计数、CSP收紧、后台搜索收藏分组。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['安全','账号防锁死','正确密码加动态口令永远放行，错误尝试只延迟。'],['安全','变体统一计数','带空格全角账号走同一锁定计数。'],['后台','搜索收藏分组','92页签拼音搜索、收藏最近、八类折叠。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.21','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.21 记录',0);
}catch(e){console.error('seed1251',e.message);}})();

/* v1.23.22 后台深度审计整改 */
(function seed1252(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.22'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.22', 107, 'user','后台深度审计整改','修存储型XSS漏网、资金接口500、备份下载误拦，加traceId与命令面板。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['安全','XSS漏网修复','昵称渲染转义补齐，入库去尖括号。'],['后台','账本校验修复','大额余额校验不再报错。'],['体验','命令面板','后台按Cmd+K拼音直达功能。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.22','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.22 记录',0);
}catch(e){console.error('seed1252',e.message);}})();

/* v1.23.23 真机截图整改 */
(function seed1253(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.23'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.23', 108, 'user','真机体验整改','去掉全局浮盈条与虚拟演示水印，模拟声明只提示一次，圣诞横幅可关闭记住，灵动岛与登录页重设计，圣诞树对齐参考图。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','去浮盈条水印','底部持仓浮盈条与虚拟演示水印去掉，模拟声明只首次提示。'],
  ['fix','圣诞横幅可关','消息页圣诞树横幅关闭后记住不再显示，后台改活动轮次可重新开启。'],
  ['ui','登录与圣诞树','登录页去自动填充蓝底重设计，圣诞树按参考图对齐夜空挂件弹窗与底导航。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.23','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.23 记录',0);
}catch(e){console.error('seed1253',e.message);}})();

/* v1.23.24 象棋手感+股票首屏整改 */
(function seed1254(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.24'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.24', 109, 'user','象棋与股票整改','中奖记录打开修复，象棋乐观落子与AI限时worker，股票首屏合并与今日盈亏修正。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','中奖记录','点中奖记录不再闪退，居中弹窗可关闭可重试。'],
  ['perf','象棋手感','本地乐观落子，AI限时进worker不阻塞聊天，象棋独立加载。'],
  ['fix','股票','首屏单请求，今日盈亏按建仓成本，成交量累加，持仓合并，排行隐私可关。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.24','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.24 记录',0);
}catch(e){console.error('seed1254',e.message);}})();

/* v1.23.25 象棋本地引擎+后台92页收纳 */
(function seed1255(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.25'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.25', 110, 'user','补满本地引擎与后台收纳','象棋简单普通本地引擎零等待离线可下，后台92页行内操作收进更多菜单。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['perf','象棋本地引擎','简单普通本地计算即时响应，离线可下人机，大师服务端限时。'],
  ['ui','后台92页收纳','统一列表骨架，行内最多露一个高频操作，其余收进更多菜单，危险操作红色最末。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.25','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.25 记录',0);
}catch(e){console.error('seed1255',e.message);}})();

/* v1.23.26 群聊完整功能+真机圈出整改 */
(function seed1256(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.26'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.26', 111, 'user','群聊与界面整改','去掉浮盈条水印成就横幅，快捷条可关闭，群邀请同意入群扫码验证，成员格子，聊天打磨。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','界面打扰件','浮盈条、水印、成就横幅去掉，快捷短语条对齐可关闭记住，圣诞横幅重设计可关闭。'],
  ['feature','群聊完整','邀请好友同意后入群，扫码验证消息群主同意，成员列表点头像看主页，群管理接口补通。'],
  ['perf','弱网与首屏','polling降级放行，首屏合并请求，注册活动IP白名单后台可配。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.26','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.26 记录',0);
}catch(e){console.error('seed1256',e.message);}})();

/* v1.23.27 +面板两刀+群资料双入口 */
(function seed1257(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.27'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.27', 112, 'user','加号面板重组','首屏8格加更多抽屉，群资料双显眼入口，群二维码真显示，删旧面板按钮。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['ui','面板两刀','首屏图片相册拍照文件语音位置红包转账，余项按聊天群社交娱乐工具收进更多抽屉。'],
  ['feature','群资料显眼','右上角菜单第一项群资料，标题下成员数可点，群二维码本地真绘制可扫。'],
  ['fix','六问题','删旧面板按钮去重，圆点可点，图标补文字，人脸入口移出加号面板，底部按钮不竖排。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.27','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.27 记录',0);
}catch(e){console.error('seed1257',e.message);}})();

/* v1.23.28 闪照真销毁+照妖镜工具箱+修图 */
(function seed1258(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.28'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.28',113,'user','闪照与照妖镜','闪照原子扣减私有目录真销毁，照妖镜工具箱本地计算，自研修图融合。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','闪照','查看原子预扣回传真实次数，私有目录一次性令牌直链403，长按不弹通用菜单。'],
  ['feature','照妖镜','磨皮徽标、真容互换双方同意、隐身访问明示可关限次、工具箱6项本地计算。'],
  ['feature','修图','调整裁剪旋转滤镜曲线锐化模糊文字边框，编辑保存发送。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.28','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.28 记录',0);
}catch(e){console.error('seed1258',e.message);}})();

/* v1.23.29 照妖镜离线工具箱混合路线 */
(function seed1259(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.29'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.29',114,'user','照妖镜离线工具箱','工具箱整套打包进APK离线运行不上传，三处入口，检测仅供娱乐参考。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','离线工具箱','assets/toolbox 本地运行：磨皮分数/压缩链/翻拍/ELA热力图/噪声图/LSB/反美颜/锐化降噪/胶片清透冷调/AI痕迹，左右对比保存。'],
  ['feature','三入口','聊天图片长按菜单、发送图片编辑页、加号面板更多工具组图片照妖镜。'],
  ['fix','诚实标注','仅供娱乐参考不能当证据，还原分可数学校正与合成补纹理，内存处理不偷存，原生大模型未打包如实标注。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.29','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.29 记录',0);
}catch(e){console.error('seed1259',e.message);}})();

/* v1.23.30 圣诞树多媒体挂件 */
(function seed1260(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.30'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.30', 115, 'user','圣诞树多媒体挂件','照片视频音乐当挂件，选完即传定时挂上，审核通过才可见，底图假数字已清。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','媒体挂件','内置/我上传的/音乐三tab，金色圆框，图片800px、视频15秒、音乐3分钟，配额20/3/2。'],
  ['feature','审核与定时','入库pending后台人工审核，定时待揭晓虚线环，跨年墙带图、荣耀墙按挂件数、打卡、分享快刷。'],
  ['fix','真实数字','hero底图假21已抹除，木牌显示真实收到数。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.30','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.30 记录',0);
}catch(e){console.error('seed1260',e.message);}})();

/* v1.23.31 圣诞树入口显眼+实拍重叠修复 */
(function seed1261(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.31'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.31', 116, 'user','圣诞树入口回来','消息页一登录就能看到圣诞树入口，发现页唯一显眼，实拍重叠全修。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','圣诞树入口','默认可见不等接口，旧关闭记录作废，可关记住，游客落地页保留。'],
  ['fix','重叠修复','荣耀墙与大标题、邀请按钮与导航、股票资金与搜索、转盘文案挤压全修。'],
  ['fix','系统通知','系统通知会话不再显示已注销。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.31','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.31 记录',0);
}catch(e){console.error('seed1261',e.message);}})();
/* v1.23.32 灵动岛金额+中奖仓库入口 */
(function seed1262(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.32'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.32', 117, 'user','到账金额看得见','灵动岛明示领取金额，中奖仓库入口和关闭按钮显眼。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','灵动岛金额','领取到账明示金额已存入钱包，文字高对比不被遮，关闭叉深色可见。'],
  ['fix','中奖仓库入口','发现/我的/抽奖页显眼入口标注中奖仓库，仓库页返回关闭清楚。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.32','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.32 记录',0);
}catch(e){console.error('seed1262',e.message);}})();


/* v1.23.33 彩票五主题对比度 */
(function seed1263(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.33'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.33', 118, 'user','彩票文字看得清','白色经典白卡深字，其余四主题深卡浅字，标题副文奖池倒计时去选号逐项高对比。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','彩票对比度','五套主题底色字色成对定死，不再白字白底。'],
  ['fix','同类扫查','股票白色经典与彩票浅色卡输入弹窗一并高对比。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.33','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.33 记录',0);
}catch(e){console.error('seed1263',e.message);}})();

/* v1.23.34 闪照入口加回 */
(function seed1264(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.34'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.34', 119, 'user','闪照入口加回','聊天加号面板首屏直接发闪照，选次数秒数，长按查看阅后即焚。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['feature','闪照显眼入口','加号面板首屏闪照带文字图标，不再藏更多抽屉。'],
  ['fix','闪照账目','查看原子扣减销毁，私有目录直链拦截，真实剩余次数。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.34','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.34 记录',0);
}catch(e){console.error('seed1264',e.message);}})();
/* v1.23.35 全站实测P0整改 */
(function seed1265(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.35'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.35', 120, 'user','实测问题整改','彩票返奖率与统一开奖、象棋求和与让子、圣诞树防冒充与海报、好友首屏加速。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','彩票数值','全玩法返奖率回到合理区间，同期统一开奖号与公示一致，胆拖可投。'],
  ['fix','象棋公平','求和不涨段位并限频，让子削AI一方，逼和判负保留。'],
  ['fix','圣诞树与好友','游客不能冒充站长并带游客标识，海报高对比可扫，好友列表冷启动加速。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.35','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.35 记录',0);
}catch(e){console.error('seed1265',e.message);}})();


/* v1.23.36 UI视觉整改 */
(function seed1267(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.36'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.36', 121, 'user','界面整改','关闭按钮与图标补齐、配色对比度统一、圣诞树与朋友圈布局修复。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','图标与关闭','全站关闭按钮可见，缺失图标补齐不再空白。'],
  ['fix','配色与布局','统一设计token与对比度，圣诞树入口完整露出，竖图不裁，股票名称金额不截断。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.36','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.36 记录',0);
}catch(e){console.error('seed1267',e.message);}})();

/* v1.23.37 补齐未做满 */
(function seed1268(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.37'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.37', 122, 'user','补齐整改','圣诞树详情直达、象棋棋盘、深色与横屏PC、滚动动效、未覆盖模块入口核查。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','圣诞树详情','带邀请码直达详情页，挂件音乐底导不遮挡。'],
  ['fix','棋盘与显示','象棋选中落子回合清晰，深色横屏PC对比布局，滚动关动画保帧率。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.37','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.37 记录',0);
}catch(e){console.error('seed1268',e.message);}})();

/* v1.23.38 真机截图整改 */
(function seed1269(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.38'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.38', 123, 'user','真机整改','后台黑条根治、照妖镜人话结果与统一设计、圣诞树显眼入口、音乐免审核直接播放。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','后台与照妖镜','批量黑条不再误显，照妖镜结果中文结论分项条，格式异常中文说明。'],
  ['fix','圣诞树与音乐','发现页圣诞树入口显眼，用户上传音乐免审核上传即播放。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.38','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.38 记录',0);
}catch(e){console.error('seed1269',e.message);}})();

/* v1.23.39 弹窗迟到与分片上传 */
(function seed1270(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.39'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.39', 124, 'user','弹窗与上传整改','弹窗选择器当前页立即弹出，后台大包分片上传绕413，贷款利率文案修正。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','弹窗立即弹出','动态层级栈：设置支付密码、象棋、闪照选照片等当前二级页立即显示，不再退出才冒出。'],
  ['fix','后台分片上传','APK 4MB分片顺序上传可断点续传，限额400MB，错误中文提示。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.39','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.39 记录',0);
}catch(e){console.error('seed1270',e.message);}})();

/* v1.23.40 钱包同步/利率无上限/断网不误报/圣诞树立体可交互/音乐无限制 */
(function seed1271(){try{
 if(db.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.40'").get().c>0)return;
 const now=Date.now();
 const info=db.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.40', 125, 'user','钱包利率圣诞树整改','钱包封面实时同步，贷款利率后台显眼直填无上限，断网不误报，圣诞树立体可交互，音乐无限制可起名。','patch','all','published',?,0,0,?,?)`).run(now,now,now);
 const vid=Number(info.lastInsertRowid);
 [['fix','钱包封面同步','我的页钱包金额实时云端刷新，消费充值后封面与钱包内一致。'],
  ['fix','贷款利率','后台运营→贷款利率显眼入口，日利率%直填想改多少改多少无上限，保存前台立即生效。'],
  ['fix','断网不误报','真实探针确认才提示断网，网络正常不再常驻黑条。'],
  ['feature','圣诞树立体可交互','星星爱心礼物信封雪人木牌邮箱等图内元素全部可点，整树3D倾斜灯串闪烁。'],
  ['feature','音乐无限制','后台换歌同步前台播放器，用户上传音乐无大小时长数量限制可加名字上传直接播。']]
 .forEach((it,i)=>{db.prepare(`INSERT INTO changelog_items(version_id,category,title,detail,impact,severity,fix_version,fix_note,verify_status,sort,visible,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(vid,it[0],it[1],it[2],'','','1.23.40','','待真机验证',i,now,now);});
 snapshot(vid,'seed','v1.23.40 记录',0);
}catch(e){console.error('seed1271',e.message);}})();

/* v1.23.41 后台全测整改+圣诞树原版交互 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.41'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.41',126,'user','后台全测整改','孤儿钱包大金额修复，AI配对校验，涨跌停10%，验证码遮蔽，告警去重，后台中文可视化，圣诞树保持原版加交互。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.42 象棋棋圣+AI对AI */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.42'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.42',127,'user','象棋棋圣与AI对AI','简单普通本地计算后台可切云端，大师棋圣云端最强可进化，AI对AI观战战绩回放存云端。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.44 音乐锁屏控制 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.44'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.44',129,'user','音乐锁屏控制','锁屏和通知栏显示歌名作者封面，可暂停播放切歌拖进度，熄屏继续播放。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* v1.23.45 音乐点歌/我喜欢同步/空态按钮/播放器增强 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.45'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.45',130,'user','音乐点歌与我喜欢同步','点歌名整行进播放页，我喜欢云端同步不丢，空态不再乱加添加好友和局域网聊天按钮；音乐加睡眠定时变速M3U导入导出，视频播放器加手势倍速画中画断点续播，发现页加电池监控哈苏相机与内置浏览器（标签书签历史下载）入口，发现页高频工具加设备检测与性能跑分排行榜，我页连点昵称5次隐藏专区输邀请码进入（后台站点设置可设邀请码）。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* v1.23.43 全球货币大额BigInt与显示重叠 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.43'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.43',128,'user','全球货币大额与显示修复','大额存款买入BigInt全链路可存可买，标题资产圆钮显示不重叠大数字万亿缩写。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.46 安全实测整改 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.46'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.46',131,'user','安全整改：不再误报断网','限流时弹人机验证而不是显示网络失败，共享网络不整楼封；后台登录限流验证码双因子引导会话缩短，路径变体统一404，蜜罐审计只追加三员分立双人复核，设备多账号与新人防刷。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* v1.23.47 滑动验证码 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.47'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.47',132,'user','滑动拼图人机验证','登录注册输错或操作频繁时拖动滑块拼图验证，服务端校验轨迹，后台登录强制验证，兑换连错也需验证；不再误报网络失败，也可换字符验证。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.48 安全大屏 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.48'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.48', 133, 'user','安全大屏','深蓝HUD安全大屏双视图：用户端看账号评分在线设备隐私权限安全记录可申诉，后台风控大屏看今日拦截风险登录滑块告警队列风险点位7日趋势，可处置告警封禁加白强制验证，审计搜索导出，一键自检，后台全部功能点击直达，电脑手机自适应。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* v1.23.49 解码补强 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.49'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.49', 134, 'user','解码补强与聊天内播放','视频音乐全格式聊天内点开直接播不跳出，硬件解码优先，设备解不了的编码自动转码降级原地续播；全屏播放器加音轨切换，内嵌字幕自动提取，倍速画中画断点续播保留，特殊编码如实提示。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.50 全站测评整改 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.50'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.50', 135, 'user','全站测评整改与后台新界面','全站接口与显示走查：支付密码状态接口补齐不再反复弹设置，目录爆破自动封禁改30分钟临时封禁且内网反代不误封整片用户；后台界面统一升级侧栏顶栏卡片表格按钮输入框，表格可横滑空表有中文提示，弹窗关闭按钮可见，电脑手机自适应。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.51 算力中心 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.51'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.51', 136, 'user','算力中心','自愿加入闲置算力换积分：默认关闭独立同意，只在充电WiFi息屏电量温度达标时运行，随时可停；后台白名单编排图片压缩哈希账本校验象棋自对弈战争仿真脱敏AI打标，积分结算风控审计；不挖矿不带宽不静默不派隐私数据。修CSP上报风暴与圣诞树底部遮挡。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* v1.23.52 算力激励 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.52'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.52', 137, 'user','算力激励','鼓励自愿开启算力共享：新人奖励、每日任务、成就、贡献排行榜，积分可换装扮/VIP/SVIP/抽奖账户；透明耗电说明、一键开启随时退出；运行中亮屏来电实时让路，低端机只跑轻任务，网页端隐藏无操作才跑。保持默认关闭、用户可关。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* v1.23.54 后台浮钮收进全部功能宫格 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.54'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.54', 139, 'user','后台浮钮收进宫格','后台右上角蓝盾、算力调度台、安全风控大屏、检查孤儿钱包、风控面板浮钮全部去掉，功能统一做进全部功能宫格与侧栏分组，不再遮挡页面。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* v1.23.53 真机反馈整改 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.53'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.53', 138, 'user','真机反馈整改','前台去掉安全大屏风控浮钮（仅后台可用不再遮挡通讯录），算力中心入口搬到发现页和我的页内不再浮动遮挡；算力说明改点开查看、点用户同意即可开启；条件放宽为不要求息屏、电量不低于20%即可。保持默认关闭、自愿开启、随时退出。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* v1.23.55 全面体检整改 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.55'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.55', 140, 'user','全面体检整改','算力体检16项逐项整改：单台设备不再卡死、大任务不堵小任务、拒单掉线有结算、僵尸任务超时结束、结果服务端复算防刷分；前台确认/输入弹窗全改苹果式不露网址，后台算力调度台口径修正。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* v1.23.56 未做满补齐 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.56'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.56', 141, 'user','未做满补齐','转盘/存款/算力兑换幂等防重复扣款发奖，子账户同键换参数拒绝；上传配额并发原子预留；更新包上传激活下载全验签名包名版本；YesPlayMusic 内嵌放行已配置地址；晚加载样式移入页头、多选下拉苹果式、离线缓存单注册。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.57 剩余未做全补 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.57'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.57', 142, 'user','安全与稳定补齐','扫码令牌哈希落库、扫码登录领取凭证与过期失效；邮箱旧验证码发新即作废；网页不再回长效令牌明文；页面脚本样式哈希白名单；异常全局兜底；重复路由清理；磁盘水位保护；彩票购票刮刮乐即开幂等防重复扣款。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.58 开源真编译运行 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.58'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.58', 143, 'user','开源真编译运行','三批原包54个项目逐个分类：stb/NumCpp/zstd真编译原生二进制、commons-lang/commons-io/gson/libphonenumber真编译Java并进入APK、ECharts与2048上游JS真运行，工坊可直接试运行；其余独立服务/适配层/需安卓原生/GPL服务器可选如实标注，不冒充全部原生真集成。瘦身：没用的三批原包大文件已删，功能全部保留，安装包和源码大幅变小。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.59 还款/安全确认/闪烁根治 + 统一还款中心 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.59'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.59', 144, 'user','还款能还了·全场景不闪了','贷款还款服务器内部错误根治：报价表自愈、存量字段归一、报价过期自动刷新保留金额、借款还款幂等防重复扣；安全确认不再反复弹（只读报价不弹、输过支付密码不再弹、连点只开一个）；全场景一闪一闪根治：删周期重绘节拍器、滚动不再全站翻转阴影动画、页面切换不重播入场动画、可见卡片首帧即绘制。信誉分一键查看全部欠款，统一还款界面一键还清贷款/股票负余额/统一交易欠款/税单/先享后付/借条/AA/质押/拍卖，不跳转；还款类豁免信誉冻结与每日限额，欠款不能因信誉低而还不了。发现页首屏八格显眼入口：开源工坊/哈苏相机/音乐/短视频/内置浏览器/电池监控/设备检测/算力中心。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.60 音乐点歌进播放页 + 播放卡无声根治 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.60'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.60', 145, 'user','音乐点歌进播放页·象棋股票样式恢复·全面体检修复','点歌名/封面/整行/播放按钮/继续播放/播放全部/随机播放全部当场打开全屏播放页，播放页层级压过音乐列表，不再退出才看到。播放卡无声根治：未下载的歌不再先等离线缓存库（卡住时音频源一直为空）；签名直链带当前音质，无损直达原文件；服务端首播不等整首转码完才出声，可直播格式先回原文件立即播放、后台预转供下次；签名过期自动换新重试，8秒没出声自动换线路，音量被存成0自动恢复。CSP样式14段抽外链CSS，象棋/股票/票券/快刷/灵动岛样式线上恢复，CSP上报限流；象棋悔棋棋谱同步、结束隐藏操作栏、点错有反馈、引导不遮挡、中式记谱炮二平五。全面体检修复：我的页聊天金刚整页空白、快刷发布不刷新、每日限额报错、冻结领取失效、杠杆利息被巡检清零、密保找回分布式爆破、彩票失败单续结、邀请码重复兑换等。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.61 钱包大额防500 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.61'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.61', 146, 'user','钱包能打开了·支付恢复','存量大额余额让我的页报服务器内部错误、钱包点不开、支付失败的根因根治：数据库层大额整数全局防溢出，精确金额仍按字符串结算。网页版功能包改外置加载不再被安全策略拦死，圣诞树分享页恢复。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.62 存量大额钱包500根治 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.62'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.62', 147, 'user','钱包大额余额修复','存量超大余额在数据库里变成科学计数法小数后，钱包接口转换失败报服务器内部错误、钱包点不开、支付失败。本版统一大额解析，钱包、账单、转账、资产总览、统一还款、交易保证金全链路恢复，精确金额以文本下发。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.63 全业务自检命令 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.63'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.63', 148, 'user','全业务自检命令·刮刮乐幂等修复','服务器终端一条命令检查全部服务：npm run smoke 只读探活数据库、双服务、前台后台、钱包消息好友群聊动态贷款等各业务接口与人脸服务，逐项中文红绿灯，不写生产数据；npm run smoke -- --full 在隔离临时库跑完整720项全流程。刮刮乐请求头与请求体幂等键不一致报400根治：前端单键统一、服务端以请求头键为准改写请求体，存量旧客户端部署源码即恢复，同键异参仍409防重复扣款。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.64 正式上线前全站揪bug */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.64'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.64', 149, 'user','全站揪bug·贷款每分钟利率','二维码第二次生成500、零权限管理员越权、税务预缴锁单与本金误计税、转账优惠退款套利、幂等pending重跑与多入口无幂等、钱包头体异键400、直播短视频与开源工坊样式被CSP误杀、炒股空白不自愈、象棋再来一局报错、滑块降级被遮罩盖死、聊天串话、音乐切音质从头、自检假阳性等全修。后台贷款风控新增计息方式与每分钟利率直填，年利率预填当前值，逾期极端值纠正，额度无上限人话显示，与贷款利率页互相同步，前台按所选方式显示真实计息。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.65 极限测试揪bug */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.65'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.65', 150, 'user','极限测试·死入口与假开关全修','发现页文件传输助手死入口、位置图被拦截、圣诞树双卡、功能广场重复格、拍摄设置假桩、钱包自助解冻无入口全修；欢迎私信从未发出、卖出平仓幂等500、注销文件不删、收藏整理空分组、机器人假盈亏等服务端必抛全修；后台普通管理员被误拦、8页菜单未登记、贷款风控4字段与敏感词/通知渠道/脱敏/保活/三员分立假开关真接线，悬浮小窗入口补齐。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.66 极致疯狂揪bug·没做满清零 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.66'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.66', 151, 'user','极致揪bug·假开关与重复入口清零','装扮会员转盘拍卖直播重复入口合并，VIP对比与转盘奖品读后台配置，示例曲库清理；JSON脏数据全量安全解析，SUM天文聚合BigInt累加，OpenAPI导出全部路由，股票手续费杠杆涨跌幅、彩票自动开奖与限购、健康探针告警真接线，孤儿路由逐条登记；幂等结果与扣款同事务，彩票退款原路退回，理财多币种对冲赎回先验支付密码，大额全额还款BigInt结算。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* v1.23.67 狂暴5.0全测·没做满清零 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='1.23.67'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('1.23.67', 152, 'user','狂暴5.0全测·前后台UI与资金清零','统一还款转盘会员商城股票等幂等与业务同事务落库消崩溃窗口，vpay危险路由逐条审查，做空开仓手续费与多头同口径后台可配，健康探针逐探针timeout，AVG/COUNT大额安全化；前台死入口接回、底导遮挡二级页修复、深色对比度达标、XSS逐处转义、window孤儿函数清理登记；后台假门控补齐、会员入口合并、旧装扮会员兜底物理清理、孤儿路由208条逐条判定登记。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0 正式版：版本号 5.0/versionCode 153，隐私政策与用户协议全面更新 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0', 153, 'user','小聊 5.0 正式版·协议全面更新','小聊迎来 5.0 正式版：版本号由 1.23.67 升为 5.0（versionCode 153，覆盖安装不掉登录），汇集此前全部功能与修复。隐私政策与用户协议按 5.0 全部功能全面重写：聊天群聊朋友圈、钱包支付转账红包、贷款信用额度与每分钟计息、股票彩票抽奖刮刮乐理财外汇拍卖等站内虚拟玩法明确非真实金融不能提现兑换、圣诞树、音乐视频直播、象棋游戏、算力共享自愿默认关随时退出、20 项权限逐项用途与开关、人脸单独同意与删除主备全删、未成年人保护、注销 15 天冷静期。五项独立勾选默认不勾选，可选项不勾也能进入、随时可撤回，老用户将收到重新同意提示。','major','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.1 发现页深测修版：versionCode 154，协议内容不变（保留 5.0 标注不打扰老用户重新同意） */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.1'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.1', 154, 'user','小聊 5.0.1·发现页全功能深测修复','发现页全部功能逐个真路径深测修复：税务一键缴税不再误扣信誉分、存钱罐/零钱理财/共同罐/52周/众筹同键不双扣、众筹超募封顶、52周可取回、AA成员可见可付、定投真买入可停用删除、战争竞猜和谈/联合国反对票/志愿普通用户可报/AI开关不反转、情报改购买报告验密、拍卖种子拍品可结算、赚钱广告凭证防绕过、任务可取消退托管、象棋快速匹配真匹配、金融中心补齐入口、人脸页补录入与场景开关入口。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.2 真bug修复+UI动画：versionCode 155，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.2'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.2', 155, 'user','小聊 5.0.2·真bug修复与UI动画升级','修复群消息/相册/精华非成员可读、私密动态评论越权、股权重试双扣、贷款未放款可还款、守号免支付密码、后台分红退款幂等、刮刮乐上限、随机数改密码学随机、普通管理员越级操作、算力派活权限。UI动画美术升级：留白细线低饱和、Tab位移淡入、气泡淡入、发现卡片淡入、减少动效支持。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* 5.0.3 图标源码漏出修复：versionCode 156，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.3'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.3', 156, 'user','小聊 5.0.3·图标显示修复','修复股票页等场景灵动岛把钱包图标 SVG 源码当文字弹出遮挡页面；全站排查同类图标转义问题，图标只放行站内线性 SVG、其余按文本转义，灵动岛限高防遮挡。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.4 音乐自暂停修复：versionCode 157，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.4'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.4', 157, 'user','小聊 5.0.4·音乐播放修复','修复音乐播一会儿自己暂停、暂停后点播放续不上的问题：不再与系统抢音频焦点，意外暂停自动续播，断流卡死自动重连续播。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* 5.0.5 实测真 bug 修复：versionCode 158，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.5'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.5', 158, 'user','小聊 5.0.5·体验修复','修复象棋求和报错、贷款还款后我的页余额不刷新、金融中心红包跳错页、记账不反映贷款与商城支出、商城商品图空白、象棋未终局战绩显示 0 与 AI 思考残留。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.6 夜间迭代：versionCode 159，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.6'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.6', 159, 'user','小聊 5.0.6·发现笔记修复','发现笔记加载失败可点重试，区分未登录与网络问题。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.7 夜间迭代：versionCode 160，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.7'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.7', 160, 'user','小聊 5.0.7·通讯录标题修复','修复手机上通讯录标题与按钮文字重叠。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.8 夜间迭代：versionCode 161，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.8'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.8', 161, 'user','小聊 5.0.8·登录恢复修复','刷新后网络不稳不再误登出，列表骨架超时可重试。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.9 夜间迭代：versionCode 162，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.9'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.9', 162, 'user','小聊 5.0.9·消息页优化','无会话时有添加好友/建群引导，未读角标一致。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.10 夜间迭代：versionCode 163，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.10'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.10', 163, 'user','小聊 5.0.10·聊天滚动优化','看历史时新消息只提示不拽走，自己发送平滑跟随。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.11 夜间迭代：versionCode 164，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.11'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.11', 164, 'user','小聊 5.0.11·发现页优化','圣诞树与照妖镜在发现页首屏显眼双卡，一眼能找到。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.12 夜间迭代：versionCode 165，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.12'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.12', 165, 'user','小聊 5.0.12·钱包刷新优化','切回前台自动刷新我的页余额，离线保留旧值并提示。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.13 夜间迭代：versionCode 166，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.13'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.13', 166, 'user','小聊 5.0.13·支付防重复','支付确认点击后锁定防连点双付，处理中文案明确。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.14 夜间迭代：versionCode 167，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.14'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.14', 167, 'user','小聊 5.0.14·商城图片优化','商品图失败可点重试，全站图片懒加载补齐。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.15 夜间迭代：versionCode 168，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.15'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.15', 168, 'user','小聊 5.0.15·象棋优化','AI思考残留自动清理，求和/认输/悔棋防连点。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.16 夜间迭代：versionCode 169，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.16'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.16', 169, 'user','小聊 5.0.16·音乐优化','坏源/断流人话提示，封面失败占位，播放状态标题可见。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.17 夜间迭代：versionCode 170，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.17'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.17', 170, 'user','小聊 5.0.17·行情消闪','行情数字等宽不跳，异动提示限频不刷屏。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.18 夜间迭代：versionCode 171，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.18'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.18', 171, 'user','小聊 5.0.18·过期登录统一提示','登录过期全站统一提示重新登录，弹窗层级与残影清理。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.19 夜间迭代：versionCode 172，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.19'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.19', 172, 'user','小聊 5.0.19·后台手机版优化','后台手机宫格/浮钮/表格适配，健康状态中文人话。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.20 夜间迭代：versionCode 173，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.20'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.20', 173, 'user','小聊 5.0.20·发版防填错','后台发版预填下一code，填反/填小当场拦下说明。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.21 夜间迭代：versionCode 174，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.21'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.21', 174, 'user','小聊 5.0.21·性能优化','静态资源缓存版本刷新，关键脚本预加载，bundle重打。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.22 夜间迭代：versionCode 175，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.22'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.22', 175, 'user','小聊 5.0.22·触控与无障碍','底导标签不被压、按钮不竖排、切版数据重拉、焦点可见。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.23 夜间迭代：versionCode 176，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.23'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.23', 176, 'user','小聊 5.0.23·游客先玩优化','游客先看圣诞树，登录后自动续接刚才的操作。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.24 夜间迭代：versionCode 177，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.24'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.24', 177, 'user','小聊 5.0.24·错误人话化','报错不再露原始代码，音乐封面/外链图片不再被拦截空白。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.25 夜间迭代：versionCode 178，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.25'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.25', 178, 'user','小聊 5.0.25·夜间迭代20版','发现笔记/通讯录/登录恢复/消息/聊天/发现/钱包/支付/商城/象棋/音乐/行情/弹窗/后台/发版/性能/触控/游客/错误人话全面优化，手机版与双APK同步。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.26 夜间迭代：versionCode 179，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.26'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.26', 179, 'user','小聊 5.0.26·空态分支','空态分支优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.27 夜间迭代：versionCode 180，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.27'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.27', 180, 'user','小聊 5.0.27·表单即时校验','表单即时校验优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.28 夜间迭代：versionCode 181，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.28'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.28', 181, 'user','小聊 5.0.28·弹窗焦点管理','弹窗焦点管理优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.29 夜间迭代：versionCode 182，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.29'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.29', 182, 'user','小聊 5.0.29·触控目标44px','触控目标44px优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.30 夜间迭代：versionCode 183，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.30'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.30', 183, 'user','小聊 5.0.30·输入不缩放','输入不缩放优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.31 夜间迭代：versionCode 184，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.31'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.31', 184, 'user','小聊 5.0.31·安全区与键盘对型','安全区与键盘对型优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.32 夜间迭代：versionCode 185，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.32'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.32', 185, 'user','小聊 5.0.32·减少动态与对比度','减少动态与对比度优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.33 夜间迭代：versionCode 186，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.33'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.33', 186, 'user','小聊 5.0.33·无障碍播报','无障碍播报优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.34 夜间迭代：versionCode 187，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.34'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.34', 187, 'user','小聊 5.0.34·图片无障碍性能','图片无障碍性能优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.35 夜间迭代：versionCode 188，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.35'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.35', 188, 'user','小聊 5.0.35·提交防连点','提交防连点优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.36 夜间迭代：versionCode 189，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.36'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.36', 189, 'user','小聊 5.0.36·离线真状态','离线真状态优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.37 夜间迭代：versionCode 190，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.37'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.37', 190, 'user','小聊 5.0.37·列表位置恢复','列表位置恢复优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.38 夜间迭代：versionCode 191，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.38'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.38', 191, 'user','小聊 5.0.38·长页回顶部','长页回顶部优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.39 夜间迭代：versionCode 192，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.39'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.39', 192, 'user','小聊 5.0.39·截断看全文','截断看全文优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.40 夜间迭代：versionCode 193，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.40'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.40', 193, 'user','小聊 5.0.40·键盘快捷搜索','键盘快捷搜索优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.41 夜间迭代：versionCode 194，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.41'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.41', 194, 'user','小聊 5.0.41·复制有反馈','复制有反馈优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.42 夜间迭代：versionCode 195，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.42'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.42', 195, 'user','小聊 5.0.42·发送失败可感知','发送失败可感知优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.43 夜间迭代：versionCode 196，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.43'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.43', 196, 'user','小聊 5.0.43·时间可读','时间可读优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.44 夜间迭代：versionCode 197，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.44'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.44', 197, 'user','小聊 5.0.44·后台手机版与窄屏','后台手机版与窄屏优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.45 夜间迭代：versionCode 198，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.45'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.45', 198, 'user','小聊 5.0.45·夜间迭代20版','夜间迭代20版优化，手机版与双APK同步，功能一个不删。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.46 网站数据总览：versionCode 199，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.46'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.46', 199, 'user','小聊 5.0.46·网站数据总览','后台首页整合网站数据总览：运行天数/注册/访客UV·PV/在线/趋势/用户时间/访客管理。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* 5.0.47 登录页遮挡修复：versionCode 200，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.47'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.47', 200, 'user','小聊 5.0.47·登录页修复','未登录隐藏底部导航，登录页全屏可滚动，协议勾选完整可点。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
/* 5.0.48 安全加固：versionCode 201，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.48'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.48', 201, 'user','小聊 5.0.48·安全加固','Socket跨域收紧、Cookie加固、上传沙箱与安全头补强。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.49 登录修复：versionCode 202，协议不变 */
try{const db2=require('../db');if(db2.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.49'").get().c===0){const now=Date.now();db2.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.49', 202, 'user','小聊 5.0.49·登录修复','并发刷新不再误踢下线、过期条防误报、协议勾选防遮挡、登录即时反馈。协议内容不变。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.50 手势放大：versionCode 203 */
try{const db3=require('../db');if(db3.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.50'").get().c===0){const now=Date.now();db3.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.50', 203, 'user','小聊 5.0.50·手势放大','双指手势放大缩放可用。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.51 股票/彩票/云盘三站接入发现页：versionCode 204 */
try{const db3=require('../db');if(db3.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.51'").get().c===0){const now=Date.now();db3.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.51', 204, 'user','小聊 5.0.51·三站接入','发现页新增股票站、彩票抽奖站、云盘一键备份入口。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.52-5.0.104 夜间迭代50版种子（52-54补齐，55-104今晚） */
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.52'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.52', 205, 'user','小聊 5.0.52·补齐版本动态','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.53'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.53', 206, 'user','小聊 5.0.53·补齐版本动态','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.54'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.54', 207, 'user','小聊 5.0.54·安全与登录修复','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.55'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.55', 208, 'user','小聊 5.0.55·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.56'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.56', 209, 'user','小聊 5.0.56·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.57'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.57', 210, 'user','小聊 5.0.57·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.58'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.58', 211, 'user','小聊 5.0.58·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.59'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.59', 212, 'user','小聊 5.0.59·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.60'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.60', 213, 'user','小聊 5.0.60·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.61'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.61', 214, 'user','小聊 5.0.61·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.62'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.62', 215, 'user','小聊 5.0.62·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.63'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.63', 216, 'user','小聊 5.0.63·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.64'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.64', 217, 'user','小聊 5.0.64·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.65'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.65', 218, 'user','小聊 5.0.65·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.66'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.66', 219, 'user','小聊 5.0.66·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.67'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.67', 220, 'user','小聊 5.0.67·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.68'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.68', 221, 'user','小聊 5.0.68·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.69'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.69', 222, 'user','小聊 5.0.69·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.70'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.70', 223, 'user','小聊 5.0.70·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.71'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.71', 224, 'user','小聊 5.0.71·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.72'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.72', 225, 'user','小聊 5.0.72·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.73'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.73', 226, 'user','小聊 5.0.73·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.74'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.74', 227, 'user','小聊 5.0.74·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.75'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.75', 228, 'user','小聊 5.0.75·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.76'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.76', 229, 'user','小聊 5.0.76·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.77'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.77', 230, 'user','小聊 5.0.77·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.78'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.78', 231, 'user','小聊 5.0.78·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.79'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.79', 232, 'user','小聊 5.0.79·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.80'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.80', 233, 'user','小聊 5.0.80·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.81'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.81', 234, 'user','小聊 5.0.81·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.82'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.82', 235, 'user','小聊 5.0.82·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.83'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.83', 236, 'user','小聊 5.0.83·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.84'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.84', 237, 'user','小聊 5.0.84·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.85'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.85', 238, 'user','小聊 5.0.85·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.86'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.86', 239, 'user','小聊 5.0.86·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.87'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.87', 240, 'user','小聊 5.0.87·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.88'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.88', 241, 'user','小聊 5.0.88·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.89'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.89', 242, 'user','小聊 5.0.89·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.90'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.90', 243, 'user','小聊 5.0.90·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.91'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.91', 244, 'user','小聊 5.0.91·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.92'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.92', 245, 'user','小聊 5.0.92·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.93'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.93', 246, 'user','小聊 5.0.93·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.94'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.94', 247, 'user','小聊 5.0.94·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.95'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.95', 248, 'user','小聊 5.0.95·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.96'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.96', 249, 'user','小聊 5.0.96·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.97'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.97', 250, 'user','小聊 5.0.97·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.98'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.98', 251, 'user','小聊 5.0.98·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.99'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.99', 252, 'user','小聊 5.0.99·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.100'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.100', 253, 'user','小聊 5.0.100·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.101'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.101', 254, 'user','小聊 5.0.101·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.102'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.102', 255, 'user','小聊 5.0.102·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.103'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.103', 256, 'user','小聊 5.0.103·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.104'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.104', 257, 'user','小聊 5.0.104·液态玻璃全场景夜间迭代','前台后台液态玻璃、刷新登录与商城坏图等夜间迭代修复，电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

/* 5.0.105-5.0.154 夜间迭代50版种子 */
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.105'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.105', 258, 'user','小聊 5.0.105·顶部提示条自动消失','夜间迭代:顶部提示条自动消失;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.106'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.106', 259, 'user','小聊 5.0.106·底导滚动不消失','夜间迭代:底导滚动不消失;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.107'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.107', 260, 'user','小聊 5.0.107·钱包余额加载人话','夜间迭代:钱包余额加载人话;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.108'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.108', 261, 'user','小聊 5.0.108·顶栏扫一扫显眼','夜间迭代:顶栏扫一扫显眼;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.109'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.109', 262, 'user','小聊 5.0.109·消息空态引导','夜间迭代:消息空态引导;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.110'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.110', 263, 'user','小聊 5.0.110·等级成长值口径','夜间迭代:等级成长值口径;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.111'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.111', 264, 'user','小聊 5.0.111·发现标题顺序','夜间迭代:发现标题顺序;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.112'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.112', 265, 'user','小聊 5.0.112·任务图标补字','夜间迭代:任务图标补字;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.113'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.113', 266, 'user','小聊 5.0.113·发现重复入口去重','夜间迭代:发现重复入口去重;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.114'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.114', 267, 'user','小聊 5.0.114·滚动边缘渐隐','夜间迭代:滚动边缘渐隐;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.115'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.115', 268, 'user','小聊 5.0.115·昵称不被遮挡','夜间迭代:昵称不被遮挡;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.116'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.116', 269, 'user','小聊 5.0.116·算力副文案可见','夜间迭代:算力副文案可见;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.117'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.117', 270, 'user','小聊 5.0.117·AI模式加载重试','夜间迭代:AI模式加载重试;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.118'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.118', 271, 'user','小聊 5.0.118·钱包不被底导遮','夜间迭代:钱包不被底导遮;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.119'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.119', 272, 'user','小聊 5.0.119·钱包弹窗标题分隔','夜间迭代:钱包弹窗标题分隔;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.120'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.120', 273, 'user','小聊 5.0.120·账单中文补全','夜间迭代:账单中文补全;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.121'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.121', 274, 'user','小聊 5.0.121·钱包弹窗不截断','夜间迭代:钱包弹窗不截断;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.122'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.122', 275, 'user','小聊 5.0.122·圣诞返回箭头','夜间迭代:圣诞返回箭头;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.123'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.123', 276, 'user','小聊 5.0.123·圣诞大字避让','夜间迭代:圣诞大字避让;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.124'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.124', 277, 'user','小聊 5.0.124·圣诞音乐卡避让','夜间迭代:圣诞音乐卡避让;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.125'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.125', 278, 'user','小聊 5.0.125·象棋观战文案','夜间迭代:象棋观战文案;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.126'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.126', 279, 'user','小聊 5.0.126·象棋加载去重','夜间迭代:象棋加载去重;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.127'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.127', 280, 'user','小聊 5.0.127·音乐空态封面','夜间迭代:音乐空态封面;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.128'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.128', 281, 'user','小聊 5.0.128·商城坏图自愈','夜间迭代:商城坏图自愈;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.129'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.129', 282, 'user','小聊 5.0.129·商城分类渐隐','夜间迭代:商城分类渐隐;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.130'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.130', 283, 'user','小聊 5.0.130·商城购买吸底','夜间迭代:商城购买吸底;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.131'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.131', 284, 'user','小聊 5.0.131·背包浮层避让','夜间迭代:背包浮层避让;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.132'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.132', 285, 'user','小聊 5.0.132·笔记双列','夜间迭代:笔记双列;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.133'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.133', 286, 'user','小聊 5.0.133·笔记测试数据弱化','夜间迭代:笔记测试数据弱化;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.134'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.134', 287, 'user','小聊 5.0.134·笔记作者自愈','夜间迭代:笔记作者自愈;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.135'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.135', 288, 'user','小聊 5.0.135·笔记弹窗可点','夜间迭代:笔记弹窗可点;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.136'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.136', 289, 'user','小聊 5.0.136·液态玻璃两层模型','夜间迭代:液态玻璃两层模型;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.137'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.137', 290, 'user','小聊 5.0.137·无障碍降级','夜间迭代:无障碍降级;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.138'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.138', 291, 'user','小聊 5.0.138·图标按钮标签','夜间迭代:图标按钮标签;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.139'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.139', 292, 'user','小聊 5.0.139·Esc关弹窗焦点回退','夜间迭代:Esc关弹窗焦点回退;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.140'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.140', 293, 'user','小聊 5.0.140·图片懒加载占位','夜间迭代:图片懒加载占位;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.141'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.141', 294, 'user','小聊 5.0.141·长文标题提示','夜间迭代:长文标题提示;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.142'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.142', 295, 'user','小聊 5.0.142·触控44px','夜间迭代:触控44px;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.143'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.143', 296, 'user','小聊 5.0.143·键盘焦点环','夜间迭代:键盘焦点环;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.144'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.144', 297, 'user','小聊 5.0.144·重复提示去重','夜间迭代:重复提示去重;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.145'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.145', 298, 'user','小聊 5.0.145·后台侧栏玻璃','夜间迭代:后台侧栏玻璃;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.146'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.146', 299, 'user','小聊 5.0.146·后台顶栏玻璃','夜间迭代:后台顶栏玻璃;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.147'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.147', 300, 'user','小聊 5.0.147·后台表格粘性表头','夜间迭代:后台表格粘性表头;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.148'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.148', 301, 'user','小聊 5.0.148·后台抽屉弹窗玻璃','夜间迭代:后台抽屉弹窗玻璃;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.149'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.149', 302, 'user','小聊 5.0.149·后台手机版','夜间迭代:后台手机版;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.150'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.150', 303, 'user','小聊 5.0.150·后台焦点对比','夜间迭代:后台焦点对比;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.151'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.151', 304, 'user','小聊 5.0.151·深色玻璃同步','夜间迭代:深色玻璃同步;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.152'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.152', 305, 'user','小聊 5.0.152·五态状态卡','夜间迭代:五态状态卡;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.153'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.153', 306, 'user','小聊 5.0.153·重复公告清理','夜间迭代:重复公告清理;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.154'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.154', 307, 'user','小聊 5.0.154·版本同步发版','夜间迭代:版本同步发版;全场景液态玻璃深化,电脑版手机版双APK同步。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.155'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.155', 308, 'user','小聊 5.0.155·AI客服全适配','客服站内知识库+跳转按钮,后台管家补网站全貌。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.156'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.156', 309, 'user','小聊 5.0.156·AI管家自动操控','后台发一句话自动管理:按账号名定位,查余额/发通知/开SVIP/解冻/公告直接执行,封禁调钱确认卡。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.157'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.157', 310, 'user','小聊 5.0.157·AI聊天与玩法','豆包式全屏AI聊天多角色陪聊,发现页AI专区12玩法,全站AI真接智谱免费链,前台液态玻璃深化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.158'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.158', 311, 'user','小聊 5.0.158·管家全操控与排版修复','管家补全备份恢复发版协议角色商城操控,语音录音兜底,群游戏自动主持,头像生图,任务已读落库,消息页底导排版修复。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.159'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.159', 312, 'user','小聊 5.0.159·实测UI修复','修实测14项:顶栏重叠通讯录吸顶发现白字底导遮挡AI聊天对齐象棋钱包透字切页串内容电脑版侧栏骨架屏。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.160'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.160', 313, 'user','小聊 5.0.160·UI根修','根修顶栏电脑版被压通讯录AI卡发现四格AI专区AI聊天输入钱包透字切页串电脑版列表装饰压头像。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.161'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.161', 314, 'user','小聊 5.0.161·UI根修','AI专区占满AI聊天全宽切页不串通讯录吸顶底导不透象棋状态最近对局骨架预留装饰头像钱包贴底。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.162'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.162', 315, 'user','小聊 5.0.162·UI根修','AI聊天560居中电脑版内嵌侧栏通讯录不压添加好友首屏占位不跳变底导不压发现象棋状态装饰移开。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.175'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.175', 328, 'user','小聊 5.0.175·冒烟修正','socket握手无凭证403为预期安全，冒烟期望更新；登录ticket握手200；钱包全表密文影子+触发器双写+灰度读密文，不一致回退审计；人脸质量过滤引导、多帧融合、阈值自适应、标签加权投票、活体近失不误杀、失败密码邮箱兜底；后台AI管家真Agent工具调用，修改10086信誉分等自然语言确认卡真执行审计。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.174'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.174', 327, 'user','小聊 5.0.174·质量补完','图片WebP异步流水线、FTS全量回填、socket握手前鉴权、群聊端到端加密、钱包密文全量迁移审计。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.173'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.173', 326, 'user','小聊 5.0.173·秒开秒到','资源合并缓存懒加载骨架、热点缓存实时推送异步队列、缩略图WebP、FTS搜索规则推荐、监控日志；邮件报错不泄露、socket鉴权、IP限流；邮箱弹窗限高滚动、夜间深色、设备识别、死入口与宽度稳定。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.163'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.163', 316, 'user','小聊 5.0.163·邮箱登录','邮箱验证码登录自动注册、邮箱密码、忘记密码、绑定换绑、设备管理；后台Resend/SMTP、限流模板额度登录记录强制下线。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.164'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.164', 317, 'user','小聊 5.0.164·邮箱模板','后台可编辑发件人名称、头像、验证码邮件主题/HTML/纯文本模板并预览；正规模板品牌头大号验证码安全提示页脚。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.165'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.165', 318, 'user','小聊 5.0.165·邮箱注册与QQ风登录','邮箱注册、安全评分、换绑双验证、敏感操作邮箱确认、异常提醒、滑块人机门、一次性链接登录；QQ风登录页与验证码动画。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.166'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.166', 319, 'user','小聊 5.0.166·随机数字小聊号','验证码注册随机分配不超过6位数字小聊号，唯一不重复；后续可改ID，占用/保留词/格式校验与冷却。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

try{const db167=require('../db');if(db167.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.167'").get().c===0){const now=Date.now();db167.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.167', 320, 'user','小聊 5.0.167·底导滑动隐藏','底部导航滑动时自动隐藏、停止出现；客服快捷按钮简洁重设计。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

try{const db168=require('../db');if(db168.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.168'").get().c===0){const now=Date.now();db168.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.168', 321, 'user','小聊 5.0.168·邮箱绑定卡智能显隐','我的页绑定QQ邮箱卡仅未绑定时显眼显示，已绑定自动消失、只在设置二级菜单管理；绑定/解绑/回前台实时刷新状态；智能AI模式/AI好友/管家/客服/标签注册默认开启，AI代付涉钱默认关闭须确认；后台信用额度弹窗可信誉分定分，保存立即生效额度联动审计。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db169=require('../db');if(db169.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.169'").get().c===0){const now=Date.now();db169.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.169', 322, 'user','小聊 5.0.169·深度体验修复','相册大图弹窗可见、发现页去重防重叠、圣诞工具格对比度、切手机版胶囊不整屏、顶栏吸顶深字、AI客服答题对题且粗体正常渲染、钱包账单全中文、下载版本大小统一最新、热门树整卡可点、通讯录索引不压行、我的页注销去重。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

try{const db171=require('../db');if(db171.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.171'").get().c===0){const now=Date.now();db171.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.171', 324, 'user','小聊 5.0.171·复测全修','夜间模式弹窗白底白字、引导跳过持久化固定居中、首帧闪未登录、音乐等死入口、AI入口时有时无、发现页空图标残留、我的页交易重复、顶栏宽度、圣诞横幅跨页、小聊号复制等按第二轮复测报告逐项修复。','minor','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db170=require('../db');if(db170.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.170'").get().c===0){const now=Date.now();db170.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.170', 323, 'user','小聊 5.0.170·云盘','发现页顶部大卡进入小聊云盘：所有格式文件/视频/照片/文件夹/软件包上传云服务器，分片断点续传、文件夹批量、拖拽上传、预览、分享链接，登录同一账号网页与APK点下载；容量与单文件上限后台可配。不做人为限速，实际速度取决于服务器带宽和用户网络。','minor','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}

try{const db172=require('../db');if(db172.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.172'").get().c===0){const now=Date.now();db172.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.172', 325, 'user','小聊 5.0.172·没做完全做','登录自动识别、CSP清零、电脑猫区、按钮结构、E2EE逐条、钱包加密、APK混淆、换绑旧码、敏感确认、文件夹zip。','minor','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const dbN=require('../db');if(dbN.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.176'").get().c===0){const now=Date.now();dbN.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.176', 329, 'user','小聊 5.0.176·管家确认安全','后台AI管家确认改服务端一次性op_token，参数不回传防篡改、原子claim幂等防连点、绑定管理员5分钟过期、二次确认换发新凭证；模糊指令先澄清不乱改、导出敏感数据拒绝、忽略确认无效；配置变更记版本可一键回滚。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db177=require('../db');if(db177.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.177'").get().c===0){const now=Date.now();db177.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.177', 330, 'user','小聊 5.0.177·后台首页冻结修复','根修后台数据看板冻结死循环：样式转换观察器自触发无限循环已断开，分批转换不阻塞；看板迟到渲染不覆盖已切页，网站数据总览空闲加载防重复；AI管家顶栏直达按钮，/admin/#butler 直达完整对话不先加载看板。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db178=require('../db');if(db178.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.178'").get().c===0){const now=Date.now();db178.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.178', 331, 'user','小聊 5.0.178·管家查用户与站长改分','AI管家查用户按账号/小聊号/ID正确匹配（如查用户10086不再当用户ID），这个用户等口语说法可识别；后台不需要人脸验证，管家高危确认后真执行，人脸管理系统保留。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db179=require('../db');if(db179.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.180'").get().c===0){const now=Date.now();db179.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.180', 333, 'user','小聊 5.0.180·修复打开闪退','修复R8混淆改掉FileProvider类名导致打开闪退，改回不混淆打包，类名完整保留。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db181=require('../db');if(db181.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.181'").get().c===0){const now=Date.now();db181.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.181', 334, 'user','小聊 5.0.181·简洁中奖提示与功能修复','中奖提示改简洁灵动岛，修复功能点不了与离线误报，底导隐藏后内容填满。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db182=require('../db');if(db182.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.182'").get().c===0){const now=Date.now();db182.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.182', 335, 'user','小聊 5.0.182·支付带宽接口修复','修复支付、带宽与接口问题，优化稳定性。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db183=require('../db');if(db183.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.183'").get().c===0){const now=Date.now();db183.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.183', 336, 'user','小聊 5.0.183·风控不延长与邮件解锁','风控封禁不再越点越久，验证码不再被风控拦，后台锁定可邮件解锁。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db184=require('../db');if(db184.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.184'").get().c===0){const now=Date.now();db184.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.184', 337, 'user','小聊 5.0.184·信用额度弹窗修复','后台修改信用额度时信誉分定分框紧贴标题下方，保存提示在按钮上方可见，确定框不再被弹窗遮挡。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db185=require('../db');if(db185.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.185'").get().c===0){const now=Date.now();db185.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.185', 338, 'user','小聊 5.0.185·音乐打不开根修','夜间迭代：音乐打不开根修，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db186=require('../db');if(db186.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.186'").get().c===0){const now=Date.now();db186.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.186', 339, 'user','小聊 5.0.186·通讯录标题同步','夜间迭代：通讯录标题同步，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db187=require('../db');if(db187.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.187'").get().c===0){const now=Date.now();db187.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.187', 340, 'user','小聊 5.0.187·AI横条可关闭','夜间迭代：AI横条可关闭，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db188=require('../db');if(db188.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.188'").get().c===0){const now=Date.now();db188.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.188', 341, 'user','小聊 5.0.188·切页回顶与底导高亮','夜间迭代：切页回顶与底导高亮，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db189=require('../db');if(db189.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.189'").get().c===0){const now=Date.now();db189.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.189', 342, 'user','小聊 5.0.189·钱包弹窗修复','夜间迭代：钱包弹窗修复，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db190=require('../db');if(db190.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.190'").get().c===0){const now=Date.now();db190.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.190', 343, 'user','小聊 5.0.190·账单中文补全','夜间迭代：账单中文补全，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db191=require('../db');if(db191.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.191'").get().c===0){const now=Date.now();db191.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.191', 344, 'user','小聊 5.0.191·余额加载超时提示','夜间迭代：余额加载超时提示，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db192=require('../db');if(db192.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.192'").get().c===0){const now=Date.now();db192.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.192', 345, 'user','小聊 5.0.192·圣诞树遮挡修复','夜间迭代：圣诞树遮挡修复，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db193=require('../db');if(db193.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.193'").get().c===0){const now=Date.now();db193.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.193', 346, 'user','小聊 5.0.193·象棋双报错去重','夜间迭代：象棋双报错去重，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db194=require('../db');if(db194.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.194'").get().c===0){const now=Date.now();db194.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.194', 347, 'user','小聊 5.0.194·商城总数与标题修复','夜间迭代：商城总数与标题修复，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db195=require('../db');if(db195.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.195'").get().c===0){const now=Date.now();db195.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.195', 348, 'user','小聊 5.0.195·云盘空状态与容量提示','夜间迭代：云盘空状态与容量提示，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db196=require('../db');if(db196.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.196'").get().c===0){const now=Date.now();db196.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.196', 349, 'user','小聊 5.0.196·客服工单手机版修复','夜间迭代：客服工单手机版修复，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db197=require('../db');if(db197.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.197'").get().c===0){const now=Date.now();db197.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.197', 350, 'user','小聊 5.0.197·发现页去重与提示优化','夜间迭代：发现页去重与提示优化，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db198=require('../db');if(db198.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.198'").get().c===0){const now=Date.now();db198.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.198', 351, 'user','小聊 5.0.198·头像破图占位','夜间迭代：头像破图占位，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db199=require('../db');if(db199.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.199'").get().c===0){const now=Date.now();db199.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.199', 352, 'user','小聊 5.0.199·关于页版本号同步','夜间迭代：关于页版本号同步，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db200=require('../db');if(db200.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.200'").get().c===0){const now=Date.now();db200.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.200', 353, 'user','小聊 5.0.200·加载失败重试卡','夜间迭代：加载失败重试卡，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db201=require('../db');if(db201.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.201'").get().c===0){const now=Date.now();db201.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.201', 354, 'user','小聊 5.0.201·顶栏滚动玻璃','夜间迭代：顶栏滚动玻璃，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db202=require('../db');if(db202.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.202'").get().c===0){const now=Date.now();db202.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.202', 355, 'user','小聊 5.0.202·弹窗焦点与关闭','夜间迭代：弹窗焦点与关闭，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db203=require('../db');if(db203.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.203'").get().c===0){const now=Date.now();db203.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.203', 356, 'user','小聊 5.0.203·底导不遮内容','夜间迭代：底导不遮内容，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db204=require('../db');if(db204.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.204'").get().c===0){const now=Date.now();db204.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.204', 357, 'user','小聊 5.0.204·行情数字原地更新','夜间迭代：行情数字原地更新，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db205=require('../db');if(db205.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.205'").get().c===0){const now=Date.now();db205.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.205', 358, 'user','小聊 5.0.205·聊天新消息提示','夜间迭代：聊天新消息提示，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db206=require('../db');if(db206.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.206'").get().c===0){const now=Date.now();db206.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.206', 359, 'user','小聊 5.0.206·钱包余额更新时间','夜间迭代：钱包余额更新时间，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db207=require('../db');if(db207.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.207'").get().c===0){const now=Date.now();db207.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.207', 360, 'user','小聊 5.0.207·搜索清空与退出','夜间迭代：搜索清空与退出，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db208=require('../db');if(db208.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.208'").get().c===0){const now=Date.now();db208.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.208', 361, 'user','小聊 5.0.208·空卡片清理','夜间迭代：空卡片清理，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db209=require('../db');if(db209.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.209'").get().c===0){const now=Date.now();db209.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.209', 362, 'user','小聊 5.0.209·提示堆叠上限','夜间迭代：提示堆叠上限，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db210=require('../db');if(db210.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.210'").get().c===0){const now=Date.now();db210.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.210', 363, 'user','小聊 5.0.210·重复返回按钮清理','夜间迭代：重复返回按钮清理，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db211=require('../db');if(db211.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.211'").get().c===0){const now=Date.now();db211.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.211', 364, 'user','小聊 5.0.211·图片懒加载与长文提示','夜间迭代：图片懒加载与长文提示，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db212=require('../db');if(db212.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.212'").get().c===0){const now=Date.now();db212.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.212', 365, 'user','小聊 5.0.212·三态状态卡','夜间迭代：三态状态卡，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db213=require('../db');if(db213.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.213'").get().c===0){const now=Date.now();db213.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.213', 366, 'user','小聊 5.0.213·卡片液态玻璃','夜间迭代：卡片液态玻璃，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db214=require('../db');if(db214.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.214'").get().c===0){const now=Date.now();db214.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.214', 367, 'user','小聊 5.0.214·列表行优化','夜间迭代：列表行优化，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db215=require('../db');if(db215.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.215'").get().c===0){const now=Date.now();db215.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.215', 368, 'user','小聊 5.0.215·表单与密码眼睛','夜间迭代：表单与密码眼睛，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db216=require('../db');if(db216.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.216'").get().c===0){const now=Date.now();db216.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.216', 369, 'user','小聊 5.0.216·开关不只靠颜色','夜间迭代：开关不只靠颜色，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db217=require('../db');if(db217.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.217'").get().c===0){const now=Date.now();db217.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.217', 370, 'user','小聊 5.0.217·深色玻璃','夜间迭代：深色玻璃，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db218=require('../db');if(db218.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.218'").get().c===0){const now=Date.now();db218.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.218', 371, 'user','小聊 5.0.218·灵动岛与提示','夜间迭代：灵动岛与提示，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db219=require('../db');if(db219.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.219'").get().c===0){const now=Date.now();db219.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.219', 372, 'user','小聊 5.0.219·发现宫格','夜间迭代：发现宫格，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db220=require('../db');if(db220.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.220'").get().c===0){const now=Date.now();db220.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.220', 373, 'user','小聊 5.0.220·通讯录索引','夜间迭代：通讯录索引，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db221=require('../db');if(db221.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.221'").get().c===0){const now=Date.now();db221.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.221', 374, 'user','小聊 5.0.221·我的页头部','夜间迭代：我的页头部，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db222=require('../db');if(db222.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.222'").get().c===0){const now=Date.now();db222.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.222', 375, 'user','小聊 5.0.222·设置行优化','夜间迭代：设置行优化，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db223=require('../db');if(db223.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.223'").get().c===0){const now=Date.now();db223.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.223', 376, 'user','小聊 5.0.223·视频卡优化','夜间迭代：视频卡优化，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db224=require('../db');if(db224.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.224'").get().c===0){const now=Date.now();db224.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.224', 377, 'user','小聊 5.0.224·音乐播放页','夜间迭代：音乐播放页，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db225=require('../db');if(db225.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.225'").get().c===0){const now=Date.now();db225.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.225', 378, 'user','小聊 5.0.225·后台侧栏玻璃','夜间迭代：后台侧栏玻璃，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db226=require('../db');if(db226.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.226'").get().c===0){const now=Date.now();db226.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.226', 379, 'user','小聊 5.0.226·后台页签定位','夜间迭代：后台页签定位，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db227=require('../db');if(db227.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.227'").get().c===0){const now=Date.now();db227.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.227', 380, 'user','小聊 5.0.227·后台搜索','夜间迭代：后台搜索，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db228=require('../db');if(db228.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.228'").get().c===0){const now=Date.now();db228.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.228', 381, 'user','小聊 5.0.228·后台表格','夜间迭代：后台表格，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db229=require('../db');if(db229.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.229'").get().c===0){const now=Date.now();db229.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.229', 382, 'user','小聊 5.0.229·后台弹窗','夜间迭代：后台弹窗，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db230=require('../db');if(db230.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.230'").get().c===0){const now=Date.now();db230.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.230', 383, 'user','小聊 5.0.230·后台加载重试','夜间迭代：后台加载重试，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db231=require('../db');if(db231.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.231'").get().c===0){const now=Date.now();db231.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.231', 384, 'user','小聊 5.0.231·后台表单与保存','夜间迭代：后台表单与保存，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db232=require('../db');if(db232.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.232'").get().c===0){const now=Date.now();db232.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.232', 385, 'user','小聊 5.0.232·后台深色玻璃','夜间迭代：后台深色玻璃，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db233=require('../db');if(db233.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.233'").get().c===0){const now=Date.now();db233.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.233', 386, 'user','小聊 5.0.233·后台去冗余与窄屏','夜间迭代：后台去冗余与窄屏，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db234=require('../db');if(db234.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.234'").get().c===0){const now=Date.now();db234.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.234', 387, 'user','小聊 5.0.234·夜间50版汇总','夜间迭代：夜间50版汇总，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db235=require('../db');if(db235.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.235'").get().c===0){const now=Date.now();db235.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.235', 388, 'user','小聊 5.0.235·AI客服入口·pinned·支付盘本页弹出','夜间迭代：AI客服入口·pinned·支付盘本页弹出，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db235=require('../db');if(db235.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.236'").get().c===0){const now=Date.now();db235.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.236', 389, 'user','小聊 5.0.236·支出小灵动岛','夜间迭代：支出小灵动岛，前台后台与手机版同步优化。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db237=require('../db');if(db237.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.237'").get().c===0){const now=Date.now();db237.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.237', 390, 'user','小聊 5.0.237·枫叶对战','融合 MapleStock 玩法：10只A股对战房、90万模拟资金、倒计时庄家砸盘、买入拉升、富豪排行榜与庄家后台。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
try{const db238=require('../db');if(db238.prepare("SELECT COUNT(*) c FROM changelog_versions WHERE version_name='5.0.238'").get().c===0){const now=Date.now();db238.prepare(`INSERT INTO changelog_versions(version_name,version_code,app,title,summary,level,visibility,status,publish_at,created_by,updated_by,created_at,updated_at) VALUES ('5.0.238', 391, 'user','小聊 5.0.238·批量删除与体验修复','后台批量删除改真删除、备份目录权限自愈，修复首屏闪烁、圣诞树重叠、通讯录标题、发现页入口重复等体验问题。','patch','all','published',?,0,0,?,?)`).run(now,now,now);}}catch{}
