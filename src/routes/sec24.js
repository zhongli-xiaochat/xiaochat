/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (24) 用户端安全接口：人机验证（模块3）+ 安全管家 Web 脚本防护状态（模块2）
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const sec24 = require('../utils/sec24');
const scan = require('../utils/filescan');

const router = express.Router();

// 图形验证码：被限流后前端来取（公开接口，靠 id+哈希校验，5 分钟一次性）
router.get('/captcha', (req, res) => {
  const c = sec24.makeCaptcha(req.ip);
  res.json({ ok: true, id: c.id, svg: c.svg, expires_in: 300 });
});
router.post('/captcha/verify', (req, res) => {
  const { id, code } = req.body || {};
  const r = sec24.verifyCaptcha(id, code, req.ip);
  if (!r.ok) return res.status(400).json({ msg: r.msg || '验证码不正确或已过期，请刷新重试' });
  res.json({ ok: true, proof: r.proof, msg: '验证通过，10 分钟内放行（请求时带 x-captcha-proof 头）' });
});

// 安全管家：Web 脚本防护状态（真实策略与本人今日拦截数据）
router.get('/webshield', auth, (req, res) => {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const myBlocked = db.prepare('SELECT COUNT(*) c FROM sec_content_blocks WHERE user_id=? AND created_at>=?').get(req.userId, today.getTime()).c;
  const muted = sec24.isMuted(req.userId);
  res.json({
    xss_filter: sec24.on('xss_screen', '1'),
    xss_action: sec24.get('xss_action', 'block'),
    worm_guard: sec24.on('worm_detect', '1'),
    csrf_guard: true, // server.js 同源校验中间件常开（Origin/Referer 与 Host 比对）
    upload_scan: scan.policy('upload_scan', '1') === '1',
    my_blocked_today: myBlocked,
    muted,
    note: 'Web 脚本防护在服务端对消息、动态、留言、资料等全部用户内容生效，命中危险代码的内容会被拦截并隔离，不会展示给任何人。',
  });
});

module.exports = router;
