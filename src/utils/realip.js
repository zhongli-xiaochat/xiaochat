/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (26) 真实客户端 IP 解析 —— 接入 Cloudflare 后的口径改造。
// 背景：站点经 1Panel nginx 反代；接入 CF 后链路是 用户 → Cloudflare → nginx → 本服务。
// 若继续用连接对端 IP，限流/黑名单/审计记到的全是 CF 或 nginx 的地址；若无条件信任
// X-Forwarded-For，直连者可任意伪造。故按「可信跳」规则解析：
//   1) 直连对端 ∈ Cloudflare 官方段 → 信任 CF-Connecting-IP，其次 XFF 首跳；
//   2) 直连对端是本机/内网反代（nginx）→ 沿 XFF 自右向左跳过可信跳（CF 段/内网/回环），
//      第一个不可信地址即真实客户端；链中出现 CF 跳且请求带 CF-Connecting-IP 时优先用它
//      （伪造的左侧 XFF 条目会被忽略）；
//   3) 其它公网直连对端 → 一律忽略全部转发头，用对端 IP（防伪造）。
// CF 段来源：Cloudflare 官方 https://www.cloudflare.com/ips（2026-12-05 抓取）。
// 覆盖顺序：环境变量 XC_CF_IP_RANGES > 站点设置 cf_ip_ranges > 内置列表（逗号分隔 CIDR）。
// 本机反代信任可由 XC_TRUST_LOCAL_PROXY=0 关闭（关闭后仅 CF 直连与对端 IP 被信任）。
const db = require('../db');

const BUILTIN_CF = [
  // IPv4（cloudflare.com/ips-v4）
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22',
  '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
  '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  // IPv6（cloudflare.com/ips-v6）
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32',
  '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];

/* ---------------- IP 基础工具 ---------------- */
function normalize(ip) {
  let s = String(ip || '').trim();
  if (!s) return '';
  if (s.startsWith('::ffff:')) s = s.slice(7);
  // XFF 条目偶带端口（仅处理 IPv4:port 形态）
  if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(s)) s = s.split(':')[0];
  return s;
}
function ipToBigInt(ip) {
  const s = normalize(ip);
  if (!s) return null;
  if (s.includes('.')) {
    const p = s.split('.');
    if (p.length !== 4) return null;
    let v = 0n;
    for (const part of p) {
      const n = Number(part);
      if (!Number.isInteger(n) || n < 0 || n > 255 || String(n) !== String(part).replace(/^0+(?=\d)/, '')) return null;
      v = (v << 8n) | BigInt(n);
    }
    return { v, bits: 32 };
  }
  // IPv6：展开 ::
  let left = s, right = '';
  const idx = s.indexOf('::');
  if (idx >= 0) { left = s.slice(0, idx); right = s.slice(idx + 2); }
  const lp = left ? left.split(':') : [];
  const rp = right ? right.split(':') : [];
  // 末段嵌入 IPv4 的形态（如 ::ffff:1.2.3.4 已在 normalize 处理；其余罕见形态不支持）
  if (lp.some(x => x.includes('.')) || rp.some(x => x.includes('.'))) return null;
  const miss = 8 - lp.length - rp.length;
  if (miss < 0) return null;
  const parts = [...lp, ...Array(idx >= 0 ? miss : 0).fill('0'), ...rp];
  if (parts.length !== 8) return null;
  let v = 0n;
  for (const h of parts) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(h)) return null;
    v = (v << 16n) | BigInt(parseInt(h, 16));
  }
  return { v, bits: 128 };
}
function parseCidr(c) {
  const [ip, pre] = String(c || '').trim().split('/');
  const b = ipToBigInt(ip || '');
  if (!b) return null;
  const prefix = pre === undefined ? b.bits : parseInt(pre, 10);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > b.bits) return null;
  return { base: b.v, bits: b.bits, prefix };
}
function inCidr(ip, cidr) {
  const b = ipToBigInt(ip);
  if (!b || !cidr || b.bits !== cidr.bits) return false;
  if (cidr.prefix === 0) return true;
  const shift = BigInt(cidr.bits - cidr.prefix);
  return (b.v >> shift) === (cidr.base >> shift);
}
function inRanges(ip, ranges) { return ranges.some(r => inCidr(ip, r)); }

const LOCAL_CIDRS = [
  '127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16',
  '::1/128', 'fc00::/7', 'fe80::/10',
].map(parseCidr).filter(Boolean);
function isLocalOrPrivate(ip) { return inRanges(normalize(ip), LOCAL_CIDRS); }

/* ---------------- CF 段（可配） ---------------- */
let _cache = { src: null, ranges: null };
function cfRangeSource() {
  if (process.env.XC_CF_IP_RANGES) return 'env:' + process.env.XC_CF_IP_RANGES;
  try {
    const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get('cf_ip_ranges');
    if (r && r.value && r.value.trim()) return 'db:' + r.value.trim();
  } catch {}
  return 'builtin';
}
function getCfRanges() {
  const src = cfRangeSource();
  if (_cache.src === src && _cache.ranges) return _cache.ranges;
  const list = src === 'builtin' ? BUILTIN_CF : src.slice(src.indexOf(':') + 1).split(',');
  const ranges = list.map(parseCidr).filter(Boolean);
  _cache = { src, ranges: ranges.length ? ranges : BUILTIN_CF.map(parseCidr).filter(Boolean) };
  return _cache.ranges;
}
function trustLocalProxy() { return process.env.XC_TRUST_LOCAL_PROXY !== '0'; }

/* ---------------- 核心解析 ---------------- */
function resolveFromParts(headers, peerRaw) {
  const h = headers || {};
  const peer = normalize(peerRaw || '');
  if (!peer) return '';
  const ranges = getCfRanges();
  const cfIp = normalize(h['cf-connecting-ip'] || '');
  const cfIpValid = cfIp && ipToBigInt(cfIp) ? cfIp : '';
  const xff = String(h['x-forwarded-for'] || '').split(',').map(normalize).filter(Boolean);

  // 1) 对端就是 CF
  if (inRanges(peer, ranges)) return cfIpValid || xff[0] || peer;

  // 2) 对端是可信本机/内网反代：沿 XFF 自右向左跳过可信跳
  if (isLocalOrPrivate(peer) && trustLocalProxy()) {
    if (!xff.length) return peer; // 无链信息无从证明经 CF 回源，只能用对端
    // 仅当 XFF 最右非本机跳确为 CF 时才信任 CF 头（防直连 nginx 伪造 XFF+CF 头）
    let rightmost = '';
    for (let i = xff.length - 1; i >= 0; i--) { if (!isLocalOrPrivate(xff[i])) { rightmost = xff[i]; break; } }
    if (cfIpValid && rightmost && inRanges(rightmost, ranges)) return cfIpValid;
    for (let i = xff.length - 1; i >= 0; i--) {
      const x = xff[i];
      if (inRanges(x, ranges) || isLocalOrPrivate(x)) continue;
      return x;
    }
    return xff[0] || peer;
  }

  // 3) 公网直连：一律不信任转发头
  return peer;
}

function middleware(req, res, next) {
  let ip = '';
  try { ip = resolveFromParts(req.headers, req.socket && req.socket.remoteAddress); } catch { ip = normalize(req.socket && req.socket.remoteAddress); }
  req.clientIp = ip;
  try { Object.defineProperty(req, 'ip', { value: ip, configurable: true, writable: true }); } catch {}
  next();
}

module.exports = {
  middleware, resolveFromParts,
  _test: { normalize, ipToBigInt, parseCidr, inRanges, isLocalOrPrivate, getCfRanges, BUILTIN_CF },
};
