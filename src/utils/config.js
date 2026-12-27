/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R6) 配置中心：site_settings 每次变更留版本（旧值/新值/操作者/备注），支持一键回滚。
   回滚本身也记一版（note=rollback from #id），历史只增不删，可审计。 */
const db = require('../db');
const settings = require('./site-settings'); // (性能优化5) 5s TTL 缓存 + 写失效

db.exec(`CREATE TABLE IF NOT EXISTS config_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  changed_by INTEGER DEFAULT 0,
  note TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_config_versions_key ON config_versions(key, id);`);

function getSetting(key) {
  return settings.get(key);
}
function record(key, oldValue, newValue, adminId, note) {
  if (oldValue === newValue) return null;
  const info = db.prepare('INSERT INTO config_versions (key, old_value, new_value, changed_by, note, created_at) VALUES (?,?,?,?,?,?)')
    .run(key, oldValue, newValue, adminId || 0, String(note || '').slice(0, 200), Date.now());
  return Number(info.lastInsertRowid);
}
/* 带版本记录的写设置：返回版本 id（无变化返回 null） */
function setSetting(key, value, adminId, note) {
  const old = getSetting(key);
  settings.set(key, value); // 写库 + 立即刷新缓存
  return record(key, old, value, adminId, note);
}
function listVersions(key, limit = 50) {
  if (key) return db.prepare('SELECT * FROM config_versions WHERE key=? ORDER BY id DESC LIMIT ?').all(key, limit);
  return db.prepare('SELECT * FROM config_versions ORDER BY id DESC LIMIT ?').all(limit);
}
function rollback(versionId, adminId) {
  const v = db.prepare('SELECT * FROM config_versions WHERE id=?').get(versionId);
  if (!v) return { error: '版本不存在' };
  const cur = getSetting(v.key);
  settings.set(v.key, v.old_value);
  record(v.key, cur, v.old_value, adminId, 'rollback from #' + versionId);
  return { ok: true, key: v.key, value: v.old_value };
}
module.exports = { getSetting, setSetting, record, listVersions, rollback };
