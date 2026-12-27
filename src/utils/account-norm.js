/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.23.21 账号规范化：trim/NFKC全角转半角/零宽字符清除/小写，锁定计数与查询统一口径，防空格变体绕过
function normAccount(a){return String(a||'').normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g,'').trim().toLowerCase().slice(0,254);}
module.exports={normAccount};
