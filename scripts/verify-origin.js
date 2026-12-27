#!/usr/bin/env node
/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 来源验真：检查显形版权头、多层来源标记、release-manifest.json 哈希与签名。
 * 用法：node scripts/verify-origin.js [--strict]
 * 说明：开源代码任何人都能修改，本脚本的作用是让改动可发现、官方版可验真，
 * 不是、也无法做到物理上不可篡改。manifest 本身可被重新生成，
 * 因此官方包以签名（keys/release-signing-public.pem 验签）为准。 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const strict = process.argv.includes('--strict');
let fail = 0, warn = 0;
const ok = (name, cond, detail) => {
  console.log((cond ? '✅ ' : '❌ ') + name + (detail ? '（' + detail + '）' : ''));
  if (!cond) fail++;
};
function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (dir === ROOT && ['node_modules', 'data', 'uploads', '.git'].includes(e.name)) continue; // 只跳根目录运行时目录，src/data 等源码目录须纳入
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const files = walk(ROOT, []);
const rel = p => path.relative(ROOT, p).split(path.sep).join('/');

// 1. 显形版权头
const ownSrc = files.filter(p => /\.(js|java)$/.test(p) &&
  /^(src|public\/js|public\/admin|scripts|android|face-svc)\//.test(rel(p)));
const withHeader = ownSrc.filter(p => fs.readFileSync(p, 'utf8').slice(0, 800).includes('SPDX-License-Identifier: AGPL-3.0-only'));
ok('显形版权/SPDX 头', withHeader.length === ownSrc.length, withHeader.length + '/' + ownSrc.length + ' 个自有源文件');
for (const f of ['NOTICE', 'TRADEMARK.md', 'THIRD_PARTY.md']) ok('存在 ' + f, fs.existsSync(path.join(ROOT, f)));

// 2. 多层来源标记（只统计数量与解码结果，不打印具体位置）
const ZW_RE = /\u2060([\u200b\u200c]{8,})\u2060/g;
let zwFiles = 0, zwDecoded = 0;
for (const p of files) {
  if (/\.(png|jpg|webp|woff|ico|jar)$/.test(p) || rel(p).startsWith('third_party/')) continue;
  let t; try { t = fs.readFileSync(p, 'utf8'); } catch { continue; }
  let m, found = false;
  ZW_RE.lastIndex = 0;
  while ((m = ZW_RE.exec(t))) {
    found = true;
    const bits = m[1].replace(/\u200b/g, '0').replace(/\u200c/g, '1');
    let s = '';
    for (let i = 0; i + 8 <= bits.length; i += 8) s += String.fromCharCode(parseInt(bits.slice(i, i + 8), 2));
    if (s.startsWith('XC-ORIGIN-')) zwDecoded++;
  }
  if (found) zwFiles++;
}
ok('隐形标记（零宽序列）', zwDecoded >= 10, zwFiles + ' 个文件、解码成功 ' + zwDecoded + ' 处');
let constMarks = 0, phraseMarks = 0;
for (const p of files) {
  if (!/\.(js|java|css)$/.test(p) || rel(p).startsWith('third_party/')) continue;
  const t = fs.readFileSync(p, 'utf8');
  if (t.includes('__xcOriginMark_')) constMarks++;
  if (t.includes('源流有记')) phraseMarks++;
}
ok('隐形标记（唯一常量）', constMarks >= 5, constMarks + ' 处');
ok('隐形标记（独特措辞）', phraseMarks >= 4, phraseMarks + ' 处');

// 3. manifest 哈希
const manifestPath = path.join(ROOT, 'release-manifest.json');
if (!fs.existsSync(manifestPath)) {
  console.log('⚠️ 无 release-manifest.json（开发副本正常，官方发布包应附带）'); warn++;
} else {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  let bad = 0, missing = 0;
  for (const [name, hash] of Object.entries(manifest.files || {})) {
    const p = path.join(ROOT, name);
    if (!fs.existsSync(p)) { missing++; continue; }
    const h = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    if (h !== hash) bad++;
  }
  ok('manifest 文件哈希', bad === 0 && missing === 0,
    '共 ' + Object.keys(manifest.files || {}).length + ' 个文件，改动 ' + bad + '，缺失 ' + missing);
  // 4. 签名验真
  const sigPath = path.join(ROOT, 'release-manifest.sig');
  const pubPath = path.join(ROOT, 'keys/release-signing-public.pem');
  if (fs.existsSync(sigPath) && fs.existsSync(pubPath)) {
    const pub = crypto.createPublicKey(fs.readFileSync(pubPath, 'utf8'));
    const sig = Buffer.from(fs.readFileSync(sigPath, 'utf8').trim(), 'base64');
    const valid = crypto.verify(null, fs.readFileSync(manifestPath), pub, sig);
    ok('manifest 签名（官方公钥验签）', valid, valid ? '官方发布包' : '签名不符，可能被篡改或非官方包');
  } else {
    console.log('⚠️ 无签名/公钥，无法确认是否为官方发布包'); warn++;
  }
}
console.log(fail ? ('验真未通过：' + fail + ' 项失败') : ('验真通过' + (warn ? '（' + warn + ' 项警告）' : '')));
process.exit(fail || (strict && warn) ? 1 : 0);
