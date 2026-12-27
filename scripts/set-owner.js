/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 把站长（owner）账号的登录账号和密码改成指定值
// 用法：node scripts/set-owner.js <新账号> <新密码>
// 原理：直接改数据库里 owner 账号的 account 与 password_hash（bcrypt），并让旧登录令牌失效
const path = require('path');
const bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');
const [account, password] = process.argv.slice(2);
if (!account || !password) { console.error('用法：node scripts/set-owner.js <新账号> <新密码>'); process.exit(1); }
if (!/^[A-Za-z0-9_]{3,20}$/.test(account)) { console.error('账号需为 3-20 位字母/数字/下划线'); process.exit(1); }
if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) { console.error('密码至少 8 位、含字母和数字'); process.exit(1); }
const db = new DatabaseSync(path.join(__dirname, '..', 'data', 'chat.db'));
const owner = db.prepare("SELECT id, account FROM users WHERE role='owner' ORDER BY id LIMIT 1").get();
if (!owner) { console.error('没找到 owner 账号，请先注册并提升第一个账号为站长'); process.exit(1); }
const dup = db.prepare('SELECT id FROM users WHERE account=? AND id!=?').get(account, owner.id);
if (dup) { console.error('新账号名已被其他用户占用'); process.exit(1); }
db.prepare('UPDATE users SET account=?, password_hash=?, token_version=COALESCE(token_version,0)+1 WHERE id=?')
  .run(account, bcrypt.hashSync(password, 10), owner.id);
console.log(`✅ 站长账号已修改：${owner.account} → ${account}（密码已更新，旧设备需重新登录）`);
