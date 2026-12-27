/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R4) 中文拼音检索：全拼 + 首字母索引（数据表 pinyin-data.json 由 pypinyin 离线生成，覆盖 CJK 20892 字）。
   用法：nameKeys('爱丽丝') -> { full: 'ailisi', init: 'als' }；查询串归一化后做前缀/包含匹配。 */
let DATA = null;
function data() { if (!DATA) { try { DATA = require('./pinyin-data.json'); } catch { DATA = {}; } } return DATA; }

function nameKeys(str) {
  const d = data();
  let full = '', init = '';
  for (const ch of String(str || '')) {
    const py = d[ch];
    if (py) { full += py; init += py[0]; }
    else if (/[a-zA-Z0-9]/.test(ch)) { full += ch.toLowerCase(); init += ch.toLowerCase(); }
  }
  return { full, init };
}
const isPinyinQuery = q => /^[a-zA-Z]+$/.test(q || '');
/* 匹配打分：0 不匹配；分数越高越靠前。全拼前缀 > 全拼包含 > 首字母前缀 > 首字母包含 */
function matchScore(keys, q) {
  if (!keys || !q) return 0;
  const s = String(q).toLowerCase();
  if (keys.full === s) return 100;
  if (keys.full.startsWith(s)) return 80;
  if (keys.full.includes(s)) return 60;
  if (keys.init === s) return 55;
  if (keys.init.startsWith(s)) return 45;
  if (keys.init.includes(s)) return 30;
  return 0;
}
module.exports = { nameKeys, isPinyinQuery, matchScore };
