/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 前端 JS 合并打包：把 index.html 顺序引用的 features*.js 拼成一个 bundle-features.js，
// 首屏请求数从 25+ 降到个位数（app.js 带 'use strict' 语义，保持独立不合并）。
// 改了任何 public/js/features*.js 后，在项目根目录运行：node scripts/bundle-js.js
const fs = require('fs');
const path = require('path');
/* features45 象棋独立动态加载（fix1244 桩拉 /js/features45.js?v=1256 约 91KB），不进 bundle：进象棋不再拉 12 包 1MB */
const ORDER = ['features4.js', 'features5.js', 'features6.js', 'features7.js', 'features8.js', 'features11.js',
  'features13.js', 'features14.js', 'features15.js', 'features17.js', 'features18.js', 'features19.js', 'features20.js',
  'features21.js', 'features22.js', 'features23.js', 'features24.js', 'features25.js', 'features26.js', 'features27.js',
  'features28.js', 'features29.js', 'features30.js', 'features31.js', 'features32.js', 'features33.js', 'features34.js', 'features35.js', 'features36.js', 'features37.js', 'features38.js', 'features39.js', 'features40.js', 'features41.js', 'features42.js', 'features43.js', 'features47.js', 'features48.js', 'features49.js', 'features50.js', 'features51.js', 'features52.js', 'features53.js', 'features54.js', 'features55.js', 'features56.js', 'features57.js', 'features58.js', 'features59.js', 'features60.js', 'features61.js', 'features62.js', 'features63.js', 'features64.js', 'features65.js', 'features66.js', 'features67.js', 'features68.js'];
const dir = path.join(__dirname, '../public/js');
/* (v1.14.3) 单模块隔离：每个 features 文件包一层 try/catch。旧版裸拼接成
   单脚本，任一模块顶层抛错（如 f28 入口注入 NotFoundError）会让其后所有
   模块（含人脸）全部不执行。try 块不改变 IIFE/window 赋值语义。 */
const parts = ORDER.map(f => `\n/* ===== ${f} ===== */\ntry {\n` + fs.readFileSync(path.join(dir, f), 'utf8') + `\n} catch (e) { console.error('[bundle] ${f} 执行失败（已隔离，不影响其余模块）', e); }`);
const out = '/* 自动生成：features*.js 合并包。源文件在同目录 features*.js，改源后运行 node scripts/bundle-js.js 重打。 */\n'
  + parts.join('\n;\n');
fs.writeFileSync(path.join(dir, 'bundle-features.js'), out);
console.log('bundle-features.js 已生成：', out.length, '字节，', ORDER.length, '个文件');
