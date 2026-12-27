/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// Web Push 离线推送：VAPID 密钥存在站点设置里（首次启动自动生成），订阅存在 push_subs 表
const db = require('../db');
let webpush = null;
try { webpush = require('web-push'); } catch {}
function ensureKeys() {
  if (!webpush) return null;
  let pub = db.prepare("SELECT value FROM site_settings WHERE key='vapid_public'").get();
  let priv = db.prepare("SELECT value FROM site_settings WHERE key='vapid_private'").get();
  if (!pub || !priv) {
    const keys = webpush.generateVAPIDKeys();
    const up = db.prepare("INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
    up.run('vapid_public', keys.publicKey);
    up.run('vapid_private', keys.privateKey);
    pub = { value: keys.publicKey }; priv = { value: keys.privateKey };
  }
  webpush.setVapidDetails('mailto:admin@xiaochat.local', pub.value, priv.value);
  return pub.value;
}
async function sendToUser(uid, payload) {
  if (!webpush) return 0;
  /* fix1298 通知渠道推送开关真生效 */
  try { const r = db.prepare("SELECT value FROM site_settings WHERE key='ops4_channel_push_enabled'").get(); if (r && r.value === '0') return 0; } catch {}
  try { const r = db.prepare("SELECT value FROM v113_config WHERE key='push_keepalive'").get(); /* fix1298 保活总开关真停WebPush */
    if (r) { const c = JSON.parse(r.value || '{}'); if (c && c.enabled === 0) return 0; } } catch {}
  ensureKeys();
  const subs = db.prepare('SELECT * FROM push_subs WHERE user_id=?').all(uid);
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload));
      sent++;
    } catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) {
        db.prepare('DELETE FROM push_subs WHERE endpoint=?').run(s.endpoint);
      }
    }
  }
  return sent;
}
module.exports = { ensureKeys, sendToUser };
