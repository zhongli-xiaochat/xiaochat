/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* fix1299 孤儿路由判定:静态提取后端全部路由(server.js 挂载表 × 各路由文件 Router)
   与前端 public/ 的路径引用比对,前端无引用者分类登记 docs/orphan-routes-1299.md。
   口径(保守,宁可少报不可误删):
   - 前端引用含完整路径、模板串、字符串拼接、文件内 const B/API 基址拼接;
   - 相对片段按后缀匹配(>=2 段),拼接尾巴按前缀匹配;方法不参与判定;
   - 动态注册(router[method] 等)无法静态提取者单独计数,不冒充已覆盖。
   本脚本只登记不删除任何路由。用法: node scripts/orphan-routes1299.js */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const walk = (dir, exts) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name), exts)
    : exts.some(x => e.name.endsWith(x)) ? [path.join(dir, e.name)] : []);

/* ---------- 后端路由提取 ---------- */
function fileRouters(file) {
  const src = read(file);
  const vars = new Set();
  for (const m of src.matchAll(/const\s+(\w+)\s*=\s*(?:express\s*\.\s*)?Router\s*\(\)/g)) vars.add(m[1]);
  for (const m of src.matchAll(/const\s+(\w+)\s*=\s*require\(['"]express['"]\)\.Router\s*\(\)/g)) vars.add(m[1]);
  const routes = {}; // var -> [{method,path,line}]
  for (const v of vars) routes[v] = [];
  const lines = src.split('\n');
  for (const v of vars) {
    const re = new RegExp('\\b' + v + '\\.(get|post|put|delete|patch|all|use)\\(\\s*([\'"`])((?:(?!\\2).)*)\\2', 'g');
    for (const m of src.matchAll(re)) {
      if (m[3].includes('${')) continue;
      routes[v].push({ method: m[1], path: m[3], line: src.slice(0, m.index).split('\n').length,
        snippet: (lines[src.slice(0, m.index).split('\n').length - 1] || '') + (lines[src.slice(0, m.index).split('\n').length] || '') });
    }
  }
  /* exports 映射 prop->var */
  const exportsMap = {};
  const expObj = /module\.exports\s*=\s*\{([^}]*)\}/.exec(src);
  if (expObj) {
    for (const part of expObj[1].split(',')) {
      const kv = /^\s*(\w+)\s*(?::\s*(\w+))?\s*$/.exec(part.replace(/\/\*.*?\*\//g, ''));
      if (kv && vars.has(kv[2] || kv[1])) exportsMap[kv[1]] = kv[2] || kv[1];
    }
  }
  const expVar = /module\.exports\s*=\s*(\w+)\s*;/.exec(src);
  if (expVar && vars.has(expVar[1])) exportsMap.__default = expVar[1];
  for (const m of src.matchAll(/exports\.(\w+)\s*=\s*(\w+)/g)) if (vars.has(m[2])) exportsMap[m[1]] = m[2];
  const dynamic = (src.match(/\b\w+\[(?:method|m|verb)\]\s*\(/g) || []).length;
  return { vars, routes, exportsMap, dynamic };
}

const serverSrc = read('src/server.js');
const varRequire = {}; // var -> {file, prop}
for (const m of serverSrc.matchAll(/const\s+(\w+)\s*=\s*require\(['"](\.\/routes\/[^'"]+)['"]\)(?:\.(\w+))?/g)) {
  varRequire[m[1]] = { file: 'src/' + m[2].slice(2) + '.js', prop: m[3] || '__default' };
}
const mounts = []; // {prefix,file,prop}
for (const m of serverSrc.matchAll(/app\.use\(\s*(?:'([^']+)'|"([^"]+)")?\s*,?\s*require\(['"](\.\/routes\/[^'"]+)['"]\)(?:\.(\w+))?/g)) {
  mounts.push({ prefix: m[1] || m[2] || '', file: 'src/' + m[3].slice(2) + '.js', prop: m[4] || '__default' });
}
for (const m of serverSrc.matchAll(/app\.use\(\s*(?:'([^']+)'|"([^"]+)")\s*,\s*(\w+)(?:\.(\w+))?\s*\)/g)) {
  const vr = varRequire[m[3]];
  if (vr) mounts.push({ prefix: m[1] || m[2] || '', file: vr.file, prop: m[4] || vr.prop });
}
const backend = [];
const unresolvedMounts = [];
let dynamicCount = 0;
const cache = {};
for (const mt of mounts) {
  if (!fs.existsSync(path.join(ROOT, mt.file))) { unresolvedMounts.push(mt); continue; }
  cache[mt.file] = cache[mt.file] || fileRouters(mt.file);
  const fr = cache[mt.file];
  dynamicCount += 0; // per-file dynamic counted once below
  /* 仅默认导出可回退到唯一 Router;具名中间件(safeJson/ipGuard 等)挂载不是路由,勿误报裸路径 */
  const varName = fr.exportsMap[mt.prop] || (mt.prop === '__default' && fr.vars.size === 1 ? [...fr.vars][0] : null);
  if (!varName || !fr.routes[varName]) { unresolvedMounts.push({ ...mt, why: 'exports 无 ' + mt.prop }); continue; }
  for (const r of fr.routes[varName]) {
    if (r.method === 'use') continue; // 中间件挂载非路由
    backend.push({ method: r.method.toUpperCase(),
      path: (mt.prefix + (r.path === '/' ? '' : r.path)) || '/',
      file: mt.file, line: r.line, snippet: r.snippet });
  }
}
for (const f of Object.keys(cache)) dynamicCount += cache[f].dynamic;
/* server.js 直挂路由 */
for (const m of serverSrc.matchAll(/\bapp\.(get|post|put|delete|patch|all)\(\s*'([^']+)'/g)) {
  backend.push({ method: m[1].toUpperCase(), path: m[2], file: 'src/server.js',
    line: serverSrc.slice(0, m.index).split('\n').length, snippet: '' });
}
/* 去重(同方法同路径多挂载只记一条,保留首个出处) */
const seen = new Set();
const routes = backend.filter(r => {
  const k = r.method + ' ' + r.path;
  if (seen.has(k)) return false;
  seen.add(k); return true;
});

/* ---------- 前端引用提取 ---------- */
const segOf = p => String(p).split('?')[0].split('/').filter(Boolean)
  .map(s => (s.startsWith(':') || s === '*' || /^\d+$/.test(s) || s.includes('${')) ? '*' : s);
const patterns = []; // {segs, full:boolean, tail:boolean}
for (const f of walk('public', ['.js', '.html'])) {
  const src = read(f);
  const baseM = /const\s+(?:B|BASE|API|API_BASE|PREFIX)\s*=\s*'(\/[^']+)'/.exec(src);
  const base = baseM ? baseM[1] : '';
  const addPat = (raw, tail) => {
    let p = raw.replace(/\$\{[^}]*\}/g, '/*').replace(/\/+$/, '');
    if (!p.startsWith('/')) return;
    const segs = segOf(p);
    if (!segs.length) return;
    patterns.push({ segs, tail: !!tail });
    if (base && !p.startsWith('/api') && !p.startsWith('/admin')) {
      patterns.push({ segs: segOf(base + p), tail: !!tail });
    }
  };
  /* 字符串拼接 'a' + x + 'b' 先拼成一条 */
  const consumed = [];
  for (const m of src.matchAll(/(['"`])(\/[^'"`]*)\1((?:\s*\+\s*[^+'"`;]+?\s*\+\s*(['"`])[^'"`]*\4)+)/g)) {
    let joined = m[2];
    for (const part of m[3].matchAll(/\+\s*[^+'"`;]+?\s*\+\s*(['"`])([^'"`]*)\1/g)) joined += '/*' + part[2];
    addPat(joined, false);
    consumed.push([m.index, m.index + m[0].length]);
  }
  for (const m of src.matchAll(/(['"`])(\/[A-Za-z0-9_\-./${}]+)\1/g)) {
    if (consumed.some(([a, b]) => m.index >= a && m.index < b)) continue;
    addPat(m[2], m[2].endsWith('/'));
  }
}
const segMatch = (a, b) => a === '*' || b === '*' || a === b;
function referenced(routeSegs) {
  for (const p of patterns) {
    const ps = p.segs;
    if (ps.length === routeSegs.length && ps.every((s, i) => segMatch(s, routeSegs[i]))) return true;
    if (ps.length >= 2 && ps.length < routeSegs.length) {
      const off = routeSegs.length - ps.length;
      if (ps.every((s, i) => segMatch(s, routeSegs[off + i]))) return true; // 后缀(相对基址)
      if (p.tail && ps.every((s, i) => segMatch(s, routeSegs[i]))) return true; // 拼接前缀
    }
  }
  return false;
}

/* ---------- 分类 ---------- */
const KEEP_RE = /(health|version|openapi|csrf|rum|report|error|webhook|callback|notify|push|subscribe|agreement|changelog|captcha|refresh|logout|upload|download|export|backup|restore|share|tree|manifest|socket|pay-submit|qrcode|public|guest|patrol|cron|sync|heartbeat|ping)/i;
const DANGER_RE = /(test|debug|mock|seed|reset|grant|mint|cheat|backdoor|impersonate|sudo|clean|purge|wipe|drop|force|override|bypass|recharge|withdraw|refund|free[-_]?coins?|add[-_]?money)/i;
let testRefs = '';
for (const f of [...walk('scripts', ['.js']), ...walk('docs', ['.md'])]) {
  try { testRefs += read(f); } catch {}
}
for (const f of fs.readdirSync(ROOT).filter(n => /^test-.*\.js$/.test(n))) testRefs += read(f);

const orphans = [];
for (const r of routes) {
  if (referenced(segOf(r.path))) continue;
  const inTests = testRefs.includes(r.path.replace(/:[A-Za-z0-9_]+/g, ''));
  let cat, why;
  if (/410|已下线|deprecated/i.test(r.snippet)) { cat = '已下线'; why = '处理函数回 410/标注下线,保留占位防旧客户端误报'; }
  else if (DANGER_RE.test(r.path) && r.method !== 'GET') { cat = '危险待审'; why = '写操作且路径含测试/重置/发放类关键词,需站长确认是否仍需保留'; }
  else if (KEEP_RE.test(r.path)) { cat = '合理保留'; why = '外部回调/探活/上报/导出/公开分享类,前端不直连属正常'; }
  else if (inTests) { cat = '测试引用待确认'; why = '前端无引用但测试/脚本/文档有引用,可能是运维/兼容接口或仅测试覆盖的纸壳子,删除前人工确认'; }
  else { cat = '疑似孤儿待确认'; why = '前端与测试均无引用,删除前须查 APK 原生层与外部调用方'; }
  orphans.push({ ...r, cat, why });
}
const byCat = {};
for (const o of orphans) (byCat[o.cat] = byCat[o.cat] || []).push(o);

const md = [];
md.push('# 孤儿路由登记（fix1299）');
md.push('');
md.push('生成：`node scripts/orphan-routes1299.js`（静态判定，只登记不删除）。');
md.push('');
md.push(`- 后端路由（静态提取、去重）：**${routes.length}** 条（挂载 ${mounts.length} 处，未解析挂载 ${unresolvedMounts.length} 处，动态注册 ${dynamicCount} 处无法静态提取）`);
md.push(`- 前端引用模式（public/ 完整路径+模板串+拼接+基址）：**${patterns.length}** 条`);
md.push(`- 前端无引用：**${orphans.length}** 条`);
for (const [cat, list] of Object.entries(byCat)) md.push(`  - ${cat}：${list.length} 条`);
md.push('');
md.push('判定口径：相对片段按后缀匹配、拼接按前缀匹配、方法不参与判定（保守少报）；');
md.push('APK 原生层、外部系统回调、站长手工调用不在 public/ 内，删除前必须另行核对。');
md.push('');
for (const cat of ['危险待审', '已下线', '疑似孤儿待确认', '测试引用待确认', '合理保留']) {
  const list = byCat[cat] || [];
  if (!list.length) continue;
  md.push(`## ${cat}（${list.length}）`);
  md.push('');
  md.push('| 方法 | 路径 | 出处 | 说明 |');
  md.push('|---|---|---|---|');
  for (const o of list.sort((a, b) => a.path.localeCompare(b.path))) {
    md.push(`| ${o.method} | \`${o.path}\` | ${o.file}:${o.line} | ${o.why} |`);
  }
  md.push('');
}
if (unresolvedMounts.length) {
  md.push('## 未解析挂载（均为具名中间件挂载，非路由；静态提取盲区说明）');
  md.push('');
  for (const u of unresolvedMounts) md.push(`- \`${u.prefix}\` ← ${u.file} .${u.prop}${u.why ? '（' + u.why + '）' : ''}`);
  md.push('');
}
fs.writeFileSync(path.join(ROOT, 'docs/orphan-routes-1299.md'), md.join('\n'));
console.log(JSON.stringify({ routes: routes.length, mounts: mounts.length,
  unresolved: unresolvedMounts.length, dynamic: dynamicCount,
  patterns: patterns.length, orphans: orphans.length,
  byCat: Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, v.length])) }, null, 1));
