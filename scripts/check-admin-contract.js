/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (v1.14.0) 全后台接口契约扫描：
 * 扫描 public/admin/*.js 中所有 api()/afetch()/fetch()/o4Export() 调用路径
 * （含 B/API 等基址常量、模板字面量 ${id}、字符串拼接 '/x/' + id + '/y'），
 * 与 src/server.js 挂载表 + src/routes/*.js 已注册路由比对，输出缺失清单。
 * 用法：node scripts/check-admin-contract.js [--json]
 * 退出码：0=零缺失；1=有缺失（CI/专项测试可直接断言）。
 * 白名单：确属废弃/非接口调用的在 WHITELIST 注明原因，命中白名单不计缺失但会列出。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

/* 白名单：{ method, pattern(归一化路径，:param 通配一段), reason }
 * 只放确属废弃调用或静态资源/下载直链等非 /admin/api 路由的条目。 */
const WHITELIST = [
  // 例：{ method: 'GET', pattern: '/admin/api/legacy/x', reason: '已废弃，前端保留兜底 catch' },
];

/* ---------- 路径归一化：去 query/hash，${..}/:xxx/纯数字段统一成 :param ---------- */
function normalize(p) {
  p = String(p || '').split('?')[0].split('#')[0];
  p = p.replace(/\$\{[^}]*\}/g, ':param');
  if (!p.startsWith('/')) p = '/' + p;
  p = p.replace(/\/{2,}/g, '/');
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p.split('/').map(seg => {
    if (!seg) return seg;
    if (seg.startsWith(':')) return ':param';
    if (/^\d+$/.test(seg)) return ':param';
    return seg;
  }).join('/');
}
function pathMatches(pattern, p) {
  const a = pattern.split('/'), b = p.split('/');
  if (a.length !== b.length) return false;
  return a.every((seg, i) => seg === ':param' || b[i] === ':param' || seg === b[i]);
}

/* 解析调用的第一个参数表达式（字符串字面量/模板/基址变量/拼接），返回路径或 null。
 * src 为 '(' 之后的子串。 */
function parsePathExpr(src, bases) {
  let i = 0, out = '', sawAny = false;
  const skipWs = () => { while (i < src.length && /\s/.test(src[i])) i++; };
  for (;;) {
    skipWs();
    const ch = src[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const end = src.indexOf(ch, i + 1);
      if (end < 0) return null;
      out += src.slice(i + 1, end).replace(/\$\{[^}]*\}/g, ':param');
      i = end + 1; sawAny = true;
    } else if (/[A-Za-z_$]/.test(ch || '')) {
      const m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i));
      const name = m[0]; i += name.length;
      skipWs();
      if (src[i] === '(') {
        if (name === '$' || name === 'jQuery') {
          // $('suId').value / document.getElementById 式取值拼接 = 路径参数段
          let depth = 0;
          while (i < src.length) { if (src[i] === '(') depth++; else if (src[i] === ')' && --depth === 0) { i++; break; } i++; }
          while (src[i] === '.') { const mm = /^\.[\w$]+/.exec(src.slice(i)); if (!mm) break; i += mm[0].length; }
          if (sawAny) out += ':param'; else return null;
          sawAny = true;
        } else if (name === 'encodeURIComponent' || name === 'encodeURI') {
          // 路径参数段：跳过平衡括号
          let depth = 0;
          while (i < src.length) { if (src[i] === '(') depth++; else if (src[i] === ')' && --depth === 0) { i++; break; } i++; }
          if (sawAny) out += ':param'; else return null;
          sawAny = true;
        } else break; // qs({...}) 等函数调用是 query 拼接，结束
      } else if (['qs', 'query', 'queryString'].includes(name)) {
        break; // '/x' + qs 变量：query 串，不进路径
      } else if (['path', 'suffix', 'url'].includes(name) && sawAny) {
        return null; // helper 定义体 fetch(BASE + path)：不是具体调用
      }
      if (bases[name]) out += bases[name];
      else if (sawAny) out += ':param'; // 拼接中的变量段 = 路径参数
      else return null; // 首段是未知变量，无法静态确定
      sawAny = true;
      // 跳过 .prop / [..] 后缀
      while (src[i] === '.' || src[i] === '[') {
        if (src[i] === '.') { const mm = /^\.[\w$]+/.exec(src.slice(i)); if (!mm) break; i += mm[0].length; }
        else { const e = src.indexOf(']', i); if (e < 0) break; i = e + 1; }
      }
    } else break;
    skipWs();
    if (src[i] === '+') { i++; continue; }
    break;
  }
  return sawAny ? out : null;
}

/* ---------- 前端调用扫描 ---------- */
function scanFrontend() {
  const dir = path.join(ROOT, 'public/admin');
  const calls = [];
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort()) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    // 基址常量：const B = '/admin/api/ops4' 等
    const bases = {};
    for (const m of text.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*['"`](\/admin\/api[^'"`]*)['"`]/g)) {
      bases[m[1]] = m[2];
    }
    const defaultBase = bases.B || bases.API || '';
    // helper 包装：const sbApi = (suffix, opts) => afetch('/api/admin/site-backup' + suffix, ...)
    const helpers = {};
    for (const hm of text.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\(?\s*([A-Za-z_$][\w$]*)[^)]*\)?\s*=>\s*(?:afetch|fetch|api)\(\s*['"`](\/[^'"`]*)['"`]\s*\+\s*\2\b/g)) {
      helpers[hm[1]] = hm[3];
    }
    const helperNames = Object.keys(helpers);
    const callRe = new RegExp('\\b(api|afetch|fetch|o4Export|dlWithToken' + (helperNames.length ? '|' + helperNames.join('|') : '') + ')\\s*\\(', 'g');
    let m;
    while ((m = callRe.exec(text))) {
      const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 600);
      // 三元路径 api(id ? '/a/' + id + '/draw' : '/a/draw')：两个分支都记
      const tern = /^\s*[\w$.]+\s*\?\s*/.exec(rest);
      const branches = tern ? [rest.slice(tern[0].length)] : [rest];
      if (tern) {
        const colon = rest.indexOf(':', tern[0].length);
        if (colon > 0) branches.push(rest.slice(colon + 1));
      }
      // 拼接内三元：'/x/' + (cond ? 'a' : 'b') → 两分支都记
      const expanded = [];
      for (const b0 of branches) {
        const tm = /\+\s*\(\s*[^()?:]+\?\s*(['"`])([^'"`]*)\1\s*:\s*(['"`])([^'"`]*)\3\s*\)/.exec(b0);
        if (tm) {
          expanded.push(b0.replace(tm[0], "+ '" + tm[2] + "'"));
          expanded.push(b0.replace(tm[0], "+ '" + tm[4] + "'"));
        } else expanded.push(b0);
      }
      for (const branch of expanded) {
      let p = parsePathExpr(branch, bases);
      if (!p) continue;
      if (helpers[m[1]]) p = helpers[m[1]] + p;
      if (!p.startsWith('/admin/api') && !p.startsWith('/api/admin')) {
        // api('/相对路径')：用本文件基址常量补全；无基址则不是后台接口调用
        if (m[1] === 'api' || m[1] === 'o4Export') {
          if (!defaultBase) continue;
          p = defaultBase + (p.startsWith('/') ? p : '/' + p);
        } else continue;
      }
      // 方法：只在本调用的平衡括号内找 method: 'X'（无则 GET），防串到下一调用
      let depth = 0, callEnd = m.index + m[0].length;
      for (let i = callEnd - 1; i < text.length && i < m.index + 3000; i++) {
        const c = text[i];
        if (c === "'" || c === '"' || c === '`') { const e = text.indexOf(c, i + 1); if (e < 0) break; i = e; continue; }
        if (c === '(') depth++;
        else if (c === ')' && --depth === 0) { callEnd = i; break; }
      }
      const tail = text.slice(m.index, callEnd);
      const mm = /method\s*:\s*['"`](GET|POST|PUT|DELETE|PATCH)['"`]/i.exec(tail);
      const method = mm ? mm[1].toUpperCase() : 'GET';
      const line = text.slice(0, m.index).split('\n').length;
      calls.push({ method, path: normalize(p), file: 'public/admin/' + file, line });
      }
    }
  }
  return calls;
}

/* ---------- 服务端路由扫描 ---------- */
function routeVarsOf(fileText) {
  // 返回 { 导出名: 路由变量名 }，默认导出记为 ''
  const map = {};
  const def = /module\.exports\s*=\s*([A-Za-z_$][\w$]*)\s*;/.exec(fileText);
  if (def) map[''] = def[1];
  const obj = /module\.exports\s*=\s*\{([^}]*)\}/.exec(fileText);
  if (obj) {
    for (const part of obj[1].split(',')) {
      const seg = part.trim();
      if (!seg) continue;
      const kv = /^([A-Za-z_$][\w$]*)\s*:\s*([A-Za-z_$][\w$]*)$/.exec(seg);
      if (kv) map[kv[1]] = kv[2];
      else if (/^[A-Za-z_$][\w$]*$/.test(seg)) map[seg] = seg;
    }
  }
  for (const m of fileText.matchAll(/exports\.([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)/g)) map[m[1]] = m[2];
  return map;
}
function scanServer() {
  const serverText = fs.readFileSync(path.join(ROOT, 'src/server.js'), 'utf8');
  // const v113 = require('./routes/v113') 别名表
  const aliases = {};
  for (const m of serverText.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(['"`]\.\/routes\/([\w-]+)['"`]\)/g)) {
    aliases[m[1]] = m[2];
  }
  const mounts = []; // {prefix, file, prop}
  const mountRe = /app\.use\(\s*['"`](\/[^'"`]*)['"`]\s*,\s*(?:require\(['"`]\.\/routes\/([\w-]+)['"`]\)(?:\.([A-Za-z_$][\w$]*))?|([A-Za-z_$][\w$]*)(?:\.([A-Za-z_$][\w$]*))?)/g;
  let m;
  while ((m = mountRe.exec(serverText))) {
    const prefix = m[1];
    let file = m[2], prop = m[3] || '';
    if (!file && m[4] && aliases[m[4]]) { file = aliases[m[4]]; prop = m[5] || ''; }
    if (!file) continue;
    if (!prefix.startsWith('/admin') && !prefix.startsWith('/api/admin')) continue;
    mounts.push({ prefix, file, prop });
  }
  const routes = []; // {method, path, file}
  const fileCache = {};
  for (const mount of mounts) {
    const fp = path.join(ROOT, 'src/routes', mount.file + '.js');
    if (!fs.existsSync(fp)) continue;
    if (!fileCache[fp]) fileCache[fp] = fs.readFileSync(fp, 'utf8');
    const text = fileCache[fp];
    const varMap = routeVarsOf(text);
    const varName = varMap[mount.prop];
    if (!varName) continue;
    // 循环展开：for (const act of ['block','unblock']) 供 '/x/' + act 展开
    const loopVals = {};
    for (const lm of text.matchAll(/for\s*\(\s*const\s+([A-Za-z_$][\w$]*)\s+of\s*\[([^\]]*)\]/g)) {
      loopVals[lm[1]] = [...lm[2].matchAll(/['"`]([^'"`]*)['"`]/g)].map(x => x[1]);
    }
    const routeRe = new RegExp('\\b' + varName + '\\.(get|post|put|delete|patch|all)\\s*\\(', 'g');
    let rm;
    while ((rm = routeRe.exec(text))) {
      const rest = text.slice(rm.index + rm[0].length, rm.index + rm[0].length + 300);
      // 路径表达式可能含 + 变量（循环展开）；先按字面量+拼接解析，变量段记占位再展开
      let p = parsePathExpr(rest, {});
      if (!p) continue;
      const variants = [p];
      // '/v113/device/:id/' + act 形式：parsePathExpr 把 act 记成 :param，
      // 若尾段变量是循环变量则展开为具体值（同时保留 :param 版兜底匹配）
      const tailVar = /['"`]\s*\+\s*([A-Za-z_$][\w$]*)/.exec(rest);
      if (tailVar && loopVals[tailVar[1]] && p.endsWith(':param')) {
        for (const v of loopVals[tailVar[1]]) variants.push(p.slice(0, -':param'.length) + v);
      }
      for (const v of variants) {
        routes.push({ method: rm[1].toUpperCase(), path: normalize(mount.prefix + (v === '/' ? '' : v)), file: 'src/routes/' + mount.file + '.js' });
      }
    }
  }
  // 别名重写中间件（v113.js 式 [/^\/device\/list$/, '/devices']）：别名路径同样可达
  for (const mount of mounts) {
    const fp = path.join(ROOT, 'src/routes', mount.file + '.js');
    if (!fs.existsSync(fp)) continue;
    const text = fileCache[fp] || fs.readFileSync(fp, 'utf8');
    const subM = /adminRouter\.use\(\s*['"`](\/[^'"`]*)['"`]\s*,\s*\(req/.exec(text);
    const sub = subM ? subM[1] : '';
    for (const am of text.matchAll(/\[\/\^((?:\\.|[^/])+)\$\/,\s*['"`](\/[^'"`]*)['"`]\]/g)) {
      const alias = am[1].replace(/\\\//g, '/').replace(/\\\./g, '.');
      if (alias.includes('[')) continue; // 字符类别名无法静态展开
      // 交替组 (metrics|alerts) 展开为每条别名；其余捕获组按 :param 处理
      let variants = [alias];
      const alt = /\(([^()|]+(?:\|[^()|]+)+)\)/.exec(alias);
      if (alt) variants = alt[1].split('|').map(v => alias.replace(alt[0], v));
      for (const v of variants) {
        const clean = v.replace(/\([^()]*\)/g, ':param');
        routes.push({ method: 'ALL', path: normalize(mount.prefix + sub + clean), file: 'src/routes/' + mount.file + '.js (alias→' + am[2] + ')' });
      }
    }
  }
  return routes;
}

function main() {
  const calls = scanFrontend();
  const routes = scanServer();
  const missing = [], whitelisted = [];
  const seen = new Set();
  for (const c of calls) {
    const key = c.method + ' ' + c.path;
    const hit = routes.some(r => (r.method === c.method || r.method === 'ALL') && pathMatches(r.path, c.path));
    if (hit) continue;
    const wl = WHITELIST.find(w => w.method === c.method && pathMatches(normalize(w.pattern), c.path));
    const entry = { ...c, ...(wl ? { reason: wl.reason } : {}) };
    if (wl) { if (!seen.has('wl:' + key)) { whitelisted.push(entry); seen.add('wl:' + key); } continue; }
    if (!seen.has(key)) { missing.push(entry); seen.add(key); }
    else {
      const prev = missing.find(x => x.method + ' ' + x.path === key);
      if (prev) (prev.also = prev.also || []).push(c.file + ':' + c.line);
    }
  }
  missing.sort((a, b) => (a.path + a.method).localeCompare(b.path + b.method));
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ calls: calls.length, routes: routes.length, missing, whitelisted }, null, 2));
  } else {
    console.log(`后台契约扫描：前端调用 ${calls.length} 处，服务端已注册路由 ${routes.length} 条`);
    if (whitelisted.length) {
      console.log(`\n白名单（废弃/非接口调用，${whitelisted.length} 条）：`);
      whitelisted.forEach(w => console.log(`  ${w.method} ${w.path}  (${w.file}:${w.line}) — ${w.reason}`));
    }
    if (!missing.length) {
      console.log('\n✅ 零缺失：前端调用的后台接口全部有服务端路由');
    } else {
      console.log(`\n❌ 缺失 ${missing.length} 条：`);
      missing.forEach(x => console.log(`  ${x.method} ${x.path}  (${x.file}:${x.line})${x.also ? ' 等 ' + (x.also.length + 1) + ' 处' : ''}`));
    }
  }
  process.exit(missing.length ? 1 : 0);
}
if (require.main === module) main();
module.exports = { scanFrontend, scanServer, normalize, pathMatches, WHITELIST };
