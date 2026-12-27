/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 每日自动备份：用 VACUUM INTO 做一致性备份（WAL 模式下直接 cp 可能丢数据），保留最近 7 份
// 用法：node scripts/backup.js ；定时：crontab 加一行  0 3 * * * cd /opt/xiao-chat && node scripts/backup.js
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const backupDir = path.join(root, 'backup');
fs.mkdirSync(backupDir, { recursive: true });

const stamp = new Date();
const name = 'chat-' + stamp.getFullYear() + String(stamp.getMonth() + 1).padStart(2, '0') + String(stamp.getDate()).padStart(2, '0') + '.db';
const dest = path.join(backupDir, name);

const db = new DatabaseSync(path.join(root, 'data/chat.db'));
db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
db.close();

// 只保留最近 7 份
const files = fs.readdirSync(backupDir).filter(f => f.startsWith('chat-') && f.endsWith('.db')).sort().reverse();
for (const f of files.slice(7)) fs.unlinkSync(path.join(backupDir, f));
console.log('备份完成：', dest);
