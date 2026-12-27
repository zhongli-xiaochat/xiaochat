/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.23.56 APK 签名校验（纯 Node，服务器无 apksigner 也能验）：
   解析 APK Signing Block v2/v3，复算内容摘要、验签名、提取证书 SHA-256 指纹，
   并解析二进制 AndroidManifest 的包名/versionCode/versionName 与声明对账。
   任一环节不符即拒绝（fail-closed），普通 ZIP 改名 .apk 过不了。 */
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');

const DEFAULT_CERT_SHA256 = ''; // 开源版不内置任何站点的签名指纹；部署者用 XC_APK_CERT_SHA256 配置自己的证书指纹，未配置时 APK 上传校验 fail-closed
const V2_ID = 0x7109871a, V3_ID = 0xf05368c0, V31_ID = 0x1b93ad61;
const SIG_ALGS = {
  0x0101: { hash: 'sha256', pad: 'pss' }, 0x0102: { hash: 'sha512', pad: 'pss' },
  0x0103: { hash: 'sha256', pad: 'pkcs1' }, 0x0104: { hash: 'sha512', pad: 'pkcs1' },
  0x0201: { hash: 'sha256', pad: 'ecdsa' }, 0x0202: { hash: 'sha512', pad: 'ecdsa' },
  0x0301: { hash: 'sha256', pad: 'dsa' },
};
function expectedCert() {
  return String(process.env.XC_APK_CERT_SHA256 || DEFAULT_CERT_SHA256).toLowerCase().replace(/[^0-9a-f]/g, '');
}
function readAt(fd, buf, pos) {
  let off = 0;
  while (off < buf.length) {
    const n = fs.readSync(fd, buf, off, buf.length - off, pos + off);
    if (!n) break;
    off += n;
  }
  return off;
}
function findEocd(fd, fileSize) {
  const tailLen = Math.min(fileSize, 65557);
  const tail = Buffer.alloc(tailLen);
  readAt(fd, tail, fileSize - tailLen);
  for (let i = tailLen - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) {
      const commentLen = tail.readUInt16LE(i + 20);
      if (i + 22 + commentLen === tailLen) {
        return {
          offset: fileSize - tailLen + i,
          cdSize: tail.readUInt32LE(i + 12),
          cdOffset: tail.readUInt32LE(i + 16),
          entries: tail.readUInt16LE(i + 10),
          raw: Buffer.from(tail.subarray(i, i + 22 + commentLen)),
        };
      }
    }
  }
  return null;
}
function parseCentralDirectory(fd, eocd) {
  const cd = Buffer.alloc(eocd.cdSize);
  readAt(fd, cd, eocd.cdOffset);
  const entries = [];
  let p = 0;
  while (p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50) {
    const method = cd.readUInt16LE(p + 10);
    const compSize = cd.readUInt32LE(p + 20);
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    const localOffset = cd.readUInt32LE(p + 42);
    const name = cd.toString('utf8', p + 46, p + 46 + nameLen);
    entries.push({ name, method, compSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
function parseSigningBlock(fd, eocd) {
  if (eocd.cdOffset < 32) return null;
  const footer = Buffer.alloc(24);
  readAt(fd, footer, eocd.cdOffset - 24);
  if (footer.toString('ascii', 8, 24) !== 'APK Sig Block 42') return null;
  const blockSize = Number(footer.readBigUInt64LE(0));
  const blockStart = eocd.cdOffset - (blockSize + 8);
  if (blockStart < 0 || blockSize > 64 * 1024 * 1024) return null;
  const head = Buffer.alloc(8);
  readAt(fd, head, blockStart);
  if (Number(head.readBigUInt64LE(0)) !== blockSize) return null;
  const pairsBuf = Buffer.alloc(blockSize - 24);
  readAt(fd, pairsBuf, blockStart + 8);
  const pairs = new Map();
  let p = 0;
  while (p + 12 <= pairsBuf.length) {
    const len = Number(pairsBuf.readBigUInt64LE(p));
    if (len < 4 || p + 8 + len > pairsBuf.length) break;
    const id = pairsBuf.readUInt32LE(p + 8);
    pairs.set(id, pairsBuf.subarray(p + 12, p + 8 + len));
    p += 8 + len;
  }
  return { blockStart, pairs };
}
/* APK 内容摘要：1MB 分块，块摘要 SHA256(0xA5||len||chunk)，顶层 SHA256(0x5A||count||块摘要串) */
function contentDigest(fd, blockStart, eocd, hashName) {
  const sections = [[0, blockStart], [eocd.cdOffset, eocd.offset]];
  const eocdMod = Buffer.from(eocd.raw);
  eocdMod.writeUInt32LE(blockStart, 16);
  const chunkDigests = [];
  let pending = Buffer.alloc(0);
  const feed = (buf) => {
    pending = pending.length ? Buffer.concat([pending, buf]) : buf;
    while (pending.length >= 1048576) {
      const chunk = pending.subarray(0, 1048576);
      const h = crypto.createHash(hashName);
      h.update(Buffer.from([0xa5]));
      const lenBuf = Buffer.alloc(4); lenBuf.writeUInt32LE(chunk.length);
      h.update(lenBuf); h.update(chunk);
      chunkDigests.push(h.digest());
      pending = pending.subarray(1048576);
    }
  };
  const readBuf = Buffer.alloc(1048576);
  for (const [start, end] of sections) {
    let pos = start;
    while (pos < end) {
      const want = Math.min(readBuf.length, end - pos);
      const n = readAt(fd, readBuf.subarray(0, want), pos);
      if (!n) break;
      feed(Buffer.from(readBuf.subarray(0, n)));
      pos += n;
    }
    // 段尾尾块单独成块
    if (pending.length) {
      const h = crypto.createHash(hashName);
      h.update(Buffer.from([0xa5]));
      const lenBuf = Buffer.alloc(4); lenBuf.writeUInt32LE(pending.length);
      h.update(lenBuf); h.update(pending);
      chunkDigests.push(h.digest());
      pending = Buffer.alloc(0);
    }
  }
  // 每段独立分块：段尾不足 1MB 的尾块单独成块，不与下一段拼接
  const flushSection = () => {
    if (!pending.length) return;
    const h = crypto.createHash(hashName);
    h.update(Buffer.from([0xa5]));
    const lenBuf = Buffer.alloc(4); lenBuf.writeUInt32LE(pending.length);
    h.update(lenBuf); h.update(pending);
    chunkDigests.push(h.digest());
    pending = Buffer.alloc(0);
  };
  feed(eocdMod);
  flushSection();
  if (!chunkDigests.length) {
    const h = crypto.createHash(hashName);
    h.update(Buffer.from([0xa5]));
    const lenBuf = Buffer.alloc(4); lenBuf.writeUInt32LE(pending.length);
    h.update(lenBuf); h.update(pending);
    chunkDigests.push(h.digest());
  }
  const top = crypto.createHash(hashName);
  top.update(Buffer.from([0x5a]));
  const cnt = Buffer.alloc(4); cnt.writeUInt32LE(chunkDigests.length);
  top.update(cnt);
  for (const d of chunkDigests) top.update(d);
  return top.digest();
}
function lpSeq(buf) { // length-prefixed sequence -> [entries]
  const out = [];
  let p = 0;
  while (p + 4 <= buf.length) {
    const len = buf.readUInt32LE(p);
    if (p + 4 + len > buf.length) break;
    out.push(buf.subarray(p + 4, p + 4 + len));
    p += 4 + len;
  }
  return out;
}
function readLp(buf, pos) {
  if (pos + 4 > buf.length) return null;
  const len = buf.readUInt32LE(pos);
  if (pos + 4 + len > buf.length) return null;
  return { data: buf.subarray(pos + 4, pos + 4 + len), next: pos + 4 + len };
}
function verifySigner(signerBuf, isV3, fd, blockStart, eocd, digestCache) {
  let body = signerBuf;
  // apksigner 产物有额外一层长度前缀，逐层展开到字段级
  for (;;) { const inner = lpSeq(body); if (inner.length === 1 && inner[0].length < body.length) body = inner[0]; else break; }
  const sdField = readLp(body, 0);
  if (!sdField) return { ok: false, why: '签名结构不完整' };
  const signedData = sdField.data;
  let pos = sdField.next;
  if (isV3) pos += 8; // minSDK + maxSDK（裸 uint32）
  const sigField = readLp(body, pos);
  const keyField = sigField && readLp(body, sigField.next);
  if (!sigField || !keyField) return { ok: false, why: '签名结构不完整' };
  const signatures = lpSeq(sigField.data);
  const publicKeyDer = keyField.data;
  const digField = readLp(signedData, 0);
  const certField = digField && readLp(signedData, digField.next);
  if (!digField || !certField) return { ok: false, why: 'signed-data 不完整' };
  const digests = lpSeq(digField.data);
  const certs = lpSeq(certField.data);
  if (!certs.length) return { ok: false, why: '无签名证书' };
  const certSha256 = crypto.createHash('sha256').update(certs[0]).digest('hex');
  let digestOk = false, sigOk = false, algUsed = 0;
  for (const sigEntry of signatures) {
    if (sigEntry.length < 8) continue;
    const algId = sigEntry.readUInt32LE(0);
    const alg = SIG_ALGS[algId];
    if (!alg) continue;
    const sig = sigEntry.subarray(4 + 4, 4 + 4 + sigEntry.readUInt32LE(4));
    // 内容摘要比对（同算法）
    for (const dEntry of digests) {
      if (dEntry.length < 8 || dEntry.readUInt32LE(0) !== algId) continue;
      const want = dEntry.subarray(8, 8 + dEntry.readUInt32LE(4));
      if (!digestCache[alg.hash]) digestCache[alg.hash] = contentDigest(fd, blockStart, eocd, alg.hash);
      if (want.length === digestCache[alg.hash].length && crypto.timingSafeEqual(want, digestCache[alg.hash])) digestOk = true;
    }
    try {
      const key = crypto.createPublicKey({ key: publicKeyDer, format: 'der', type: 'spki' });
      const opts = { key };
      if (alg.pad === 'pss') {
        opts.padding = crypto.constants.RSA_PKCS1_PSS_PADDING;
        opts.saltLength = alg.hash === 'sha256' ? 32 : 64;
        opts.mgf1Hash = alg.hash;
      } else if (alg.pad === 'pkcs1') opts.padding = crypto.constants.RSA_PKCS1_PADDING;
      if (crypto.verify(alg.hash, signedData, opts, sig)) { sigOk = true; algUsed = algId; }
    } catch {}
  }
  return { ok: digestOk && sigOk, digestOk, sigOk, certSha256, algUsed };
}
/* 二进制 AndroidManifest 最小解析：取 manifest 元素 package/versionCode/versionName */
function parseManifest(buf) {
  if (buf.length < 8 || buf.readUInt16LE(0) !== 0x0003) return null;
  let strings = [];
  let p = 8;
  const readStrPool = (chunk) => {
    const count = chunk.readUInt32LE(8);
    const flags = chunk.readUInt32LE(16);
    const stringsStart = chunk.readUInt32LE(20);
    const utf8 = !!(flags & 0x100);
    const out = [];
    for (let i = 0; i < count; i++) {
      const off = chunk.readUInt32LE(28 + i * 4);
      const sp = stringsStart + off;
      if (utf8) {
        let q = sp;
        const skipLen = () => { const b0 = chunk[q++]; if (b0 & 0x80) q++; };
        skipLen(); skipLen();
        let end = q; while (end < chunk.length && chunk[end] !== 0) end++;
        out.push(chunk.toString('utf8', q, end));
      } else {
        let len = chunk.readUInt16LE(sp); let q = sp + 2;
        if (len & 0x8000) { len = ((len & 0x7fff) << 16) | chunk.readUInt16LE(q); q += 2; }
        out.push(chunk.toString('utf16le', q, q + len * 2));
      }
    }
    return out;
  };
  while (p + 8 <= buf.length) {
    const type = buf.readUInt16LE(p);
    const headerSize = buf.readUInt16LE(p + 2);
    const size = buf.readUInt32LE(p + 4);
    if (!size || p + size > buf.length + 8) break;
    const chunk = buf.subarray(p, Math.min(buf.length, p + size));
    if (type === 0x0001) strings = readStrPool(chunk);
    else if (type === 0x0102) { // start element
      const nameIdx = chunk.readUInt32LE(20);
      const attrStart = chunk.readUInt16LE(24);
      const attrSize = chunk.readUInt16LE(26);
      const attrCount = chunk.readUInt16LE(28);
      if (strings[nameIdx] === 'manifest') {
        const out = {};
        for (let i = 0; i < attrCount; i++) {
          const ap = 16 + attrStart + i * attrSize;
          const aName = strings[chunk.readUInt32LE(ap + 4)];
          const rawVal = chunk.readUInt32LE(ap + 8);
          const dataType = chunk[ap + 15];
          const data = chunk.readUInt32LE(ap + 16);
          const val = rawVal !== 0xffffffff ? strings[rawVal] : (dataType === 0x10 || dataType === 0x11 ? data : strings[data]);
          if (aName === 'package') out.package = String(val || '');
          else if (aName === 'versionCode') out.versionCode = Number(val) || 0;
          else if (aName === 'versionName') out.versionName = String(val || '');
        }
        return out;
      }
    }
    p += size;
  }
  return null;
}
function readEntry(fd, entry) {
  const head = Buffer.alloc(30);
  readAt(fd, head, entry.localOffset);
  if (head.readUInt32LE(0) !== 0x04034b50) return null;
  const nameLen = head.readUInt16LE(26), extraLen = head.readUInt16LE(28);
  const dataPos = entry.localOffset + 30 + nameLen + extraLen;
  const comp = Buffer.alloc(entry.compSize);
  readAt(fd, comp, dataPos);
  if (entry.method === 0) return comp;
  if (entry.method === 8) return zlib.inflateRawSync(comp);
  return null;
}
function verifyApk(filePath, opts = {}) {
  const result = { ok: false, package: '', versionCode: 0, versionName: '', certSha256: '', schemes: [], errors: [] };
  let fd;
  try {
    const st = fs.statSync(filePath);
    fd = fs.openSync(filePath, 'r');
    const eocd = findEocd(fd, st.size);
    if (!eocd) { result.errors.push('不是有效的 ZIP/APK（无中央目录）'); return result; }
    const entries = parseCentralDirectory(fd, eocd);
    const manifestEntry = entries.find(e => e.name === 'AndroidManifest.xml');
    if (!manifestEntry) { result.errors.push('包内无 AndroidManifest.xml'); return result; }
    const manifest = parseManifest(readEntry(fd, manifestEntry) || Buffer.alloc(0));
    if (!manifest || !manifest.package) { result.errors.push('AndroidManifest 解析失败'); return result; }
    result.package = manifest.package;
    result.versionCode = manifest.versionCode || 0;
    result.versionName = manifest.versionName || '';
    const block = parseSigningBlock(fd, eocd);
    if (!block) { result.errors.push('无 APK Signing Block（未签名或仅 v1 签名）'); return result; }
    const digestCache = {};
    let verified = null;
    for (const [id, isV3, label] of [[V3_ID, true, 'v3'], [V31_ID, true, 'v3.1'], [V2_ID, false, 'v2']]) {
      const val = block.pairs.get(id);
      if (!val) continue;
      const signers = lpSeq(val);
      for (const signer of signers) {
        const r = verifySigner(signer, isV3, fd, block.blockStart, eocd, digestCache);
        if (r.certSha256 && !result.certSha256) result.certSha256 = r.certSha256;
        if (r.ok) { result.schemes.push(label); if (!verified) verified = r; }
        else result.errors.push(label + ' 签名校验未通过（摘要' + (r.digestOk ? '对' : '不对') + '/签名' + (r.sigOk ? '对' : '不对') + '）');
      }
    }
    if (!verified) { if (!result.errors.length) result.errors.push('无可验证的 v2/v3 签名'); return result; }
    result.certSha256 = verified.certSha256;
    const wantCert = String(opts.expectedCertSha256 || expectedCert()).toLowerCase();
    if (wantCert && result.certSha256 !== wantCert) {
      result.errors.push('签名证书与本站发布证书不一致');
      return result;
    }
    if (opts.expectedPackage && result.package !== opts.expectedPackage) {
      result.errors.push('包名不符：包内为 ' + result.package + '，应为 ' + opts.expectedPackage);
      return result;
    }
    if (opts.expectedVersionCode && result.versionCode !== Number(opts.expectedVersionCode)) {
      result.errors.push('版本号不符：包内 versionCode=' + result.versionCode + '，填写为 ' + opts.expectedVersionCode);
      return result;
    }
    if (opts.expectedVersionName && result.versionName !== String(opts.expectedVersionName)) {
      result.errors.push('版本名不符：包内为 ' + result.versionName + '，填写为 ' + opts.expectedVersionName);
      return result;
    }
    result.ok = true;
    result.errors = [];
    return result;
  } catch (e) {
    result.errors.push('APK 校验异常：' + e.message);
    return result;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}
module.exports = { verifyApk, expectedCert, DEFAULT_CERT_SHA256 };
