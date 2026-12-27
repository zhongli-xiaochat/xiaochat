/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 文件查档聚合：把散落在私聊/群聊消息、上传台账里的附件统一成一份文件清单。
// 用户端按"当前用户可达"过滤，后台用全站版。features25.js 与 admin.js 共用。
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { UPLOAD_ROOT } = require('./file');

const ATTACH_TYPES = ['file', 'image', 'video', 'audio', 'live'];

const CAT_BY_EXT = {
  pdf: 'pdf',
  doc: 'doc', docx: 'doc', txt: 'doc', md: 'doc', rtf: 'doc', odt: 'doc', wps: 'doc', log: 'doc',
  xls: 'sheet', xlsx: 'sheet', csv: 'sheet', ods: 'sheet',
  ppt: 'slide', pptx: 'slide', odp: 'slide',
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', bmp: 'image', svg: 'image',
  mp4: 'video', webm: 'video', mov: 'video', mkv: 'video', avi: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', aac: 'audio', flac: 'audio',
};
const CAT_LABEL = { doc: '文档', pdf: 'PDF', sheet: '表格', slide: '演示', image: '图片', video: '视频', audio: '音频', other: '其他' };

function extOf(name) {
  const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)(?:\?.*)?$/);
  return m ? m[1] : '';
}
function classify(name, msgType) {
  const cat = CAT_BY_EXT[extOf(name)];
  if (cat) return cat;
  if (msgType === 'image' || msgType === 'live') return 'image';
  if (msgType === 'video') return 'video';
  if (msgType === 'audio') return 'audio';
  return 'other';
}
// 把 /uploads/... URL 安全地解析为磁盘路径（防目录穿越）
function resolveUploadPath(url) {
  // (v1.15 体检) 与 utils/file 共用同一安全解析（兄弟目录前缀/畸形编码都拒绝）
  return require('./file').resolveUploadPath(url);
}
function diskSize(url) {
  const full = resolveUploadPath(url);
  if (!full) return 0;
  try { return fs.statSync(full).size; } catch { return 0; }
}
function baseName(url) {
  const clean = String(url || '').split('?')[0];
  try { return decodeURIComponent(clean.slice(clean.lastIndexOf('/') + 1)) || clean; } catch { return clean.slice(clean.lastIndexOf('/') + 1) || clean; }
}
function liveVideoOf(extra) {
  try { const o = JSON.parse(extra || ''); return o && o.video ? o.video : ''; } catch { return ''; }
}

function rowToItem(row, kind, all) {
  const url = row.content;
  const name = row.file_name || baseName(url);
  const videoUrl = row.type === 'live' ? liveVideoOf(row.extra) : '';
  let size = row.file_size || 0;
  if (!size) size = diskSize(url);
  let source;
  if (kind === 'private') source = all ? ('私聊 · ' + (row.from_name || '') + ' → ' + (row.to_name || '')) : ('私聊 · ' + (row.peer_name || ''));
  else source = '群聊 · ' + (row.group_name || '');
  return {
    id: (kind === 'private' ? 'p' : 'g') + row.id,
    kind, msg_id: row.id,
    name, cat: classify(name, row.type), ext: extOf(name), msg_type: row.type,
    size, url, video_url: videoUrl,
    from_id: row.from_id, from_name: row.from_name || '',
    source,
    conv_id: kind === 'private' ? row.peer_id : row.group_id,
    created_at: row.created_at || 0,
  };
}

// scope: { uid } 用户可达版；{ all:true } 全站版（可再按 user_id 过滤参与者/发送者）
function aggregateFiles(opts = {}) {
  const items = [];
  const seenUrl = new Set();
  const typeIn = ATTACH_TYPES.map(t => `'${t}'`).join(',');
  // 私聊
  let privSql = `SELECT m.*, fu.username AS from_name, tu.username AS to_name, pu.username AS peer_name,
      CASE WHEN m.from_id = m.to_id THEN m.to_id ELSE (CASE WHEN ? = m.from_id THEN m.to_id ELSE m.from_id END) END AS peer_id
    FROM messages m
    LEFT JOIN users fu ON fu.id = m.from_id
    LEFT JOIN users tu ON tu.id = m.to_id
    LEFT JOIN users pu ON pu.id = (CASE WHEN m.from_id = m.to_id THEN m.to_id ELSE (CASE WHEN ? = m.from_id THEN m.to_id ELSE m.from_id END) END)
    WHERE m.type IN (${typeIn}) AND (m.recalled IS NULL OR m.recalled = 0) AND m.content LIKE '/uploads/%'`;
  const privArgs = [opts.uid || 0, opts.uid || 0];
  if (!opts.all) { privSql += ' AND (m.from_id = ? OR m.to_id = ?)'; privArgs.push(opts.uid, opts.uid); }
  else if (opts.user_id) { privSql += ' AND (m.from_id = ? OR m.to_id = ?)'; privArgs.push(opts.user_id, opts.user_id); }
  for (const r of db.prepare(privSql).all(...privArgs)) { items.push(rowToItem(r, 'private', opts.all)); seenUrl.add(r.content); }
  // 群聊
  let grpSql = `SELECT m.*, fu.username AS from_name, g.name AS group_name, m.group_id AS group_id
    FROM messages_group m
    LEFT JOIN users fu ON fu.id = m.from_id
    LEFT JOIN groups g ON g.id = m.group_id
    WHERE m.type IN (${typeIn}) AND (m.recalled IS NULL OR m.recalled = 0) AND m.content LIKE '/uploads/%'`;
  const grpArgs = [];
  if (!opts.all) { grpSql += ' AND m.group_id IN (SELECT group_id FROM group_members WHERE user_id = ?)'; grpArgs.push(opts.uid); }
  else if (opts.user_id) { grpSql += ' AND m.from_id = ?'; grpArgs.push(opts.user_id); }
  for (const r of db.prepare(grpSql).all(...grpArgs)) { items.push(rowToItem(r, 'group', opts.all)); seenUrl.add(r.content); }
  // 上传台账（消息里没出现过的零散上传：头像外的直传、动态附件等）
  let ledSql = 'SELECT l.*, u.username AS from_name FROM upload_ledger l LEFT JOIN users u ON u.id = l.user_id WHERE 1=1';
  const ledArgs = [];
  if (!opts.all) { ledSql += ' AND l.user_id = ?'; ledArgs.push(opts.uid); }
  else if (opts.user_id) { ledSql += ' AND l.user_id = ?'; ledArgs.push(opts.user_id); }
  try {
    for (const r of db.prepare(ledSql).all(...ledArgs)) {
      if (seenUrl.has(r.url)) continue;
      seenUrl.add(r.url);
      const name = baseName(r.url);
      const cat = classify(name, '');
      if (cat === 'image' && /\/avatar\//.test(r.url)) continue; // 头像不算查档文件
      items.push({
        id: 'u' + r.id, kind: 'upload', msg_id: r.id,
        name, cat, ext: extOf(name), msg_type: 'file',
        size: r.size || diskSize(r.url), url: r.url, video_url: '',
        from_id: r.user_id, from_name: r.from_name || '',
        source: opts.all ? ('直传 · ' + (r.from_name || '')) : '我的上传', conv_id: 0, created_at: r.created_at || 0,
      });
    }
  } catch { /* upload_ledger 不存在时忽略 */ }
  items.sort((a, b) => b.created_at - a.created_at);
  return items;
}

function filterItems(items, q, cat) {
  let out = items;
  if (cat && CAT_LABEL[cat]) out = out.filter(i => i.cat === cat);
  if (q) {
    const kw = String(q).toLowerCase();
    out = out.filter(i => (i.name || '').toLowerCase().includes(kw) || (i.from_name || '').toLowerCase().includes(kw));
  }
  return out;
}

// 某用户是否可达某 URL（私聊参与者 / 群成员 / 自己上传）
function userCanAccess(uid, url) {
  if (!resolveUploadPath(url)) return false;
  const p = db.prepare(`SELECT 1 FROM messages WHERE content = ? AND (from_id = ? OR to_id = ?) LIMIT 1`).get(url, uid, uid);
  if (p) return true;
  const pe = db.prepare(`SELECT 1 FROM messages WHERE extra LIKE ? AND (from_id = ? OR to_id = ?) LIMIT 1`).get('%' + url + '%', uid, uid);
  if (pe) return true;
  const g = db.prepare(`SELECT 1 FROM messages_group WHERE (content = ? OR extra LIKE ?) AND group_id IN (SELECT group_id FROM group_members WHERE user_id = ?) LIMIT 1`).get(url, '%' + url + '%', uid);
  if (g) return true;
  try {
    const l = db.prepare('SELECT 1 FROM upload_ledger WHERE url = ? AND user_id = ? LIMIT 1').get(url, uid);
    if (l) return true;
  } catch {}
  return false;
}

// 后台：URL 是否在全站档案里（任意消息/台账引用）
function archiveHasUrl(url) {
  if (!resolveUploadPath(url)) return false;
  if (db.prepare('SELECT 1 FROM messages WHERE content = ? OR extra LIKE ? LIMIT 1').get(url, '%' + url + '%')) return true;
  if (db.prepare('SELECT 1 FROM messages_group WHERE content = ? OR extra LIKE ? LIMIT 1').get(url, '%' + url + '%')) return true;
  try { if (db.prepare('SELECT 1 FROM upload_ledger WHERE url = ? LIMIT 1').get(url)) return true; } catch {}
  return false;
}

// 找某 URL 对应的原始文件名（消息 file_name 优先）
function originalName(url) {
  const r = db.prepare("SELECT file_name FROM messages WHERE content = ? AND file_name != '' LIMIT 1").get(url)
    || db.prepare("SELECT file_name FROM messages_group WHERE content = ? AND file_name != '' LIMIT 1").get(url);
  return (r && r.file_name) || baseName(url);
}

// 还有多少处引用某 URL（删文件前确认）
function countRefs(url) {
  let n = 0;
  n += db.prepare('SELECT COUNT(*) c FROM messages WHERE content = ? OR extra LIKE ?').get(url, '%' + url + '%').c;
  n += db.prepare('SELECT COUNT(*) c FROM messages_group WHERE content = ? OR extra LIKE ?').get(url, '%' + url + '%').c;
  try { n += db.prepare('SELECT COUNT(*) c FROM upload_ledger WHERE url = ?').get(url).c; } catch {}
  return n;
}

module.exports = { aggregateFiles, filterItems, userCanAccess, archiveHasUrl, originalName, countRefs, resolveUploadPath, baseName, extOf, classify, CAT_LABEL };
