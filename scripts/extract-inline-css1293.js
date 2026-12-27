/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.60 CSP 样式外链化：JS 运行时注入的 <style> 不在 CSP 哈希白名单内会被浏览器整段拒绝
 * （象棋 chess45Css、股票 stk-*、票券、快刷、灵动岛、xc1281/xc1287 等线上裸奔）。
 * 本脚本扫描 public/js + public/admin 全部 JS，把字符串/模板字面量里的静态 CSS 规则抽到
 * public/css/injected1293.css，由 index/admin 以同源 <link> 加载（style-src 'self' 即可放行）。
 * JS 里的注入代码保留（被 CSP 拦下无害，样式已由外链提供）；新增注入样式后重跑本脚本。
 * 只抽「像 CSS」的字面量：含平衡花括号、含冒号、无 HTML 标签、无 ${} 插值。 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

function listJs(dir) {
  return fs.readdirSync(dir).filter(f => f.endsWith('.js') && f !== 'bundle-features.js')
    .sort().map(f => path.join(dir, f));
}
/* 提取源码中的字符串字面量（单/双引号与模板字面量），正确处理转义；模板含 ${} 的跳过 */
function literals(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '/' && src[i + 1] === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = ch; i++;
      let s = '', interp = false;
      while (i < src.length && src[i] !== q) {
        if (src[i] === '\\') {
          const n = src[i + 1];
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'r' ? '' : (n || '');
          i += 2; continue;
        }
        if (q === '`' && src[i] === '$' && src[i + 1] === '{') {
          interp = true;
          let depth = 1; i += 2;
          while (i < src.length && depth) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; i++; }
          s += ' ';
          continue;
        }
        if (q !== '`' && src[i] === '\n') break; // 未闭合，放弃
        s += src[i]; i++;
      }
      i++;
      if (!interp) out.push(s);
      continue;
    }
    i++;
  }
  return out;
}
function isCss(s) {
  if (s.length < 12 || !s.includes('{') || !s.includes('}') || !s.includes(':')) return false;
  if (/<[a-zA-Z/!]/.test(s)) return false;               // HTML 片段
  /* fix1297 裸子串误杀 animation-timing-function 等合法CSS;改精确JS特征 */
  if (/=>|\breturn\s|\bvar\s|\bconst\s|\blet\s|function\s*\(|document\.|window\./.test(s)) return false;
  let depth = 0;
  for (const c of s) { if (c === '{') depth++; else if (c === '}') { depth--; if (depth < 0) return false; } }
  if (depth !== 0) return false;
  // 选择器特征：以 . # @ : * [ 或元素名开头，或含 } 后跟选择器
  return /(^|[}\n])\s*([.#@:*[]|[a-zA-Z][\w-]*\s*[{,.#:\[])/.test(s) && /[a-z-]+\s*:\s*[^;{}]+[;}]/.test(s);
}
const seen = new Set();
const chunks = [];
let files = 0, rules = 0;
for (const file of [...listJs(path.join(root, 'public/js')), ...listJs(path.join(root, 'public/admin'))]) {
  const src = fs.readFileSync(file, 'utf8');
  if (!/createElement\(['"]style['"]\)|<style/.test(src)) continue;
  files++;
  const got = [];
  for (const lit of literals(src)) {
    /* fix1297 '<style>.o22-root{...}' 根规则剥离标签后抽取,不再整段丢失致入口像死按钮 */
    const css = lit.trim().replace(/^<style[^>]*>/i, '').replace(/<\/style>$/i, '').trim();
    if (!isCss(css) || seen.has(css)) continue;
    seen.add(css); got.push(css); rules++;
  }
  if (got.length) chunks.push(`/* ===== ${path.relative(root, file)} ===== */\n` + got.join('\n'));
}
const out = `/* v1.23.60 由 scripts/extract-inline-css1293.js 自动生成：JS 注入样式外链版，勿手改。
 * CSP style-src 只放行同源文件+HTML 哈希，运行时注入的 <style> 会被整段拒绝，
 * 象棋/股票/票券/快刷/灵动岛等样式靠本文件恢复。改注入样式后重跑脚本。 */\n` + chunks.join('\n') + '\n';
fs.writeFileSync(path.join(root, 'public/css/injected1293.css'), out);
console.log(`抽取完成：${files} 个含注入样式的文件，${rules} 段 CSS，输出 ${out.length} 字节`);
for (const key of ['#chessPage45', '.stk-', 'fv-wrap', 'xc-island', '.xc1281', '.xc1287', '.lv27-layer', '.vf27-layer', '.o22-root', '.v21-root']) {
  console.log(key, out.includes(key) ? '✅ 在外链 CSS 中' : '❌ 缺失');
}
