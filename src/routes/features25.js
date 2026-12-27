/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 本轮 f25：文件查档中心（我的文件聚合 / 在线预览 / 原文件下载）。
   聚合逻辑在 src/utils/file-archive.js（与后台查档共用）；
   Office 文本提取在 src/utils/office-extract.js（零依赖手工解析 zip）。 */
const express = require('express');
const fs = require('fs');
const { Transform } = require('stream');
const { auth } = require('../middleware/auth');
const fa = require('../utils/file-archive');
const { extractOfficeText } = require('../utils/office-extract');
const { tierOf } = require('../utils/speed');
const router = express.Router();
router.use(auth);

// f29 下载限速：按用户当前速度档（会员档/速度包）做令牌桶节流，1 秒窗口匀速放行
function makeThrottle(rateKbps) {
  const bps = Math.max(1, rateKbps) * 1024;
  let windowStart = Date.now();
  let sentInWindow = 0;
  const stream = new Transform({
    transform(chunk, enc, cb) {
      let off = 0;
      const step = () => {
        const t = Date.now();
        if (t - windowStart >= 1000) { windowStart = t; sentInWindow = 0; }
        const remain = bps - sentInWindow;
        if (remain <= 0) { setTimeout(step, Math.max(10, 1000 - (t - windowStart))); return; }
        const n = Math.min(chunk.length - off, remain);
        stream.push(chunk.subarray(off, off + n));
        sentInWindow += n; off += n;
        if (off < chunk.length) setTimeout(step, 15);
        else cb();
      };
      step();
    },
  });
  return stream;
}

const TEXT_EXTS = ['txt', 'md', 'json', 'js', 'ts', 'css', 'csv', 'log', 'ini', 'yaml', 'yml', 'xml', 'sh', 'sql'];
const OFFICE_EXTS = ['docx', 'xlsx', 'pptx'];
const TEXT_LIMIT = 512 * 1024;

function pageOf(req) {
  const page = Math.max(1, parseInt(req.query.page || '1') || 1);
  const size = Math.min(100, Math.max(1, parseInt(req.query.size || '30') || 30));
  return { page, size };
}

// ---------- 我的文件中心 ----------
router.get('/files', (req, res) => {
  const { page, size } = pageOf(req);
  let items = fa.aggregateFiles({ uid: req.userId });
  items = fa.filterItems(items, req.query.q, req.query.cat);
  const total = items.length;
  res.json({ total, page, size, list: items.slice((page - 1) * size, page * size) });
});

// ---------- 文本类在线读取 ----------
router.get('/text', (req, res) => {
  const url = String(req.query.url || '');
  const full = fa.resolveUploadPath(url);
  if (!full) return res.status(400).json({ msg: '文件地址不合法' });
  if (!fa.userCanAccess(req.userId, url)) return res.status(403).json({ msg: '无权查看该文件' });
  const ext = fa.extOf(url);
  if (!TEXT_EXTS.includes(ext)) return res.status(400).json({ msg: '该格式不支持文本预览' });
  if (!fs.existsSync(full)) return res.status(404).json({ msg: '文件已不存在' });
  try {
    const st = fs.statSync(full);
    const buf = fs.readFileSync(full);
    const cut = buf.slice(0, TEXT_LIMIT);
    res.json({ text: cut.toString('utf8'), truncated: st.size > TEXT_LIMIT, size: st.size, name: fa.originalName(url) });
  } catch (e) { res.status(500).json({ msg: '读取失败：' + e.message }); }
});

// ---------- Office 在线预览（提取文本） ----------
router.get('/office', (req, res) => {
  const url = String(req.query.url || '');
  const full = fa.resolveUploadPath(url);
  if (!full) return res.status(400).json({ msg: '文件地址不合法' });
  if (!fa.userCanAccess(req.userId, url)) return res.status(403).json({ msg: '无权查看该文件' });
  const ext = fa.extOf(url);
  if (!OFFICE_EXTS.includes(ext)) return res.status(400).json({ msg: '该格式不支持 Office 预览' });
  if (!fs.existsSync(full)) return res.status(404).json({ msg: '文件已不存在' });
  try {
    const out = extractOfficeText(full, '.' + ext);
    res.json({ text: out.text, truncated: out.truncated, name: fa.originalName(url) });
  } catch (e) {
    // 优雅降级：解析不了就明确提示下载，不抛 500
    res.json({ text: '', error: '该文件无法在线提取文本（' + e.message + '），请下载后用 Office/WPS 打开' });
  }
});

// ---------- 原文件下载 ----------
router.get('/download', (req, res) => {
  const url = String(req.query.url || '');
  const full = fa.resolveUploadPath(url);
  if (!full) return res.status(400).json({ msg: '文件地址不合法' });
  if (!fa.userCanAccess(req.userId, url)) return res.status(403).json({ msg: '无权下载该文件' });
  if (!fs.existsSync(full)) return res.status(404).json({ msg: '文件已不存在' });
  const name = fa.originalName(url);
  res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(name));
  res.setHeader('Content-Type', 'application/octet-stream');
  // f29：按请求者当前速度档节流输出（档位见 utils/speed：会员档或速度包）
  const tier = tierOf(req.userId);
  res.setHeader('X-Speed-Kbps', String(tier.rate_kbps));
  res.setHeader('X-Speed-Source', encodeURIComponent(tier.source));
  fs.createReadStream(full).pipe(makeThrottle(tier.rate_kbps)).pipe(res);
});

module.exports = router;
