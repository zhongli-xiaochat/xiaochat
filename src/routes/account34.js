/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (34) 注销挽留 + 15 天冷静期：
   提交 → pending_delete_at = now+15d + token_version+1（旧凭证立即失效）；
   冷静期内任意一次成功登录自动取消注销（在 auth 登录成功处处理），数据完整保留；
   巡检（启动 + 每 6 小时）：三段挽留触达（第 1/7/13 天，提交日为第 0 天；Push+邮件双通道，同段只发一次）；
   到期清除：删本人个人资料/资产/装扮/会员/余额与其自有云端数据，账号置「已注销」；
   消息表不删——对方侧历史保留，对方聊天窗顶部显示「该账号已注销」轻提示。 */
const express = require('express');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { auth } = require('../middleware/auth');

const router = express.Router();
const now = () => Date.now();
const COOLING_MS = 15 * 24 * 3600 * 1000;
const REASONS = ['消息太多打扰频繁', '功能不好用', '不想继续使用社交软件', '账号安全隐私顾虑', '其他原因'];
const REMINDER_COPY = {
  1: '别着急离开小聊，这里还有你的专属回忆和好友动态，回来登录就能恢复账号啦。',
  2: '还记得你的小聊账号吗？你的好友还在等你，账号还有8天就注销完毕了，登录一下就能取消注销哦。',
  3: '最后提醒！你的账号即将自动清除，好友和回忆都会消失，仅剩2天，赶紧登录撤销注销吧。',
};

router.post('/request', auth, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.userId);
  if (!u) return res.status(404).json({ msg: '账号不存在' });
  if (u.pending_delete_at && u.pending_delete_at > now()) return res.status(400).json({ msg: '已在注销冷静期中' });
  if (!require('../utils/crypto1279').verifyPasswordSync(String((req.body || {}).password || ''), u.password_hash)) return res.status(401).json({ code: 'PAY_PW', msg: '密码不正确' });
  const reason = REASONS.includes(String((req.body || {}).reason || '')) ? String(req.body.reason) : '其他原因';
  const at = now() + COOLING_MS;
  db.prepare('UPDATE users SET pending_delete_at=?, delete_reason=?, token_version=COALESCE(token_version,0)+1 WHERE id=?').run(at, reason, req.userId);
  try { require('../utils/tokens').revokeAllRefresh(req.userId); } catch {}
  db.prepare('DELETE FROM delete_reminders WHERE user_id=?').run(req.userId);
  res.json({ ok: true, pending_delete_at: at, cooling_days: 15 });
});
router.get('/status', auth, (req, res) => {
  const u = db.prepare('SELECT pending_delete_at FROM users WHERE id=?').get(req.userId);
  const at = u ? Number(u.pending_delete_at) || 0 : 0;
  res.json({ pending: at > now(), pending_delete_at: at, remain_ms: at > now() ? at - now() : 0 });
});
router.post('/cancel', auth, (req, res) => {
  db.prepare("UPDATE users SET pending_delete_at=0, delete_reason='' WHERE id=?").run(req.userId);
  db.prepare('DELETE FROM delete_reminders WHERE user_id=?').run(req.userId);
  res.json({ ok: true });
});
router.get('/peer-status/:id', auth, (req, res) => {
  const u = db.prepare('SELECT status FROM users WHERE id=?').get(Number(req.params.id));
  /* (v1.16.4·C) 用户行已被删与 status=deleted 同等对待，前端已注销提示才出得来 */
  res.json({ status: u ? u.status : 'deleted' });
});

/* ---------------- 巡检：挽留触达 + 到期清除 + SVIP 到期提醒 ---------------- */
function purgeUserData(uid) {
  const t = (sql, ...a) => { try { db.prepare(sql).run(...a); } catch {} };
  // 本人上传文件（台账记录的文件尽量删盘）
  try {
    const rows = db.prepare('SELECT url FROM upload_ledger WHERE user_id=?').all(uid); /* fix1298 台账只有url列,旧查stored_name必抛致文件永不删 */
    for (const r of rows) { const rel = String(r.url || '').replace(/^\/?uploads\//, ''); if (rel && !rel.includes('..')) { try { fs.unlinkSync(path.join(__dirname, '..', '..', 'uploads', rel)); } catch {} } }
  } catch {}
  t('DELETE FROM upload_ledger WHERE user_id=?', uid);
  t('DELETE FROM moments WHERE user_id=?', uid);
  t('DELETE FROM moment_likes WHERE user_id=?', uid);
  t('DELETE FROM gb_posts WHERE from_id=?', uid);
  t('DELETE FROM user_items WHERE user_id=?', uid);
  t('DELETE FROM dress_owned WHERE user_id=?', uid);
  t('DELETE FROM dress_equip WHERE user_id=?', uid);
  t('DELETE FROM albums WHERE owner_id=?', uid);
  t('DELETE FROM favorites WHERE user_id=?', uid);
  t('DELETE FROM reminders WHERE user_id=?', uid);
  t('DELETE FROM scheduled_msgs WHERE from_id=?', uid);
  t('DELETE FROM ai_chats WHERE user_id=?', uid);
  t('DELETE FROM ai_tags WHERE user_id=?', uid);
  t('DELETE FROM ai_summaries WHERE user_id=?', uid);
  t('DELETE FROM ai_tag_events WHERE user_id=?', uid);
  t('DELETE FROM wallets WHERE user_id=?', uid);
  t('DELETE FROM wallet_txns WHERE user_id=?', uid);
  // 账号置已注销：清资料与会员，消息表保留（对方侧历史不受影响）
  t(`UPDATE users SET status='deleted', username='已注销账号', avatar='', signature='', email=NULL, email_verified=0,
     vip_level=0, vip_until=0, pending_delete_at=0, eq_frame=NULL, eq_title=NULL, eq_badge=NULL, eq_car=NULL, eq_entrance=NULL,
     token_version=COALESCE(token_version,0)+1 WHERE id=?`, uid);
  try { require('../utils/tokens').revokeAllRefresh(uid); } catch {}
}
function runPatrols34() {
  const out = { reminded: 0, purged: 0, svip_reminded: 0 };
  try {
    const push = require('../utils/push');
    const mail = require('./email');
    const pend = db.prepare("SELECT id, pending_delete_at FROM users WHERE pending_delete_at>0 AND status='active'").all();
    for (const u of pend) {
      const submittedAt = u.pending_delete_at - COOLING_MS;
      const elapsedDays = Math.floor((now() - submittedAt) / (24 * 3600 * 1000));
      const stage = elapsedDays >= 13 ? 3 : elapsedDays >= 7 ? 2 : elapsedDays >= 1 ? 1 : 0;
      if (stage > 0) {
        const sent = db.prepare('SELECT stage FROM delete_reminders WHERE user_id=?').all(u.id).map(r => r.stage);
        for (let s = 1; s <= stage; s++) {
          if (sent.includes(s)) continue;
          const copy = REMINDER_COPY[s];
          try { push.sendToUser(u.id, { title: '小聊账号注销提醒', body: copy }).catch(() => {}); } catch {}
          try { mail.notifyUser(u.id, '小聊账号注销提醒', copy).catch(() => {}); } catch {}
          db.prepare('INSERT OR IGNORE INTO delete_reminders (user_id, stage, sent_at) VALUES (?,?,?)').run(u.id, s, now());
          out.reminded++;
        }
      }
      if (u.pending_delete_at <= now()) { purgeUserData(u.id); out.purged++; }
    }
    // SVIP 到期提醒（到期前 3 天内、每个到期周期只提醒一次）
    const soon = db.prepare("SELECT id, vip_until FROM users WHERE vip_level=2 AND vip_until>? AND vip_until<? AND status='active'").all(now(), now() + 3 * 24 * 3600 * 1000);
    for (const u of soon) {
      const marked = db.prepare('SELECT svip_remind_at FROM users WHERE id=?').get(u.id);
      if (marked && Number(marked.svip_remind_at) === Number(u.vip_until)) continue;
      const days = Math.max(1, Math.ceil((u.vip_until - now()) / (24 * 3600 * 1000)));
      try { push.sendToUser(u.id, { title: 'SVIP 即将到期', body: `你的 SVIP 将在 ${days} 天后到期，续费可继续享受 AI 功能、粒子特效等专属权益。` }).catch(() => {}); } catch {}
      try { mail.notifyUser(u.id, 'SVIP 即将到期', `你的 SVIP 将在 ${days} 天后到期，续费可继续享受 AI 功能、粒子特效等专属权益。`).catch(() => {}); } catch {}
      db.prepare('UPDATE users SET svip_remind_at=? WHERE id=?').run(u.vip_until, u.id);
      out.svip_reminded++;
    }
  } catch {}
  return out;
}

module.exports = router;
module.exports.runPatrols34 = runPatrols34;
module.exports.purgeUserData = purgeUserData;
module.exports.COOLING_MS = COOLING_MS;
