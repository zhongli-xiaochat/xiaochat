/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 静态资源预压缩：为 public/ 下文本文件生成 .br(q9)/.gz(9)，服务端
 * precompress 中间件校验内容一致后直出。
 * 用法：node scripts/precompress-static.js          # 全量扫描 public/（跳过已是最新）
 *       node scripts/precompress-static.js <文件...> # 只处理指定文件
 * 带宽排查：旧版只能手动逐个传文件，打包时漏传就没预压缩（实测 24 个
 * SVG 无 .br/.gz），且源文件改了旧 .br 还在。现默认全量扫描，.br/.gz
 * 比源新且解压与源一致才跳过，否则重打。升版打包前跑一次即可。 */
const fs = require('fs'), zlib = require('zlib'), path = require('path');
const EXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.xml', '.map']);
const MIN = 1024;
function collect(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) collect(p, out);
    else if (e.isFile() && EXT.has(path.extname(e.name).toLowerCase()) && fs.statSync(p).size >= MIN) out.push(p);
  }
  return out;
}
function upToDate(file, buf) {
  for (const [suf, fn] of [['.br', zlib.brotliDecompressSync], ['.gz', zlib.gunzipSync]]) {
    try {
      if (fs.statSync(file + suf).mtimeMs < fs.statSync(file).mtimeMs) return false;
      if (!fn(fs.readFileSync(file + suf)).equals(buf)) return false;
    } catch { return false; }
  }
  return true;
}
const args = process.argv.slice(2);
const files = args.length ? args : collect(path.join(__dirname, '../public'), []);
let done = 0, skipped = 0;
for (const f of files) {
  const b = fs.readFileSync(f);
  if (!args.length && upToDate(f, b)) { skipped++; continue; }
  fs.writeFileSync(f + '.br', zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }));
  fs.writeFileSync(f + '.gz', zlib.gzipSync(b, { level: 9 }));
  done++;
  console.log(f, b.length, 'br', fs.statSync(f + '.br').size);
}
console.log('预压缩完成：重打', done, '个，跳过已最新', skipped, '个，共', files.length, '个');
