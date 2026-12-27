/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 零依赖 Office 文本提取：手工解析 zip（中央目录 + zlib.inflateRawSync），
// 从 docx/xlsx/pptx 里抽纯文本用于在线预览。解析失败抛错，由路由层降级提示。
const fs = require('fs');
const zlib = require('zlib');

/* ---------------- zip 读取 ---------------- */
// 返回 Map<entryName, Buffer>
function readZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('文件太小，不是有效的 Office 文件');
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error('文件头不是 zip 格式');
  // 找 End Of Central Directory（从尾部往前扫，最多 64KB 注释）
  let eocd = -1;
  const scanStart = Math.max(0, buf.length - 22 - 65536);
  for (let i = buf.length - 22; i >= scanStart; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  const entries = new Map();
  if (eocd >= 0) {
    const count = buf.readUInt16LE(eocd + 10);
    let off = buf.readUInt32LE(eocd + 16);
    for (let n = 0; n < count && off + 46 <= buf.length; n++) {
      if (buf.readUInt32LE(off) !== 0x02014b50) break;
      const method = buf.readUInt16LE(off + 10);
      const compSize = buf.readUInt32LE(off + 20);
      const nameLen = buf.readUInt16LE(off + 28);
      const extraLen = buf.readUInt16LE(off + 30);
      const commentLen = buf.readUInt16LE(off + 32);
      const localOff = buf.readUInt32LE(off + 42);
      const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
      if (NEEDED.test(name) && entries.size < 64) { // 只解预览需要的条目
        const data = inflateEntry(buf, localOff, method, compSize);
        if (data) entries.set(name, data);
      }
      off += 46 + nameLen + extraLen + commentLen;
    }
  }
  if (!entries.size) {
    // 兜底：顺序扫本地文件头
    let off = 0;
    while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
      const method = buf.readUInt16LE(off + 8);
      const compSize = buf.readUInt32LE(off + 18);
      const nameLen = buf.readUInt16LE(off + 26);
      const extraLen = buf.readUInt16LE(off + 28);
      const name = buf.toString('utf8', off + 30, off + 30 + nameLen);
      const dataStart = off + 30 + nameLen + extraLen;
      if (!compSize) break; // 数据描述符模式无法定界，放弃兜底
      if (NEEDED.test(name) && entries.size < 64) {
        const data = inflateRaw(buf.slice(dataStart, dataStart + compSize), method);
        if (data) entries.set(name, data);
      }
      off = dataStart + compSize;
    }
  }
  if (!entries.size) throw new Error('zip 里没有可读条目');
  return entries;
}

function inflateEntry(buf, localOff, method, compSize) {
  try {
    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50) return null;
    const nameLen = buf.readUInt16LE(localOff + 26);
    const extraLen = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + nameLen + extraLen;
    return inflateRaw(buf.slice(start, start + compSize), method);
  } catch { return null; }
}

const MAX_ENTRY = 20 * 1024 * 1024; // 单条目解压上限，防 zip bomb 打爆内存
const NEEDED = /^(word\/document\.xml|xl\/sharedStrings\.xml|xl\/worksheets\/sheet\d+\.xml|ppt\/slides\/slide\d+\.xml)$/;
function inflateRaw(comp, method) {
  try {
    if (method === 0) return comp.length > MAX_ENTRY ? null : comp;
    if (method === 8) return zlib.inflateRawSync(comp, { maxOutputLength: MAX_ENTRY });
    return null;
  } catch { return null; }
}

/* ---------------- XML 工具 ---------------- */
function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}
const stripTags = s => decodeEntities(String(s).replace(/<[^>]+>/g, ''));
// 抽取某个标签的全部文本（用于 <t>、<a:t>、<si> 等）
function tagTexts(xml, tag) {
  const out = [];
  const re = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>', 'g');
  let m;
  while ((m = re.exec(xml))) out.push(stripTags(m[1]));
  return out;
}

/* ---------------- 各格式提取 ---------------- */
function extractDocx(entries) {
  const xmlBuf = entries.get('word/document.xml');
  if (!xmlBuf) throw new Error('docx 缺少 word/document.xml');
  let xml = xmlBuf.toString('utf8');
  xml = xml.replace(/<w:tab\s*\/?>/g, '\t').replace(/<w:br\s*\/?>/g, '\n').replace(/<\/w:p>/g, '\n');
  return stripTags(xml).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function extractXlsx(entries) {
  // 共享字符串表
  const shared = [];
  const ssBuf = entries.get('xl/sharedStrings.xml');
  if (ssBuf) {
    const xml = ssBuf.toString('utf8');
    const re = /<si>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = re.exec(xml))) shared.push(tagTexts(m[1], 't').join(''));
  }
  // 第一个工作表
  let sheetName = [...entries.keys()].filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0];
  if (!sheetName) throw new Error('xlsx 缺少工作表');
  const xml = entries.get(sheetName).toString('utf8');
  const rows = [];
  const rowRe = /<row[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(xml))) {
    const cells = [];
    const cellRe = /<c[^>]*?(?:\st="([^"]*)")?[^>]*>([\s\S]*?)<\/c>|<c[^>]*?(?:\st="([^"]*)")?[^>]*\/>/g;
    let cm;
    while ((cm = cellRe.exec(rm[1]))) {
      const t = cm[1] || cm[3] || '';
      const inner = cm[2] || '';
      let val = '';
      if (t === 's') {
        const v = tagTexts(inner, 'v')[0];
        val = shared[Number(v)] !== undefined ? shared[Number(v)] : (v || '');
      } else if (t === 'inlineStr') {
        val = tagTexts(inner, 't').join('');
      } else {
        val = tagTexts(inner, 'v')[0] || tagTexts(inner, 't').join('');
      }
      cells.push(val);
    }
    rows.push(cells.join('\t'));
  }
  return rows.join('\n').trim();
}

function extractPptx(entries) {
  const names = [...entries.keys()]
    .filter(k => /^ppt\/slides\/slide\d+\.xml$/.test(k))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]));
  if (!names.length) throw new Error('pptx 缺少幻灯片');
  return names.map((n, i) => {
    const texts = tagTexts(entries.get(n).toString('utf8'), 'a:t');
    return '—— 第 ' + (i + 1) + ' 页 ——\n' + texts.join('\n');
  }).join('\n\n').trim();
}

/* ---------------- 对外入口 ---------------- */
const MAX_CHARS = 200000;
function extractOfficeText(filePath, ext) {
  const buf = fs.readFileSync(filePath);
  const entries = readZip(buf);
  let text;
  if (ext === '.docx') text = extractDocx(entries);
  else if (ext === '.xlsx') text = extractXlsx(entries);
  else if (ext === '.pptx') text = extractPptx(entries);
  else throw new Error('不支持的 Office 格式：' + ext);
  const truncated = text.length > MAX_CHARS;
  return { text: truncated ? text.slice(0, MAX_CHARS) : text, truncated };
}

module.exports = { extractOfficeText, readZip };
