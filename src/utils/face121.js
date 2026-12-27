/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.21 人脸自适应/难例/三阈值共享层。
   隐私红线：难例池只存元数据（距离/质量/光线/姿态/失败类），不存原图、不存特征向量；
   仅当后台收集开关开 + 用户单独授权（默认关）时才写入，撤回即删全部难例。
   个人模板自适应：后台总开关 + 用户开关双开、连续成功>=3、质量达标才小权重融合。 */
const db = require('../db');
db.exec(`
CREATE TABLE IF NOT EXISTS face121_prefs(user_id INTEGER PRIMARY KEY, adapt_on INTEGER DEFAULT 1,
 hard_optin INTEGER DEFAULT 0, hard_consented_at INTEGER DEFAULT 0, success_streak INTEGER DEFAULT 0,
 adapt_count INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS face121_hard(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER,
 reason TEXT DEFAULT '', dist REAL DEFAULT -1, quality INTEGER DEFAULT 0, light TEXT DEFAULT '',
 pose TEXT DEFAULT '', device TEXT DEFAULT '', status TEXT DEFAULT 'pending', label TEXT DEFAULT '',
 created_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_face121_hard ON face121_hard(status,id);
CREATE TABLE IF NOT EXISTS face121_logs(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0,
 purpose TEXT DEFAULT '', result TEXT DEFAULT '', fail_category TEXT DEFAULT '', dist REAL DEFAULT -1,
 quality INTEGER DEFAULT 0, light TEXT DEFAULT '', pose TEXT DEFAULT '', detail TEXT DEFAULT '',
 created_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_face121_logs ON face121_logs(id);
CREATE TABLE IF NOT EXISTS face121_models(id INTEGER PRIMARY KEY AUTOINCREMENT, version TEXT, name TEXT DEFAULT '',
 status TEXT DEFAULT 'candidate', gray_pct INTEGER DEFAULT 0, far REAL DEFAULT -1, frr REAL DEFAULT -1,
 samples INTEGER DEFAULT 0, note TEXT DEFAULT '', created_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS face121_audit(id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT DEFAULT '',
 action TEXT DEFAULT '', detail TEXT DEFAULT '', created_at INTEGER DEFAULT 0);
`);
const DEFAULTS = {
  face121_liveness_on: '1', face121_liveness_actions: 'blink,turn,mouth',
  face121_frames: '5', face121_suspicious_dist: '0.75',
  face121_adapt_global_on: '1', face121_hard_collect_on: '1',
  face121_image_policy: 'none', // none|temp|perm（日常核验图策略；四姿态原图另有既有同意流程）
  face121_gray_on: '0',
};
function get(k) { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : DEFAULTS[k]; }
function set(k, v) { db.prepare('INSERT INTO site_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v)); }
function num(k, d) { const n = Number(get(k)); return Number.isFinite(n) ? n : d; }
function cfg() {
  return {
    liveness_on: get('face121_liveness_on') !== '0',
    liveness_actions: String(get('face121_liveness_actions') || 'blink,turn,mouth').split(',').map(s => s.trim()).filter(s => ['blink', 'turn', 'mouth'].includes(s)),
    frames: Math.max(3, Math.min(6, Math.round(num('face121_frames', 5)))),
    suspicious_dist: Math.max(0.61, Math.min(1.2, num('face121_suspicious_dist', 0.75))),
    adapt_global_on: get('face121_adapt_global_on') !== '0',
    hard_collect_on: get('face121_hard_collect_on') !== '0',
    image_policy: ['none', 'temp', 'perm'].includes(get('face121_image_policy')) ? get('face121_image_policy') : 'none',
    gray_on: get('face121_gray_on') === '1',
  };
}
function prefs(uid) {
  let r = db.prepare('SELECT * FROM face121_prefs WHERE user_id=?').get(uid);
  if (!r) { db.prepare('INSERT OR IGNORE INTO face121_prefs(user_id,updated_at) VALUES (?,?)').run(uid, Date.now()); r = db.prepare('SELECT * FROM face121_prefs WHERE user_id=?').get(uid); }
  return r;
}
function audit(actor, action, detail) { try { db.prepare('INSERT INTO face121_audit(actor,action,detail,created_at) VALUES (?,?,?,?)').run(String(actor || '').slice(0, 60), String(action).slice(0, 60), String(detail || '').slice(0, 300), Date.now()); } catch {} }
function logVerify(uid, purpose, result, failCategory, dist, meta) {
  try {
    db.prepare('INSERT INTO face121_logs(user_id,purpose,result,fail_category,dist,quality,light,pose,detail,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(uid || 0, String(purpose || '').slice(0, 30), String(result || '').slice(0, 30), String(failCategory || '').slice(0, 40),
        dist == null || !Number.isFinite(dist) ? -1 : Math.round(dist * 1000) / 1000,
        Math.round((meta && meta.q) || 0), String((meta && meta.light) || '').slice(0, 20), String((meta && meta.pose) || '').slice(0, 20),
        String((meta && meta.detail) || '').slice(0, 200), Date.now());
  } catch {}
}
/* 难例判定+入库：双开关缺一不写；只写元数据 */
function maybeHard(uid, reason, dist, meta, req) {
  try {
    if (!cfg().hard_collect_on) return false;
    const p = prefs(uid); if (!p.hard_optin) return false;
    const c = db.prepare('SELECT COUNT(*) c FROM face121_hard WHERE user_id=?').get(uid).c;
    if (c >= 200) return false; // 防灌池
    db.prepare('INSERT INTO face121_hard(user_id,reason,dist,quality,light,pose,device,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(uid, String(reason).slice(0, 40), dist == null || !Number.isFinite(dist) ? -1 : Math.round(dist * 1000) / 1000,
        Math.round((meta && meta.q) || 0), String((meta && meta.light) || ''), String((meta && meta.pose) || ''),
        String((req && req.headers && req.headers['user-agent']) || '').slice(0, 80), Date.now());
    return true;
  } catch { return false; }
}
/* 成功计数：返回是否允许本次自适应（双开关+连续>=3） */
function noteSuccess(uid) {
  const p = prefs(uid); const streak = (p.success_streak || 0) + 1;
  db.prepare('UPDATE face121_prefs SET success_streak=?,updated_at=? WHERE user_id=?').run(streak, Date.now(), uid);
  return cfg().adapt_global_on && !!p.adapt_on && streak >= 3;
}
function noteFail(uid) { try { db.prepare('UPDATE face121_prefs SET success_streak=0,updated_at=? WHERE user_id=?').run(Date.now(), uid); } catch {} }
function noteAdapted(uid) { try { db.prepare('UPDATE face121_prefs SET adapt_count=adapt_count+1,success_streak=0,updated_at=? WHERE user_id=?').run(Date.now(), uid); audit('user:' + uid, 'template_adapt', 'weighted fusion'); } catch {} }
function classify(dist, passDist) {
  if (dist == null || !Number.isFinite(dist)) return 'unknown';
  if (dist <= passDist) return 'pass';
  if (dist <= cfg().suspicious_dist) return 'suspicious';
  return 'reject';
}
module.exports = { cfg, get, set, num, prefs, audit, logVerify, maybeHard, noteSuccess, noteFail, noteAdapted, classify, DEFAULTS };
