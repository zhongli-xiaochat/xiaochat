/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* nightly1307 后台夜间迭代层 2026-12-24 */
(function(){'use strict';window.XCNightlyAdmin={ver:'5.0.25',code:178};})();

/* v14 后台健康页中文人话兜底：英文状态词旁注中文（不改数据） */
(function(){var MAP={online:'运行中',offline:'已停止',error:'出错',ok:'正常',healthy:'健康',unhealthy:'不健康'};
  setInterval(function(){
    document.querySelectorAll('#tabContent td,#tabContent .muted,#tabContent span').forEach(function(el){
      if(el.children.length||el.dataset.xcZh)return;
      var t=(el.textContent||'').trim().toLowerCase();
      if(MAP[t]){el.dataset.xcZh='1';el.textContent=el.textContent.trim()+'（'+MAP[t]+'）';}
    });
  },2500);
})();
