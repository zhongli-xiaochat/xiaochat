/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.23.58 开源真编译运行：工坊试运行真调用编译产物（C/C++ 二进制、Java jar、ECharts 上游 JS、2048 上游逻辑）。
   产物由 scripts/build-oss1291.py 从三批原包提取上游源码编译；服务器架构/运行时不符时如实返回 unavailable，不假装。 */
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFile } = require('child_process');
const { auth } = require('../middleware/auth');
const CATALOG = require('../utils/oss1291-catalog');
const DIR = path.join(__dirname, '../../third_party/compiled1291');
const router = express.Router();
const ok = (res, d) => res.json({ code: 0, msg: '操作成功', data: d });
const err = (m, s) => Object.assign(new Error(m), { status: s || 400 });
function exec(file, args, input) {
  return new Promise((resolve, reject) => {
    const p = execFile(file, args, { timeout: 8000, maxBuffer: 1024 * 1024 }, (e, stdout, stderr) => {
      if (e) { e.stdout = stdout; e.stderr = stderr; reject(e); } else resolve(String(stdout));
    });
    if (input != null) p.stdin.end(input); else p.stdin.end();
  });
}
function kvParse(s) { const o = {}; String(s).trim().split(/\s+/).forEach(t => { const i = t.indexOf('='); if (i > 0) o[t.slice(0, i)] = isNaN(+t.slice(i + 1)) ? t.slice(i + 1) : +t.slice(i + 1); }); return o; }
async function runNative(name, args, input) {
  const bin = path.join(DIR, 'bin', name + '-runner');
  if (!fs.existsSync(bin)) return { available: false, note: '编译产物缺失，服务器运行 python3 scripts/build-oss1291.py 重新编译' };
  try { return { available: true, compiled: true, result: kvParse(await exec(bin, args, input)) }; }
  catch (e) { return { available: false, note: '本机架构与已编译二进制不符或运行失败（' + String(e.message).slice(0, 120) + '），在服务器装 gcc/g++ 后运行 scripts/build-oss1291.py 本地编译', stderr: String(e.stderr || '').slice(0, 200) }; }
}
function javaBin() {
  const cands = [process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin/java'), '/usr/bin/java',
    path.join(os.homedir(), 'workspace/apk-build/amazon-corretto-17.0.21.1.2-linux-x64/bin/java')].filter(Boolean);
  return cands.find(p => fs.existsSync(p)) || null;
}
async function runJava(mode, text) {
  const jar = path.join(DIR, 'oss1291.jar'); const java = javaBin();
  if (!fs.existsSync(jar)) return { available: false, note: 'jar 产物缺失，运行 scripts/build-oss1291.py 重新编译' };
  if (!java) return { available: false, compiled: true, note: 'jar 已真编译并 dex 进 APK；服务器未装 Java 运行时，装 JRE 17 后即可在此真跑（apt install openjdk-17-jre-headless）' };
  try { const out = await exec(java, ['-jar', jar, mode, String(text || '13800138000').slice(0, 64)]);
    return { available: true, compiled: true, result: JSON.parse(out.trim().split('\n').pop()) }; }
  catch (e) { return { available: false, note: 'Java 运行失败：' + String(e.stderr || e.message).slice(0, 200) }; }
}
let echarts = null;
function runEcharts(input) {
  if (!echarts) echarts = require(path.join(DIR, 'echarts.min.js'));
  const data = (Array.isArray(input.data) ? input.data : [5, 20, 36, 10]).slice(0, 20).map(v => +v || 0);
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 600, height: 360 });
  chart.setOption({ title: { text: String(input.text || '小聊开源工坊').slice(0, 40) },
    xAxis: { type: 'category', data: data.map((_, i) => '项' + (i + 1)) }, yAxis: { type: 'value' },
    series: [{ type: 'bar', data }, { type: 'line', data }] });
  const svg = chart.renderToSVGString(); chart.dispose();
  return { available: true, compiled: true, version: echarts.version, svg, svg_length: svg.length, note: 'ECharts 上游 dist 服务端 SSR 真渲染' };
}
function run2048() {
  const base = path.join(__dirname, '../../third_party/batch1/2048/js');
  const ctx = vm.createContext({ console });
  for (const f of ['tile.js', 'grid.js', 'game_manager.js']) vm.runInContext(fs.readFileSync(path.join(base, f), 'utf8'), ctx);
  let handler = null;
  function InputManager() { this.on = (e, cb) => { if (e === 'move') handler = cb; }; }
  function Actuator() { this.actuate = () => {}; this.continueGame = () => {}; }
  function StorageManager() { this.getGameState = () => null; this.setGameState = () => {}; this.clearGameState = () => {};
    this.getBestScore = () => 0; this.setBestScore = () => {}; }
  const gm = new ctx.GameManager(4, InputManager, Actuator, StorageManager);
  const before = gm.grid.cells.flat().filter(Boolean).length;
  handler(3); /* 左移 */
  return { available: true, compiled: true, tiles_before: before, score: gm.score,
    grid: gm.grid.serialize().cells.map(r => r.map(c => c ? c.value : 0)), note: '2048 上游 tile/grid/game_manager 核心逻辑真运行' };
}
router.use(auth);
router.get('/catalog', (req, res) => {
  const counts = {}; CATALOG.forEach(m => counts[m.mode] = (counts[m.mode] || 0) + 1);
  let report = null; try { report = JSON.parse(fs.readFileSync(path.join(DIR, 'build-report.json'), 'utf8')); } catch {}
  ok(res, { total: CATALOG.length, counts, modules: CATALOG, build_report: report,
    runnable: ['echarts', '2048', 'stb', 'numcpp', 'zstd', 'java-commons', 'libphonenumber'] });
});
router.post('/run', async (req, res) => {
  try {
    const key = String((req.body || {}).key || ''); const input = (req.body || {}).input || {};
    let out;
    if (key === 'echarts') out = runEcharts(input);
    else if (key === '2048') out = run2048();
    else if (key === 'numcpp') out = await runNative('numcpp',
      (Array.isArray(input.data) ? input.data : String(input.text || '1 2 3 4').split(/[\s,]+/)).slice(0, 50).map(v => String(+v || 0)), null);
    else if (key === 'zstd') out = await runNative('zstd', [], String(input.text || '小聊开源工坊 zstd 真压缩 ').repeat(50).slice(0, 60000));
    else if (key === 'stb') {
      const b64 = String(input.png_base64 || 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=');
      if (b64.length > 2 * 1024 * 1024) throw err('图片过大');
      const tmp = path.join(os.tmpdir(), 'xc-stb-' + process.pid + '-' + Date.now() + '.png');
      fs.writeFileSync(tmp, Buffer.from(b64, 'base64'));
      try { out = await runNative('stb', [tmp], null); } finally { try { fs.unlinkSync(tmp); } catch {} }
    }
    else if (key === 'java-commons') out = await runJava('commons', input.text);
    else if (key === 'libphonenumber') out = await runJava('phone', input.text || '13800138000');
    else {
      const m = CATALOG.find(x => x.name === key);
      if (!m) throw err('模块不存在', 404);
      out = { available: false, mode: m.mode, note: m.note + '；不冒充真编译运行' };
    }
    ok(res, { key, ...out });
  } catch (e) { res.status(e.status || 400).json({ code: e.status || 400, msg: e.message }); }
});
module.exports = { userRouter: router };
