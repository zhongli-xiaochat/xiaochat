/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 优化批：主题云同步 / 密保找回 / 站长 TOTP
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
try { db.prepare("ALTER TABLE users ADD COLUMN theme2 TEXT DEFAULT ''").run(); } catch {}
try { db.prepare("ALTER TABLE users ADD COLUMN sec_question TEXT DEFAULT ''").run(); } catch {}
try { db.prepare("ALTER TABLE users ADD COLUMN sec_answer TEXT DEFAULT ''").run(); } catch {}
const getSet = k => { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : ''; };
const setSet = (k, v) => db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);

// 主题云同步
router.get('/theme', auth, (req, res) => { const u = db.prepare('SELECT theme2 FROM users WHERE id=?').get(req.userId); res.json({ theme: (u && u.theme2) || '' }); });
router.put('/theme', auth, (req, res) => { db.prepare('UPDATE users SET theme2=? WHERE id=?').run(String(req.body.theme || '').slice(0, 40), req.userId); res.json({ ok: true }); });

// 密保问题
router.post('/security-question', auth, (req, res) => {
  const q = String(req.body.question || '').slice(0, 100);
  const a = String(req.body.answer || '').trim().slice(0, 100);
  if (!q || !a) return res.status(400).json({ msg: '问题和答案都要填' });
  db.prepare('UPDATE users SET sec_question=?, sec_answer=? WHERE id=?').run(q, bcrypt.hashSync(a.toLowerCase(), 10), req.userId);
  res.json({ ok: true });
});
router.get('/security-question', auth, (req, res) => { const u = db.prepare('SELECT sec_question FROM users WHERE id=?').get(req.userId); res.json({ question: (u && u.sec_question) || '' }); });

// 自助找回（公开接口，自带尝试限流）
const resetFails = new Map();
router.post('/reset-by-question', (req, res) => {
  const account = String(req.body.account || '');
  /* v1.23.60 密保找回按账号全局计数（不绑IP，换IP不能重置），防分布式爆破低熵答案 */
  const key = 'acct|' + account.toLowerCase();
  const rec = resetFails.get(key) || { n: 0, until: 0 };
  if (rec.until > Date.now()) return res.status(429).json({ msg: '尝试太多次，该账号密保找回已锁定，请 15 分钟后再试或联系站长' });
  const user = db.prepare('SELECT * FROM users WHERE account=?').get(account);
  if (!user || !user.sec_answer) return res.status(400).json({ msg: '该账号不存在或未设置密保问题' });
  const answer = String(req.body.answer || '').trim().toLowerCase();
  if (!bcrypt.compareSync(answer, user.sec_answer)) {
    rec.n += 1;
    if (rec.n >= 5) { rec.until = Date.now() + 900000; rec.n = 0; }
    resetFails.set(key, rec);
    return res.status(400).json({ msg: '密保答案不正确' });
  }
  const pw = String(req.body.newPassword || '');
  if (pw.length < 8 || !/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) return res.status(400).json({ msg: '新密码至少 8 位且含字母和数字' });
  db.prepare('UPDATE users SET password_hash=?, token_version=COALESCE(token_version,0)+1 WHERE id=?').run(require('../utils/crypto1279').hashPasswordSync(pw), user.id);
  try { require('../utils/tokens').revokeAllRefresh(user.id); } catch {}
  resetFails.delete(key);
  res.json({ ok: true });
});
router.post('/question-of', (req, res) => {
  const user = db.prepare('SELECT sec_question FROM users WHERE account=?').get(String(req.body.account || ''));
  if (!user || !user.sec_question) return res.status(400).json({ msg: '该账号不存在或未设置密保问题' });
  res.json({ question: user.sec_question });
});
module.exports = router;
module.exports.getSet = getSet;
module.exports.setSet = setSet;
