/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* fix1299 SUM + fix1300 AVG/TOTAL/COUNT 聚合天文溢出根治(中央层,db.js prepare 统一改写,业务文件零改动):
   - AVG(整数类) -> xc_avg_big(CAST AS TEXT):BigInt 累加后除行数,天文值不再
     SQLite 浮点累加溢出 Infinity(旧版 Infinity 经 db.js 钳制变 0,均值假报 0);
     结果钳制 ±MAX_SAFE,保留小数部分;无行/全 NULL 返回 NULL(与 AVG 语义一致)。
   - AVG(浮点类) -> xc_avg_real(CAST AS REAL):增量均值(mean+=(v-mean)/n),
     单值 1e308 也不溢出;结果钳制 ±MAX_SAFE。
   - TOTAL -> xc_total_big/xc_total_real:同 SUM 但无行返回 0(TOTAL 语义)。
   - COUNT(expr)(非星号/DISTINCT/窗口) -> xc_count_big(CAST AS TEXT):BigInt 计数
     钳制 ±MAX_SAFE;COUNT(星号)/COUNT(DISTINCT) 保持原生(行数本身不溢出且保索引快路径)。
   - 整数类 SUM(expr) -> xc_sum_big(CAST(expr AS TEXT)):自定义聚合用 BigInt 累加
     (科学计数法/小数文本经 parseBigIntValue 截断),结果钳制 ±MAX_SAFE_INTEGER,
     与 db.js 既有大额钳制口径一致;无行/全 NULL 返回 NULL(与 SUM 语义一致)。
     存量天文余额(REAL 1e30 等)不再 integer overflow / RangeError 500。
   - 浮点类(除法/小数/AS REAL/裸 price/weight)、窗口 SUM() OVER、DISTINCT、
     或运行时无 db.aggregate(旧 Node) -> SUM(CAST(expr AS REAL)):不抛错,下游钳制。
   - 字符串字面量/注释内的 SUM( 不改;CREATE VIEW/TRIGGER 不改(自定义函数不能进持久 schema)。
   改写结果按 SQL 文本缓存,prepare 热路径只多一次 Map 查找。 */
const { parseBigIntValue, MAX_SAFE } = require('./bigint1295');

const cache = new Map();
function isFloatExpr(expr) {
  const e = expr.replace(/'(?:[^']|'')*'/g, "''"); // 去字符串字面量再判定
  /* REAL 列名单:qty/display_remaining 为加密小数仓位,截断会改账;其余整数列走 BigInt */
  return /\bAS\s+REAL\b/i.test(e) || /\//.test(e) || /(?<![\w.])\d+\.\d+/.test(e)
    || /(?<![\w])(price|weight|qty|display_remaining|delta|rate|pct|ratio|score)(?![\w])/.test(e);
}
/* 从 i 处扫描到匹配的右括号(跳过字符串/注释),返回右括号下标,失败 -1 */
function matchParen(sql, i) {
  let d = 0;
  for (let j = i; j < sql.length; j++) {
    const c = sql[j], n = sql[j + 1];
    if (c === "'" || c === '"' || c === '`') {
      j++;
      while (j < sql.length && sql[j] !== c) { if (sql[j] === c && sql[j + 1] === c) j++; j++; }
    } else if (c === '-' && n === '-') { while (j < sql.length && sql[j] !== '\n') j++; }
    else if (c === '/' && n === '*') { j += 2; while (j < sql.length && !(sql[j] === '*' && sql[j + 1] === '/')) j++; j++; }
    else if (c === '(') d++;
    else if (c === ')') { d--; if (d === 0) return j; }
  }
  return -1;
}
function rewriteSumSql(sql, opts = {}) {
  if (typeof sql !== 'string' || !/(?:sum|avg|total|count)\s*\(/i.test(sql)) return sql;
  if (/^\s*CREATE\s+(VIEW|TRIGGER)\b/i.test(sql)) return sql;
  const useBig = opts.bigintAvailable !== false;
  const key = (useBig ? 'B|' : 'R|') + sql;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let out = '', i = 0;
  while (i < sql.length) {
    const c = sql[i], n = sql[i + 1];
    if (c === "'" || c === '"' || c === '`') { // 字符串/标识符原样透传
      let j = i + 1;
      while (j < sql.length && sql[j] !== c) { if (sql[j] === c && sql[j + 1] === c) j++; j++; }
      out += sql.slice(i, Math.min(j + 1, sql.length)); i = j + 1; continue;
    }
    if ((c === '-' && n === '-') || (c === '/' && n === '*')) {
      let j = c === '-' ? sql.indexOf('\n', i) : sql.indexOf('*/', i);
      j = j < 0 ? sql.length : j + (c === '-' ? 0 : 2);
      out += sql.slice(i, j); i = j; continue;
    }
    const m = /^(sum|avg|total|count)\s*\(/i.exec(sql.slice(i, i + 12));
    const prevOk = i === 0 || !/[\w$]/.test(sql[i - 1]);
    if (m && prevOk) {
      const open = i + m[0].length - 1;
      const close = matchParen(sql, open);
      if (close > open) {
        let inner = sql.slice(open + 1, close).trim();
        const distinct = /^distinct\s+/i.test(inner);
        if (distinct) inner = inner.replace(/^distinct\s+/i, '');
        inner = rewriteSumSql(inner, opts); // 子查询里的 SUM 先改
        const after = sql.slice(close + 1, close + 24);
        const isWindow = /^\s*over\b/i.test(after);
        const fn = m[1].toLowerCase();
        if (fn === 'count') {
          /* COUNT(*)/DISTINCT/窗口保持原生;COUNT(expr) 走 BigInt 计数钳制 */
          if (!useBig || distinct || isWindow || inner.trim() === '*') {
            out += 'COUNT(' + (distinct ? 'DISTINCT ' : '') + inner + ')';
          } else {
            out += 'xc_count_big(CAST((' + inner + ') AS TEXT))';
          }
        } else if (!useBig || distinct || isWindow) {
          out += fn.toUpperCase() + '(' + (distinct ? 'DISTINCT ' : '') + 'CAST((' + inner + ') AS REAL))';
        } else if (isFloatExpr(inner)) {
          out += (fn === 'sum' ? 'SUM(CAST((' + inner + ') AS REAL))'
            : fn === 'avg' ? 'xc_avg_real(CAST((' + inner + ') AS REAL))'
            : 'xc_total_real(CAST((' + inner + ') AS REAL))');
        } else {
          out += 'xc_' + fn + '_big(CAST((' + inner + ') AS TEXT))';
        }
        i = close + 1; continue;
      }
    }
    out += c; i++;
  }
  if (cache.size > 4000) cache.clear();
  cache.set(key, out);
  return out;
}
/* 在连接上注册 BigInt 聚合;成功返回 true。旧 Node 无 aggregate 时返回 false(走 REAL 路径)。 */
function registerSumBig(db) {
  if (!db || typeof db.aggregate !== 'function') return false;
  try {
    const clampB = v => v > MAX_SAFE ? MAX_SAFE : v < -MAX_SAFE ? -MAX_SAFE : v;
    const clampN = v => !Number.isFinite(v) ? (v > 0 ? 9007199254740991 : v < 0 ? -9007199254740991 : 0)
      : Math.max(-9007199254740991, Math.min(9007199254740991, v));
    db.aggregate('xc_sum_big', {
      start: () => ({ s: 0n, n: 0 }),
      step: (acc, v) => { if (v != null) { acc.s += parseBigIntValue(v); acc.n++; } return acc; },
      result: acc => (!acc || !acc.n ? null : clampB(acc.s)),
    });
    /* fix1300 AVG 整数类:BigInt 定点(1e12)累加,小数列(stars/ms 等 REAL)不截断,
       天文值不溢出;商+余数保留小数,钳制安全范围 */
    const parseScaled = v => {
      const t = String(v).trim();
      const m = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(t);
      if (!m) return 0n;
      let digits = (m[2] + (m[3] || '')).replace(/^0+(?=\d)/, '');
      let exp = (m[4] ? parseInt(m[4], 10) : 0) - (m[3] ? m[3].length : 0) + 12;
      if (digits === '0') return 0n;
      let out;
      if (exp >= 0) { if (exp > 400) exp = 400; out = BigInt(digits + '0'.repeat(exp)); }
      else { const cut = digits.length + exp; out = cut <= 0 ? 0n : BigInt(digits.slice(0, cut)); }
      return m[1] === '-' ? -out : out;
    };
    db.aggregate('xc_avg_big', {
      start: () => ({ s: 0n, n: 0 }),
      step: (acc, v) => { if (v != null) { acc.s += parseScaled(v); acc.n++; } return acc; },
      result: acc => {
        if (!acc || !acc.n) return null;
        const scaledAvg = acc.s / BigInt(acc.n); /* 已含 1e12 定点 */
        const q = scaledAvg / 1000000000000n, r = scaledAvg % 1000000000000n;
        return clampN(Number(clampB(q)) + Number(r) / 1e12);
      },
    });
    /* fix1300 AVG 浮点类:增量均值防累加溢出(1e308+1e308 不再 Infinity) */
    db.aggregate('xc_avg_real', {
      start: () => ({ mean: 0, n: 0 }),
      step: (acc, v) => { if (v != null && Number.isFinite(Number(v))) { acc.n++; acc.mean += (Number(v) - acc.mean) / acc.n; } return acc; },
      result: acc => (!acc || !acc.n ? null : clampN(acc.mean)),
    });
    db.aggregate('xc_total_big', {
      start: () => ({ s: 0n, n: 0 }),
      step: (acc, v) => { if (v != null) { acc.s += parseBigIntValue(v); acc.n++; } return acc; },
      result: acc => (!acc || !acc.n ? 0 : clampB(acc.s)),
    });
    db.aggregate('xc_total_real', {
      start: () => ({ s: 0, n: 0 }),
      step: (acc, v) => { if (v != null && Number.isFinite(Number(v))) { acc.s = clampN(acc.s + Number(v)); acc.n++; } return acc; },
      result: acc => (!acc || !acc.n ? 0 : clampN(acc.s)),
    });
    /* fix1300 COUNT(expr):BigInt 计数,非 NULL 才计(与 COUNT 语义一致),钳制安全范围 */
    db.aggregate('xc_count_big', {
      start: () => ({ n: 0n }),
      step: (acc, v) => { if (v != null) acc.n++; return acc; },
      result: acc => clampB(acc ? acc.n : 0n),
    });
    return true;
  } catch { return false; }
}
module.exports = { rewriteSumSql, registerSumBig, isFloatExpr };
