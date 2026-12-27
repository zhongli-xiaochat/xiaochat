/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 入群欢迎流程（groups.js 与 features38.js 共用）：
// 1) 插入 system 消息「{username} 加入了群聊」并 emit group:new；
// 2) 若群开了机器人且设了欢迎语，再插入一条机器人消息（{name} 替换为新人昵称）。
const db = require('../db');

function emitGroupMsg(gid, row, username, avatar) {
  try {
    const io = require('./io').getIo();
    if (io) io.to('group:' + gid).emit('group:new', { ...row, username, avatar });
  } catch {}
}
function insertGroupMsg(gid, fromId, type, content) {
  const info = db.prepare(
    "INSERT INTO messages_group (group_id, from_id, type, content, file_name, file_size, mentions, created_at) VALUES (?,?,?,?,'',0,'[]',?)"
  ).run(gid, fromId, type, content, Date.now());
  return db.prepare('SELECT * FROM messages_group WHERE id=?').get(Number(info.lastInsertRowid));
}
function welcomeJoin(gid, userId) {
  try {
    const u = db.prepare('SELECT username FROM users WHERE id=?').get(userId);
    const name = u ? u.username : '新成员';
    const sysRow = insertGroupMsg(gid, 0, 'system', `${name} 加入了群聊`);
    emitGroupMsg(gid, sysRow, '', '');
    const g = db.prepare('SELECT robot_on, robot_welcome FROM groups WHERE id=?').get(gid);
    if (g && g.robot_on && g.robot_welcome) {
      const text = String(g.robot_welcome).split('{name}').join(name);
      if (text.trim()) {
        const botRow = insertGroupMsg(gid, 0, 'text', text);
        emitGroupMsg(gid, botRow, '群机器人', '');
      }
    }
  } catch {}
}
module.exports = { welcomeJoin, insertGroupMsg, emitGroupMsg };
