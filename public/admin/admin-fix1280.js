/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.54 后台风控面板：入口只在全部功能宫格，零浮钮 */
(function () {
  window.openGuard1280Panel = async function () {
    try {
      var r = await afetch('/admin/api/guard1280/panel');
      var d = r.data || r;
      var lines = [
        '24小时高风险登录尝试：' + d.risk_high_24h,
        '滑块验证 通过/失败（24h）：' + d.captcha_ok_24h + ' / ' + d.captcha_fail_24h,
        '蜜罐被访问累计：' + d.honey_hits,
        '24小时登录会话绑定：' + d.sessions_24h,
        '删除申请冷静期中：' + d.delete_cooling,
        '待处理举报：' + d.reports_pending,
        'E2EE开启用户：' + d.e2ee_users + '，一次性预密钥剩余：' + d.prekeys_left,
        '密码哈希算法：' + d.password_algo + '，加密密钥代号：' + d.enc_kid + '，设备签名密钥第' + d.key_epoch + '代',
        '递进惩罚：' + d.punishment_ladder.map(function (p) { return '错' + p.fails + '次→' + p.action; }).join('；'),
      ];
      if (window.aConfirm) await aConfirm(lines.join('\n'));
      else toast(lines.join('；'));
    } catch (e) { toast(e.message); }
  };
})();
