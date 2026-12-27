/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (v1.10.2) 版本号一致性防回归：源码版本 / package.json / APK 构建脚本 /
// 版本动态最新种子 / 关于页数据来源 四者必须一致，升版漏改任何一处都会在此失败。
// 用法：node scripts/check-version-consistency.js [apk路径...]
// 传 APK 路径时额外用 aapt2 dump badging 核对真实包版本（需 ANDROID_AAPT2 或默认 SDK 路径）。
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..');
let fail = 0;
const check = (name, cond, extra) => {
  console.log((cond ? '✅' : '❌') + ' ' + name + (cond ? '' : ' ' + JSON.stringify(extra || '')));
  if (!cond) fail++;
};
const V = require(path.join(root, 'src/version.js'));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
check(`package.json version == src/version.js (${V.name})`, pkg.version === V.name, pkg.version);

// 版本动态最新种子 == 当前版本（release.js 中最大的 version_code 种子）
const release = fs.readFileSync(path.join(root, 'src/routes/release.js'), 'utf8');
const seeds = [...release.matchAll(/VALUES \('([\d.]+)', (\d+), 'user'/g)].map(m => ({ name: m[1], code: Number(m[2]) }));
const latestSeed = seeds.sort((a, b) => b.code - a.code)[0] || {};
check(`版本动态最新种子 == ${V.name}/${V.code}`, latestSeed.name === V.name && latestSeed.code === V.code, latestSeed);

// 前端不得写死版本号：bootstrap 无数字版本、index 无旧静态号、changelog38 无当前版本全局
const boot = fs.readFileSync(path.join(root, 'public/js/app-bootstrap.js'), 'utf8');
check('app-bootstrap 走原生桥 getAppVersion 且无写死版本', boot.includes('getAppVersion') && !/name:\s*'\d+\.\d+\.\d+'/.test(boot) && !/code:\s*\d{2,}/.test(boot));
const idx = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
check('index.html 无旧静态版本号 v1237/35号包', !idx.includes('v1237') && !idx.includes('35 号包'));
const c38 = fs.readFileSync(path.join(root, 'public/js/changelog38.js'), 'utf8');
check('changelog38 不再写死当前版本全局', !c38.includes('XC_APP_VERSION38 =') && !c38.includes('XC_APP_PKG38 ='));
const f60 = fs.readFileSync(path.join(root, 'public/js/features60.js'), 'utf8');
check('关于页历史日志不标当前版本', f60.includes('历史版本') && !f60.includes("g.pkg === pkg ? ' · 当前版本'"));


// 全仓静态资源 ?v= 必须等于当前版本码（immutable 一年缓存，漏升=老用户拿旧包）
{
  const { execSync } = require('child_process');
  let bad = '';
  try { bad = execSync(`grep -rhoE --exclude=bundle-features.js '\\?v=1[0-9]{3}' public/js public/admin public/index.html --include='*.js' --include='*.html' | sort -u`, { cwd: root, encoding: 'utf8' }); } catch {}
  const vers = bad.split('\n').map(x => x.trim()).filter(Boolean);
  check(`全仓 ?v= 单一版本（实际 ${vers.join(',')}）`, vers.length === 1, vers); // ?v 为 fix 递增号（1287 对应 1.23.54），只要求全仓一致防旧缓存
}

// APK 构建脚本（存在时核对；源码包部署环境无此目录则跳过并明示）
for (const sh of ['build-manual-apk.sh', 'build-admin-apk.sh']) {
  const fp = path.join(process.env.HOME || '', 'workspace/apk-build', sh);
  if (!fs.existsSync(fp)) { console.log('⏭️ 跳过 ' + sh + '（本机无构建脚本）'); continue; }
  const t = fs.readFileSync(fp, 'utf8');
  const m = t.match(/--version-code (\d+) --version-name ([\d.]+)/);
  check(`${sh} == ${V.code}/${V.name}`, !!m && Number(m[1]) === V.code && m[2] === V.name, m && m[0]);
}
// AndroidManifest 写死版本会覆盖 aapt2 参数（v1.10.2 实测踩坑），一并断言
for (const app of ['manual-app', 'admin-app']) {
  const fp = path.join(process.env.HOME || '', 'workspace/apk-build', app, 'AndroidManifest.xml');
  if (!fs.existsSync(fp)) { console.log('⏭️ 跳过 ' + app + ' Manifest（本机无）'); continue; }
  const t = fs.readFileSync(fp, 'utf8');
  const mc = t.match(/android:versionCode="(\d+)"/), mn = t.match(/android:versionName="([\d.]+)"/);
  check(`${app} AndroidManifest == ${V.code}/${V.name}`, !!mc && !!mn && Number(mc[1]) === V.code && mn[1] === V.name, [mc && mc[1], mn && mn[1]]);
}
// APK badging（传参时）
const aapt2 = process.env.ANDROID_AAPT2 ||
  path.join(process.env.HOME || '', 'workspace/apk-build/android-sdk/build-tools/34.0.0/aapt2');
for (const apk of process.argv.slice(2)) {
  const out = execFileSync(aapt2, ['dump', 'badging', apk], { encoding: 'utf8' });
  const m = out.match(/versionCode='(\d+)' versionName='([\d.]+)'/);
  check(`${path.basename(apk)} badging == ${V.code}/${V.name}`, !!m && Number(m[1]) === V.code && m[2] === V.name, m && m[0]);
}
console.log(fail ? `版本一致性检查失败 ${fail} 项` : '版本一致性检查全部通过');
process.exit(fail ? 1 : 0);
