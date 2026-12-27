#!/usr/bin/env node
/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 官方发布签名（仅维护者使用）：生成 release-manifest.json 并用私钥签名。
 * 用法：node scripts/sign-release.js <私钥路径（必须在仓库外）>
 * 私钥绝不能提交进仓库；公钥在 keys/release-signing-public.pem，用户用 verify-origin.js 验签。 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const keyPath = process.argv[2];
if (!keyPath) { console.error('用法：node scripts/sign-release.js <仓库外的私钥路径>'); process.exit(1); }
const keyAbs = path.resolve(keyPath);
if (keyAbs.startsWith(ROOT + path.sep)) { console.error('拒绝：私钥不能放在仓库内'); process.exit(1); }
function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (dir === ROOT && ['node_modules', 'data', 'uploads', '.git'].includes(e.name)) continue; // 只跳根目录运行时目录，src/data 等源码目录须纳入
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const files = {};
for (const p of walk(ROOT, []).sort()) {
  const rel = path.relative(ROOT, p).split(path.sep).join('/');
  if (rel === 'release-manifest.json' || rel === 'release-manifest.sig') continue;
  files[rel] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const manifest = {
  project: 'XiaoChat', author: '钟李', version: pkg.version,
  generated_at: new Date().toISOString(), file_count: Object.keys(files).length, files,
};
const manifestText = JSON.stringify(manifest, null, 1) + '\n';
fs.writeFileSync(path.join(ROOT, 'release-manifest.json'), manifestText);
const priv = crypto.createPrivateKey(fs.readFileSync(keyAbs, 'utf8'));
const sig = crypto.sign(null, Buffer.from(manifestText), priv);
fs.writeFileSync(path.join(ROOT, 'release-manifest.sig'), sig.toString('base64') + '\n');
console.log('已生成 release-manifest.json（' + manifest.file_count + ' 个文件）与签名 release-manifest.sig');
