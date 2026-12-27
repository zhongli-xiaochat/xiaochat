/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.17.0 密码哈希升级工具：scrypt 强参数新哈希 + bcrypt 旧哈希兼容验证
// 口径：不强制迁移、不弄坏登录。verifyPassword 对两种格式都能验；
// 登录成功后若 needsRehash(stored) 为真，主 agent 可在 auth 路由里静默换成 scrypt 新哈希（渐进迁移）。
// 现有 bcryptjs cost=10 分布在 auth/admin/wallet/extras/features21/22/email 等多处，
// 本模块先独立交付+单测，路由切换由主 agent 统一做，避免多 agent 改同一批文件冲突。
'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

// OWASP 口径 scrypt：N=2^17, r=8, p=1（内存约 128MB/次，maxmem 需放宽）；
// 2核2G 单机并发登录时内存敏感，故默认 N=2^15（约 32MB/次、仍远强于 bcrypt cost10 的抗 GPU 能力），
// 可用 env XC_SCRYPT_N 调高。参数写进哈希串，未来调参旧哈希照样可验。
const PARAMS = {
  N: Number(process.env.XC_SCRYPT_N || 32768),
  r: 8, p: 1, keylen: 64, saltlen: 16,
};
const MAXMEM = 256 * 1024 * 1024;
function scryptAsync(password, salt, keylen, params) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), salt, keylen, { ...params, maxmem: MAXMEM },
      (err, dk) => err ? reject(err) : resolve(dk));
  });
}
// 格式：scrypt$N$r$p$saltB64$hashB64
async function hashPassword(password) {
  const salt = crypto.randomBytes(PARAMS.saltlen);
  const dk = await scryptAsync(password, salt, PARAMS.keylen, PARAMS);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), dk.toString('base64')].join('$');
}
function isScrypt(stored) { return typeof stored === 'string' && stored.startsWith('scrypt$'); }
function isBcrypt(stored) { return typeof stored === 'string' && /^\$2[aby]\$\d{2}\$/.test(stored); }
async function verifyScrypt(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6) return false;
  const N = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
  if (![N, r, p].every(x => Number.isInteger(x) && x > 0) || N > 2 ** 20) return false; // 防恶意参数 DoS
  const salt = Buffer.from(parts[4], 'base64');
  const expect = Buffer.from(parts[5], 'base64');
  if (!salt.length || !expect.length || expect.length > 128) return false;
  const dk = await scryptAsync(password, salt, expect.length, { N, r, p });
  return dk.length === expect.length && crypto.timingSafeEqual(dk, expect);
}
// 统一验证：scrypt 新格式 / bcrypt 旧格式（$2a/$2b/$2y）都可验；未知格式返回 false 不抛错
async function verifyPassword(password, stored) {
  try {
    if (!stored || typeof password !== 'string' || password.length > 128) return false;
    if (isScrypt(stored)) return await verifyScrypt(password, stored);
    if (isBcrypt(stored)) return await bcrypt.compare(password, stored);
    return false;
  } catch { return false; }
}
// 登录成功后调用：旧 bcrypt 或参数低于当前口径的 scrypt 建议静默重哈希
function needsRehash(stored) {
  if (isBcrypt(stored)) return true;
  if (isScrypt(stored)) return Number(String(stored).split('$')[1]) < PARAMS.N;
  return true;
}
module.exports = { hashPassword, verifyPassword, needsRehash, isScrypt, isBcrypt, PARAMS };
