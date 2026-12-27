/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.8.0) 双吉祥物（奶喵 naimiao / 蓝豆 landou）站点配置。
   - 存储：复用现有 site_settings + 配置中心版本记录（utils/config.setSetting，可回滚），
     键 mascot_default / mascot_allow_switch / mascot_decor_enabled，不新造存储。
   - GET /api/mascot/config：公开可读（与版本/协议等公开配置同口径，未登录的登录页
     也要能拿到默认吉祥物），故挂在 extras 全局鉴权之前。无配置时返回默认值。
   - GET/PUT /api/admin/mascot/config：adminAuth（aud=xiaochat-admin，普通用户令牌
     一律拒绝）+ siteset 细粒度权限（站长恒放行，hasPerm 内含 owner 判定）；
     枚举/类型严格校验，写操作记 admin_logs 审计 + 配置中心版本。 */
const express = require('express');
const cfg = require('../utils/config');
const { adminAuth, hasPerm, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const db = require('../db');

const MASCOTS = ['naimiao', 'landou'];
const DEFAULTS = { defaultMascot: 'naimiao', allowSwitch: true, decorEnabled: true };
const KEYS = {
  defaultMascot: 'mascot_default',
  allowSwitch: 'mascot_allow_switch',
  decorEnabled: 'mascot_decor_enabled',
};

function readConfig() {
  const d = cfg.getSetting(KEYS.defaultMascot);
  const sw = cfg.getSetting(KEYS.allowSwitch);
  const dc = cfg.getSetting(KEYS.decorEnabled);
  return {
    // 存量/手改的非法值一律回落默认，不把脏数据下发给前端
    defaultMascot: MASCOTS.includes(d) ? d : DEFAULTS.defaultMascot,
    allowSwitch: sw == null ? DEFAULTS.allowSwitch : sw !== '0',
    decorEnabled: dc == null ? DEFAULTS.decorEnabled : dc !== '0',
  };
}
/* 顶层字段 + data 双写：前端可直接读顶层，后台 afetch 解包 data，两边口径都通 */
const ok = (res, config) => res.json({ code: 0, msg: '操作成功', data: config, ...config });
const fail = (res, status, msg) => res.status(status).json({ code: status, msg });

/* ---------------- 用户侧：公开配置 ---------------- */
const router = express.Router();
router.get('/config', (req, res) => ok(res, readConfig()));

/* ---------------- 后台：读写配置 ---------------- */
const adminRouter = express.Router();
adminRouter.use(adminAuth);
adminRouter.use((req, res, next) => {
  if (!hasPerm(req.admin, 'siteset')) {
    return res.status(403).json({ code: 403, msg: permDeniedMsg('siteset'), perm: 'siteset' });
  }
  next();
});

adminRouter.get('/config', (req, res) => ok(res, readConfig()));

function parseBool(v) {
  if (typeof v === 'boolean') return v;
  if (v === 1 || v === '1') return true;
  if (v === 0 || v === '0') return false;
  return undefined; // 非法类型
}

adminRouter.put('/config', (req, res) => {
  const body = req.body || {};
  if (typeof body !== 'object' || Array.isArray(body)) return fail(res, 400, '请求体需为对象');
  const patch = {};
  if (body.defaultMascot !== undefined) {
    if (!MASCOTS.includes(body.defaultMascot)) {
      return fail(res, 400, 'defaultMascot 只支持 naimiao（奶喵）/ landou（蓝豆）');
    }
    patch.defaultMascot = body.defaultMascot;
  }
  for (const field of ['allowSwitch', 'decorEnabled']) {
    if (body[field] === undefined) continue;
    const v = parseBool(body[field]);
    if (v === undefined) return fail(res, 400, field + ' 需为布尔值');
    patch[field] = v;
  }
  if (!Object.keys(patch).length) {
    return fail(res, 400, '没有可更新的字段（defaultMascot / allowSwitch / decorEnabled）');
  }
  const before = readConfig();
  for (const [field, value] of Object.entries(patch)) {
    cfg.setSetting(KEYS[field], typeof value === 'boolean' ? (value ? '1' : '0') : value,
      req.admin.id, 'mascot-config');
  }
  const after = readConfig();
  writeLog(req.admin.id, 'mascot_config_update', 'mascot', 0, { before, after }, req.ip);
  ok(res, after);
});

/* ---------------- 图标库 + 主题包（v1.8.0） ----------------
   图片以 dataURL 存库：严格类型/大小/魔数校验，不落文件系统，天然防路径穿越；
   前端渲染前再走同一白名单正则。后台写操作记审计。 */
db.exec(`CREATE TABLE IF NOT EXISTS mascot_icons(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, image TEXT NOT NULL,
  on_shelf INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mascot_themes(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, preview TEXT DEFAULT '',
  accent TEXT NOT NULL DEFAULT '#E87A9A', accent_soft TEXT DEFAULT '',
  mascot TEXT NOT NULL DEFAULT 'naimiao', decor TEXT NOT NULL DEFAULT 'paw',
  bg_tint TEXT DEFAULT '', on_shelf INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0, downloads INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER, created_at INTEGER NOT NULL);`);

const IMG_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;
function validImage(v, maxLen) {
  if (typeof v !== 'string' || v.length > (maxLen || 700000)) return false;
  const m = IMG_RE.exec(v);
  if (!m) return false;
  try {
    const buf = Buffer.from(m[2].slice(0, 64), 'base64');
    if (m[1] === 'png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    if (m[1] === 'jpeg') return buf[0] === 0xff && buf[1] === 0xd8;
    return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  } catch { return false; }
}
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const cleanName = v => (typeof v === 'string' ? v.trim().slice(0, 40) : '');

/* 用户侧：上架图标与主题包列表（公开读，登录页/选择页可用） */
router.get('/library', (req, res) => {
  const icons = db.prepare('SELECT id,name,image,sort FROM mascot_icons WHERE on_shelf=1 ORDER BY sort ASC,id DESC').all();
  const themes = db.prepare('SELECT id,name,preview,accent,accent_soft,mascot,decor,bg_tint,downloads,sort FROM mascot_themes WHERE on_shelf=1 ORDER BY sort ASC,id DESC').all();
  res.json({ code: 0, msg: '操作成功', data: { icons, themes }, icons, themes });
});
router.post('/themes/:id/download', (req, res) => {
  const id = Number(req.params.id);
  const t = Number.isInteger(id) && db.prepare('SELECT * FROM mascot_themes WHERE id=? AND on_shelf=1').get(id);
  if (!t) return fail(res, 404, '主题包不存在或已下架');
  db.prepare('UPDATE mascot_themes SET downloads=downloads+1 WHERE id=?').run(id);
  res.json({ code: 0, msg: '操作成功', data: { theme: { ...t, downloads: t.downloads + 1 } } });
});

/* 后台：图标库管理 */
adminRouter.get('/icons', (req, res) => {
  const icons = db.prepare('SELECT id,name,image,on_shelf,sort,created_at FROM mascot_icons ORDER BY sort ASC,id DESC').all();
  res.json({ code: 0, msg: '操作成功', data: { icons }, icons });
});
adminRouter.post('/icons', (req, res) => {
  const name = cleanName(req.body && req.body.name);
  if (!name) return fail(res, 400, '图标名称必填（40 字内）');
  if (!validImage(req.body && req.body.image)) return fail(res, 400, '图标图片不合法（仅 PNG/JPG/WebP，约 500KB 内）');
  const sort = Number.isInteger(req.body.sort) ? req.body.sort : 0;
  const r = db.prepare('INSERT INTO mascot_icons(name,image,on_shelf,sort,created_by,created_at) VALUES(?,?,1,?,?,?)')
    .run(name, req.body.image, sort, req.admin.id, Date.now());
  writeLog(req.admin.id, 'mascot_icon_create', 'mascot_icon', Number(r.lastInsertRowid), { name }, req.ip);
  res.json({ code: 0, msg: '操作成功', data: { id: Number(r.lastInsertRowid) } });
});
adminRouter.put('/icons/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = Number.isInteger(id) && db.prepare('SELECT * FROM mascot_icons WHERE id=?').get(id);
  if (!cur) return fail(res, 404, '图标不存在');
  const patch = {};
  if (req.body.name !== undefined) { const n = cleanName(req.body.name); if (!n) return fail(res, 400, '名称不合法'); patch.name = n; }
  if (req.body.image !== undefined) { if (!validImage(req.body.image)) return fail(res, 400, '图片不合法'); patch.image = req.body.image; }
  if (req.body.onShelf !== undefined) { const v = parseBool(req.body.onShelf); if (v === undefined) return fail(res, 400, 'onShelf 需为布尔'); patch.on_shelf = v ? 1 : 0; }
  if (req.body.sort !== undefined) { if (!Number.isInteger(req.body.sort)) return fail(res, 400, 'sort 需为整数'); patch.sort = req.body.sort; }
  if (!Object.keys(patch).length) return fail(res, 400, '没有可更新字段');
  const sets = Object.keys(patch).map(k => k + '=?').join(',');
  db.prepare(`UPDATE mascot_icons SET ${sets} WHERE id=?`).run(...Object.values(patch), id);
  writeLog(req.admin.id, 'mascot_icon_update', 'mascot_icon', id, { fields: Object.keys(patch) }, req.ip);
  res.json({ code: 0, msg: '操作成功' });
});
adminRouter.delete('/icons/:id', (req, res) => {
  const id = Number(req.params.id);
  const r = Number.isInteger(id) && db.prepare('DELETE FROM mascot_icons WHERE id=?').run(id);
  if (!r || !r.changes) return fail(res, 404, '图标不存在');
  writeLog(req.admin.id, 'mascot_icon_delete', 'mascot_icon', id, {}, req.ip);
  res.json({ code: 0, msg: '操作成功' });
});

/* 后台：主题包管理 */
function parseTheme(body, partial) {
  const out = {};
  if (!partial || body.name !== undefined) { const n = cleanName(body.name); if (!n) return { err: '主题名称必填（40 字内）' }; out.name = n; }
  if (body.preview !== undefined && body.preview !== '') { if (!validImage(body.preview)) return { err: '预览图不合法（仅 PNG/JPG/WebP）' }; out.preview = body.preview; }
  if (!partial || body.accent !== undefined) { if (!HEX_RE.test(body.accent || '')) return { err: '强调色需为 #RRGGBB' }; out.accent = body.accent; }
  for (const [f, col] of [['accentSoft', 'accent_soft'], ['bgTint', 'bg_tint']]) {
    if (body[f] !== undefined && body[f] !== '') { if (!HEX_RE.test(body[f])) return { err: f + ' 需为 #RRGGBB' }; out[col] = body[f]; }
  }
  if (body.mascot !== undefined) { if (!MASCOTS.includes(body.mascot)) return { err: '吉祥物只支持 naimiao/landou' }; out.mascot = body.mascot; }
  if (body.decor !== undefined) { if (!['paw', 'star', 'none'].includes(body.decor)) return { err: '装饰只支持 paw/star/none' }; out.decor = body.decor; }
  if (body.onShelf !== undefined) { const v = parseBool(body.onShelf); if (v === undefined) return { err: 'onShelf 需为布尔' }; out.on_shelf = v ? 1 : 0; }
  if (body.sort !== undefined) { if (!Number.isInteger(body.sort)) return { err: 'sort 需为整数' }; out.sort = body.sort; }
  return { out };
}
adminRouter.get('/themes', (req, res) => {
  const themes = db.prepare('SELECT * FROM mascot_themes ORDER BY sort ASC,id DESC').all();
  res.json({ code: 0, msg: '操作成功', data: { themes }, themes });
});
adminRouter.post('/themes', (req, res) => {
  const { out, err } = parseTheme(req.body || {}, false);
  if (err) return fail(res, 400, err);
  const r = db.prepare(`INSERT INTO mascot_themes(name,preview,accent,accent_soft,mascot,decor,bg_tint,on_shelf,sort,created_by,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(out.name, out.preview || '', out.accent, out.accent_soft || '',
    out.mascot || 'naimiao', out.decor || 'paw', out.bg_tint || '', out.on_shelf ?? 1, out.sort || 0, req.admin.id, Date.now());
  writeLog(req.admin.id, 'mascot_theme_create', 'mascot_theme', Number(r.lastInsertRowid), { name: out.name }, req.ip);
  res.json({ code: 0, msg: '操作成功', data: { id: Number(r.lastInsertRowid) } });
});
adminRouter.put('/themes/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = Number.isInteger(id) && db.prepare('SELECT * FROM mascot_themes WHERE id=?').get(id);
  if (!cur) return fail(res, 404, '主题包不存在');
  const { out, err } = parseTheme(req.body || {}, true);
  if (err) return fail(res, 400, err);
  if (!Object.keys(out).length) return fail(res, 400, '没有可更新字段');
  const sets = Object.keys(out).map(k => k + '=?').join(',');
  db.prepare(`UPDATE mascot_themes SET ${sets} WHERE id=?`).run(...Object.values(out), id);
  writeLog(req.admin.id, 'mascot_theme_update', 'mascot_theme', id, { fields: Object.keys(out) }, req.ip);
  res.json({ code: 0, msg: '操作成功' });
});
adminRouter.delete('/themes/:id', (req, res) => {
  const id = Number(req.params.id);
  const r = Number.isInteger(id) && db.prepare('DELETE FROM mascot_themes WHERE id=?').run(id);
  if (!r || !r.changes) return fail(res, 404, '主题包不存在');
  writeLog(req.admin.id, 'mascot_theme_delete', 'mascot_theme', id, {}, req.ip);
  res.json({ code: 0, msg: '操作成功' });
});
/* 主题文件导入/导出（JSON 包） */
adminRouter.get('/themes/:id/export', (req, res) => {
  const id = Number(req.params.id);
  const t = Number.isInteger(id) && db.prepare('SELECT name,preview,accent,accent_soft,mascot,decor,bg_tint FROM mascot_themes WHERE id=?').get(id);
  if (!t) return fail(res, 404, '主题包不存在');
  res.json({ code: 0, msg: '操作成功', data: { type: 'xiaochat-theme', version: 1, theme: t } });
});
adminRouter.post('/themes/import', (req, res) => {
  const t = req.body && req.body.theme;
  if (!t || typeof t !== 'object') return fail(res, 400, '主题文件格式不合法');
  const { out, err } = parseTheme({ name: t.name, preview: t.preview, accent: t.accent, accentSoft: t.accent_soft, mascot: t.mascot, decor: t.decor, bgTint: t.bg_tint }, false);
  if (err) return fail(res, 400, err);
  const r = db.prepare(`INSERT INTO mascot_themes(name,preview,accent,accent_soft,mascot,decor,bg_tint,on_shelf,sort,created_by,created_at)
    VALUES(?,?,?,?,?,?,?,1,0,?,?)`).run(out.name, out.preview || '', out.accent, out.accent_soft || '',
    out.mascot || 'naimiao', out.decor || 'paw', out.bg_tint || '', req.admin.id, Date.now());
  writeLog(req.admin.id, 'mascot_theme_import', 'mascot_theme', Number(r.lastInsertRowid), { name: out.name }, req.ip);
  res.json({ code: 0, msg: '操作成功', data: { id: Number(r.lastInsertRowid) } });
});


module.exports = router;
module.exports.adminRouter = adminRouter;
module.exports.readConfig = readConfig;
module.exports.MASCOTS = MASCOTS;
module.exports.DEFAULTS = DEFAULTS;
