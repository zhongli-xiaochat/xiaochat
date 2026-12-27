/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.23.47 密码学整套（自研接线，不自创算法，全部标准原语）：
// 密码哈希 Argon2id优先（装有原生argon2模块时，OWASP参数 m=19MiB,t=2,p=1）
//   备选 scrypt N=2^15（2核2G适配，约32MB/次）> bcrypt旧哈希仅验证+登录静默重哈希；
// AES-256-GCM 随机IV+密钥环轮换（kid标记，旧钥保留解密）；HMAC-SHA256 请求签名
//   +时间戳+nonce防重放；Ed25519 服务端凭证签名；X25519 E2EE可选公钥目录
//   （服务端只存公钥，信任根在服务端判定+指纹带外核对）；SHA-256完整性；
// 安全随机一律 crypto.randomBytes。密钥不硬编码：env或JWT_SECRET派生。
'use strict';
const crypto = require('crypto');
const db = require('../db');
const pw1170 = require('./password1170');
const { safeObj } = require('./safeparse1298'); /* fix1299 */

let argon2 = null;
try { argon2 = require('argon2'); } catch { try { argon2 = require('@node-rs/argon2'); } catch {} }
const ARGON_OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 }; // OWASP Argon2id 19MiB/2/1
async function hashPassword(password) {
  if (argon2 && argon2.hash) {
    try { return await argon2.hash(String(password), { type: argon2.argon2id, ...ARGON_OPTS }); } catch {}
  }
  return pw1170.hashPassword(password); // scrypt 备选
}
const isArgon = s => typeof s === 'string' && s.startsWith('$argon2id$');
async function verifyPassword(password, stored) {
  try {
    if (!stored || typeof password !== 'string' || password.length > 128) return false;
    if (isArgon(stored)) return argon2 && argon2.verify ? await argon2.verify(stored, password) : false;
    return await pw1170.verifyPassword(password, stored); // scrypt + bcrypt旧格式
  } catch { return false; }
}
function needsRehash(stored) {
  if (argon2 && isArgon(stored)) return false;
  if (!argon2 && pw1170.isScrypt(stored) && !pw1170.needsRehash(stored)) return false;
  return true; // bcrypt旧哈希/低参数scrypt/装了argon2后的scrypt → 登录成功静默升级
}
const passwordAlgo = () => (argon2 ? 'argon2id' : 'scrypt');

/* ---------- AES-256-GCM 密钥环轮换 ---------- */
// env XC_ENC_KEYS="kid1:base64(32B),kid0:base64(32B)" 首个为当前加密钥，其余仅解密（轮换保留）；
// 未配置时由 JWT_SECRET 派生 kid=v1（与历史 enc:v1 同钥，旧密文可解）。
function keyRing() {
  const ring = new Map();
  const raw = process.env.XC_ENC_KEYS || '';
  for (const part of raw.split(',').map(s => s.trim()).filter(Boolean)) {
    const i = part.indexOf(':'); if (i < 1) continue;
    const k = Buffer.from(part.slice(i + 1), 'base64');
    if (k.length === 32) ring.set(part.slice(0, i), k);
  }
  ring.set('v1', crypto.createHash('sha256').update('xiaochat-enc:' + (process.env.JWT_SECRET || 'change-me-in-prod')).digest());
  return ring;
}
function currentKid(ring) { return [...ring.keys()][0]; }
function encrypt(text) {
  if (text == null || text === '') return text;
  const ring = keyRing(), kid = currentKid(ring);
  const iv = crypto.randomBytes(12); // 随机IV，绝不复用
  const cipher = crypto.createCipheriv('aes-256-gcm', ring.get(kid), iv);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return ['enc', 'v2', kid, iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}
function decrypt(text) {
  if (!text || !String(text).startsWith('enc:')) return text;
  try {
    const parts = String(text).split(':');
    const ring = keyRing();
    let kid, iv, tag, data;
    if (parts[1] === 'v1') { kid = 'v1'; [, , iv, tag, data] = parts; }
    else if (parts[1] === 'v2') { [, , kid, iv, tag, data] = parts; }
    else return '';
    const key = ring.get(kid); if (!key) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch { return ''; }
}
const isEncrypted = t => !!t && String(t).startsWith('enc:');

/* ---------- HMAC-SHA256 请求签名 + nonce 防重放 ---------- */
db.exec(`CREATE TABLE IF NOT EXISTS crypto1279_nonces(nonce TEXT PRIMARY KEY, expires_at INTEGER);
CREATE TABLE IF NOT EXISTS e2ee1279_keys(user_id INTEGER PRIMARY KEY, pubkey TEXT, fingerprint TEXT, updated_at INTEGER);`);
function deviceKey(userId, deviceId, epoch) {
  // 一机一密：服务端主密钥派生，不落库；epoch轮换后旧钥失效
  return crypto.createHmac('sha256', process.env.JWT_SECRET || 'change-me-in-prod')
    .update(`xc-devkey:${epoch || 0}:${userId}:${deviceId}`).digest();
}
function signRequest(key, method, path, ts, nonce, bodyStr) {
  const bodyHash = crypto.createHash('sha256').update(bodyStr || '').digest('hex');
  return crypto.createHmac('sha256', key)
    .update([String(method).toUpperCase(), path, ts, nonce, bodyHash].join('\n')).digest('hex');
}
function verifySigned(req, userId) {
  // 头：x-xc-device / x-xc-ts / x-xc-nonce / x-xc-sig；时间窗5分钟，nonce单次
  const device = String(req.headers['x-xc-device'] || ''), ts = Number(req.headers['x-xc-ts'] || 0);
  const nonce = String(req.headers['x-xc-nonce'] || ''), sig = String(req.headers['x-xc-sig'] || '');
  if (!device || !nonce || !sig || !ts) return { ok: false, reason: 'missing' };
  if (Math.abs(Date.now() - ts) > 5 * 60000) return { ok: false, reason: 'ts_window' };
  const epoch = Number(setting('crypto1279_key_epoch', '0')) || 0;
  const bodyStr = req.rawBody != null ? String(req.rawBody) : JSON.stringify(req.body || {});
  const expect = signRequest(deviceKey(userId, device, epoch), req.method, req.originalUrl.split('?')[0], ts, nonce, bodyStr);
  const a = Buffer.from(expect), b = Buffer.from(sig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'bad_sig' };
  try {
    db.prepare('DELETE FROM crypto1279_nonces WHERE expires_at<?').run(Date.now());
    const info = db.prepare('INSERT INTO crypto1279_nonces(nonce,expires_at) VALUES(?,?)').run(sha256hex(userId + ':' + nonce), Date.now() + 10 * 60000);
    if (!info.changes) return { ok: false, reason: 'replay' };
  } catch { return { ok: false, reason: 'replay' }; } // 主键冲突=重放
  return { ok: true };
}
function setting(k, d) { try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : d; } catch { return d; } }
const sha256hex = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const secureRandom = n => crypto.randomBytes(n);

/* ---------- Ed25519 服务端凭证 ---------- */
function edKeys() {
  let row = null;
  try { row = db.prepare("SELECT value FROM site_settings WHERE key='crypto1279_ed25519'").get(); } catch {}
  if (row && row.value) {
    const plain = decrypt(row.value);
    if (plain) { const j = safeObj(plain); /* fix1299 存量密钥脏数据重新生成,不500 */
      if (j.pub && j.priv) { try { return { pub: crypto.createPublicKey(j.pub), priv: crypto.createPrivateKey(j.priv), pubPem: j.pub }; } catch {} } }
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  try { db.prepare("INSERT INTO site_settings(key,value) VALUES('crypto1279_ed25519',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(encrypt(JSON.stringify({ pub: pubPem, priv: privPem }))); } catch {}
  return { pub: publicKey, priv: privateKey, pubPem };
}
function signReceipt(payload) {
  const { priv, pubPem } = edKeys();
  const body = Buffer.from(JSON.stringify(payload));
  return { payload, sig: crypto.sign(null, body, priv).toString('base64'), pubkey: pubPem, alg: 'Ed25519' };
}
function verifyReceipt(payload, sigB64, pubPem) {
  try { return crypto.verify(null, Buffer.from(JSON.stringify(payload)), crypto.createPublicKey(pubPem), Buffer.from(sigB64, 'base64')); }
  catch { return false; }
}

/* ---------- X25519 E2EE 可选公钥目录（服务端只存公钥） ---------- */
function e2eePutKey(userId, pubkeyB64) {
  const der = Buffer.from(String(pubkeyB64 || ''), 'base64');
  const key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' }); // 非法公钥抛错
  if (key.asymmetricKeyType !== 'x25519') throw new Error('仅接受 X25519 公钥');
  const fp = sha256hex(der);
  db.prepare('INSERT INTO e2ee1279_keys(user_id,pubkey,fingerprint,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET pubkey=excluded.pubkey,fingerprint=excluded.fingerprint,updated_at=excluded.updated_at')
    .run(userId, der.toString('base64'), fp, Date.now());
  return fp;
}
function e2eeGetKey(userId) {
  const r = db.prepare('SELECT pubkey,fingerprint,updated_at FROM e2ee1279_keys WHERE user_id=?').get(userId);
  return r || null;
}
module.exports = { hashPassword, verifyPassword, needsRehash, passwordAlgo, isArgon,
  encrypt, decrypt, isEncrypted, keyRing, currentKid,
  deviceKey, signRequest, verifySigned, setting, sha256hex, secureRandom,
  edKeys, signReceipt, verifyReceipt, e2eePutKey, e2eeGetKey };

/* 同步版（存量同步路由用）：argon2同步/scryptSync/bcrypt旧格式 */
function hashPasswordSync(password) {
  if (argon2 && argon2.hashSync) { try { return argon2.hashSync(String(password), { type: argon2.argon2id, ...ARGON_OPTS }); } catch {} }
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(String(password), salt, 64, { N: 32768, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
  return ['scrypt', 32768, 8, 1, salt.toString('base64'), dk.toString('base64')].join('$');
}
function verifyPasswordSync(password, stored) {
  try {
    if (!stored || typeof password !== 'string' || password.length > 128) return false;
    if (isArgon(stored)) return !!(argon2 && argon2.verifySync && argon2.verifySync(stored, password));
    if (pw1170.isScrypt(stored)) {
      const p = String(stored).split('$'); if (p.length !== 6) return false;
      const salt = Buffer.from(p[4], 'base64'), expect = Buffer.from(p[5], 'base64');
      const dk = crypto.scryptSync(password, salt, expect.length,
        { N: Number(p[1]), r: Number(p[2]), p: Number(p[3]), maxmem: 256 * 1024 * 1024 });
      return dk.length === expect.length && crypto.timingSafeEqual(dk, expect);
    }
    if (pw1170.isBcrypt(stored)) return require('bcryptjs').compareSync(password, stored);
    return false;
  } catch { return false; }
}
module.exports.hashPasswordSync = hashPasswordSync;
module.exports.verifyPasswordSync = verifyPasswordSync;
