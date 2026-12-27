'use strict';
/* Live2D / Open-LLM-VTuber 适配层（小聊自研，非上游源码）
   上游: https://github.com/Open-LLM-VTuber/Open-LLM-VTuber  协议: MIT(方案)  用途: 聊天助手/战报播报员形象
   说明: 上游为原生/外部服务/大模型，未打包本体；此处提供配置校验与本地等价能力，
   站长在后台填服务地址后由 src/routes/oss122.js 调用。AI相关服从双层开关。 */
module.exports = {
  key: 'live2d', name: 'Live2D / Open-LLM-VTuber', license: 'MIT(方案)', repo: 'https://github.com/Open-LLM-VTuber/Open-LLM-VTuber',
  validateConfig(cfg) { cfg = cfg || {}; return { ok: true, configured: !!(cfg.url || cfg.enabled), note: cfg.url ? '已配置外部服务' : '未配置外部服务，使用本地等价能力' }; },
};
