/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.23.47 密码学接口：Ed25519凭证公钥/签发、HMAC设备钥与签名校验、
// X25519 E2EE可选公钥目录、SHA-256前端完整性清单。服务端为信任根：
// 判定全在服务端，客户端只展示；E2EE私钥永不上送，公钥指纹供带外核对。
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { auth } = require('../middleware/auth');
const C = require('../utils/crypto1279');
const router = express.Router();

router.get('/crypto1279/status', (req, res) => {
  res.json({ ok: true, password_algo: C.passwordAlgo(), argon2id: C.passwordAlgo() === 'argon2id',
    aes: 'AES-256-GCM', enc_kid: C.currentKid(C.keyRing()), hmac: 'HMAC-SHA256',
    credential: 'Ed25519', e2ee: 'X25519 可选', hash: 'SHA-256', tls: 'HSTS+CSP' });
});
router.get('/crypto1279/pubkey', (req, res) => {
  const { pubPem } = C.edKeys();
  res.json({ ok: true, alg: 'Ed25519', pubkey: pubPem, fingerprint: C.sha256hex(pubPem) });
});
router.post('/crypto1279/receipt', auth, (req, res) => {
  const payload = { user_id: req.userId, purpose: String(req.body.purpose || 'credential').slice(0, 40),
    nonce: C.secureRandom(16).toString('hex'), issued_at: Date.now() };
  res.json({ ok: true, ...C.signReceipt(payload) });
});
router.post('/crypto1279/device-key', auth, (req, res) => {
  const device = String(req.body.device_id || '').slice(0, 80);
  if (!device) return res.status(400).json({ msg: '缺少 device_id' });
  const epoch = Number(C.setting('crypto1279_key_epoch', '0')) || 0;
  // 设备专属HMAC钥经TLS下发，客户端存Keystore；服务端不落库、按主密钥派生验证
  res.json({ ok: true, device_id: device, epoch, key: C.deviceKey(req.userId, device, epoch).toString('base64') });
});
router.post('/crypto1279/signed-ping', auth, (req, res) => {
  const v = C.verifySigned(req, req.userId);
  if (!v.ok) return res.status(403).json({ msg: '请求签名校验失败（' + v.reason + '）', code: 'BAD_SIGNATURE' });
  res.json({ ok: true, msg: '签名有效，nonce已消费不可重放' });
});
router.post('/crypto1279/e2ee/keys', auth, (req, res) => {
  try { const fp = C.e2eePutKey(req.userId, req.body.pubkey);
    res.json({ ok: true, fingerprint: fp, msg: 'E2EE公钥已登记，私钥请只保存在本机' });
  } catch (e) { res.status(400).json({ msg: e.message || '公钥不合法' }); }
});
router.get('/crypto1279/e2ee/keys/:userId', auth, (req, res) => {
  const r = C.e2eeGetKey(Number(req.params.userId) || 0);
  if (!r) return res.status(404).json({ msg: '对方未开启E2EE' });
  res.json({ ok: true, user_id: Number(req.params.userId), pubkey: r.pubkey, fingerprint: r.fingerprint, updated_at: r.updated_at });
});
let _integrity = null;
router.get('/crypto1279/integrity', (req, res) => {
  if (!_integrity) {
    _integrity = {};
    for (const f of ['js/fix1278.js', 'js/fix1277.js', 'js/crypto1279.js', 'index.html']) {
      try { _integrity[f] = 'sha256-' + crypto.createHash('sha256')
        .update(fs.readFileSync(path.join(__dirname, '..', '..', 'public', f))).digest('base64'); } catch {}
    }
  }
  res.json({ ok: true, files: _integrity });
});
module.exports = { router };
