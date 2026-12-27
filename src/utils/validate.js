/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.16.0·子审计①) 边界校验共享工具：服务端业务校验/事务/幂等共用。
 * 设计口径：
 * - 类型严格：金额/ID 只接受 number 或纯数字字符串，拒绝 boolean/array/object
 *   （Number(true)===1、Number([100])===100 这类类型混淆曾能让 amount_cents:true 过校验）。
 * - 文本清洗：去掉 C0/C1 控制符、零宽与双向控制符（防空白昵称/歌单名、日志注入、
 *   仿冒排版），换行制表按场景保留或压成空格；不做 HTML 转义（渲染层负责），
 *   这里只保证落库文本本身干净、长度有界。
 * - 数值一律有限且钳制：NaN/Infinity/1e999 不进 SQL 绑定（绑定抛错会 500 甚至打崩 socket 处理）。
 */
'use strict';

// 零宽/双向/不可见格式符：ZWSP/ZWNJ/ZWJ/WORD JOINER/BOM/软连字符/双向控制/阿拉伯字母标记
const INVISIBLE_RE = /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g;
// C0/C1 控制符（保留 \t \n \r，由调用方决定去留）
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/* 清洗短文本（昵称/歌单名/备注/文件名等单行字段）：
 * 非字符串（null/对象/数组/布尔）一律返回 ''，避免 String(null)==='null' 落库；
 * 数字转字符串（兼容旧客户端传数字型标题）。 */
function cleanText(v, maxLen, opts) {
  const max = Math.max(0, Math.floor(maxLen) || 0);
  if (typeof v === 'number' && Number.isFinite(v)) v = String(v);
  if (typeof v !== 'string') return '';
  let s = v.replace(INVISIBLE_RE, '').replace(CONTROL_RE, '');
  if (opts && opts.keepNewline) {
    s = s.replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  } else {
    s = s.replace(/[\t\n\r]+/g, ' ');
  }
  s = (opts && opts.keepNewline) ? s.replace(/ {3,}/g, '  ') : s.replace(/ {2,}/g, ' ');
  if (!(opts && opts.noTrim)) s = s.trim();
  // 按码点截断，避免把代理对（emoji）切成半个孤代理落库
  if (max && s.length > max) s = Array.from(s).slice(0, max).join('').trimEnd();
  return s;
}

/* 严格整数：只接受整数 number 或纯数字字符串（可带负号）；其余返回 null */
function strictInt(v) {
  if (typeof v === 'number') return Number.isSafeInteger(v) ? v : null;
  if (typeof v === 'string' && /^-?\d{1,15}$/.test(v.trim())) {
    const n = Number(v.trim());
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

/* 金额（分）：正整数且不超上限；不合法返回 null（调用方回 400，不静默取整/截断） */
function amountCents(v, maxCents) {
  const n = strictInt(v);
  if (n === null || n <= 0) return null;
  if (maxCents && n > maxCents) return null;
  return n;
}

/* 正整数 ID；不合法返回 0 */
function validId(v) {
  const n = strictInt(v);
  return n !== null && n > 0 ? n : 0;
}

/* 有限数值钳制：NaN/Infinity/非数字回默认值 */
function clampNum(v, lo, hi, dflt) {
  if (typeof v === 'boolean' || v == null || Array.isArray(v) || typeof v === 'object') return dflt;
  const n = Number(v);
  if (n === Infinity) return hi;
  if (n === -Infinity) return lo;
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
}
function clampInt(v, lo, hi, dflt) {
  return Math.floor(clampNum(v, lo, hi, dflt));
}

/* 分页：page/size 钳制，offset 永不为 NaN/Infinity（旧版 page=abc 时 offset=NaN 绑定抛错 500） */
function pageParams(query, defSize, maxSize) {
  const q = query || {};
  const page = clampInt(q.page, 1, 1000000, 1);
  const size = clampInt(q.size, 1, maxSize || 100, defSize || 20);
  return { page, size, offset: (page - 1) * size };
}

/* LIKE 关键词转义（配合 ESCAPE '\'），防 %/_ 通配符把搜索变成全表匹配 */
function escapeLike(s) {
  return String(s == null ? '' : s).replace(/[\\%_]/g, c => '\\' + c);
}

/* LRC 歌词清洗：
 * - 总长/行数/单行长度有界（防 100KB 单行、十万行刷存储与前端解析卡死）；
 * - 去控制符/零宽；时间轴标签只保留合法 [mm:ss] / [mm:ss.xx] / [mm:ss.xxx]
 *   （mm 0-999、ss 0-59），畸形时间轴（如 [999:99.99]、[-1:00]）整行丢弃；
 * - 元数据标签 [ti:][ar:][al:][by:][offset:] 保留（offset 只允许 ±30000ms 整数）；
 * - 无时间轴的纯文本行保留（纯歌词模式兼容），但去掉行首的伪标签残片。
 * 返回清洗后文本（可能为空串）。 */
function sanitizeLrc(v, maxLen) {
  if (typeof v !== 'string') return '';
  const cap = Math.min(maxLen || 100000, 100000);
  const lines = v.replace(INVISIBLE_RE, '').replace(CONTROL_RE, '').split(/\r\n|\r|\n/);
  const out = [];
  let total = 0;
  for (const rawLine of lines) {
    if (out.length >= 2000 || total >= cap) break;
    let line = rawLine.replace(/\t/g, ' ').trim();
    if (!line) continue;
    if (line.length > 500) line = Array.from(line).slice(0, 500).join('');
    const meta = /^\[(ti|ar|al|by|re|ve):([^\]]*)\]$/i.exec(line);
    if (meta) { out.push('[' + meta[1].toLowerCase() + ':' + meta[2].trim().slice(0, 120) + ']'); total += line.length + 1; continue; }
    const off = /^\[offset:([+-]?\d{1,6})\]$/i.exec(line);
    if (off) {
      const ms = Math.max(-30000, Math.min(30000, Number(off[1])));
      out.push('[offset:' + ms + ']'); total += 16; continue;
    }
    // 一行可带多个时间轴标签 [00:01.00][00:05.00]歌词
    const tags = [];
    let rest = line;
    let m;
    while ((m = /^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/.exec(rest))) {
      const mm = Number(m[1]), ss = Number(m[2]);
      if (ss > 59) { tags.length = 0; rest = null; break; } // 畸形时间轴整行丢弃
      tags.push('[' + String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0') +
        (m[3] ? '.' + m[3].padEnd(2, '0').slice(0, 3) : '') + ']');
      rest = rest.slice(m[0].length);
      if (tags.length > 10) break;
    }
    if (rest === null) continue;
    if (tags.length) {
      line = tags.join('') + rest.trim();
    } else if (/^\[[^\]]{0,40}\]/.test(line)) {
      continue; // 无法识别的伪标签行（[abc]、[99:99] 等）丢弃，不让前端解析器误判
    }
    out.push(line);
    total += line.length + 1;
  }
  return out.join('\n').slice(0, cap);
}

/* 请求体归一化：JSON body 不是普通对象（null/数组/字符串/数字）时统一成 {}，
 * 防各路由 req.body.xxx 在 null 上抛错 500；全站无「数组 body」接口（已核查）。 */
function normalizeBody(req, res, next) {
  const b = req.body;
  if (!b || typeof b !== 'object' || Array.isArray(b)) req.body = {};
  next();
}

/* 事务助手（可重入）：已在外层事务中用 SAVEPOINT 嵌套，避免
 * 「cannot start a transaction within a transaction」抛错后误 ROLLBACK 掉外层事务。 */
let _spSeq = 0;
function withTxn(db, fn) {
  if (db.isTransaction) {
    const sp = 'xc_sp_' + (++_spSeq);
    db.exec('SAVEPOINT ' + sp);
    try { const r = fn(); db.exec('RELEASE ' + sp); return r; }
    catch (e) { try { db.exec('ROLLBACK TO ' + sp); db.exec('RELEASE ' + sp); } catch {} throw e; }
  }
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

module.exports = {
  cleanText, strictInt, amountCents, validId, clampNum, clampInt,
  pageParams, escapeLike, sanitizeLrc, normalizeBody, withTxn,
};
