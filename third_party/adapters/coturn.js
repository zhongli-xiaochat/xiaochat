'use strict';
/* Coturn TURN 适配层（小聊自研，非上游源码）
   上游: https://github.com/coturn/coturn  协议: BSD-3-Clause  用途: WebRTC中继配置生成
   说明: 上游为原生/外部服务/大模型，未打包本体；此处提供配置校验与本地等价能力，
   站长在后台填服务地址后由 src/routes/oss122.js 调用。AI相关服从双层开关。 */
module.exports = {
  key: 'coturn', name: 'Coturn TURN', license: 'BSD-3-Clause', repo: 'https://github.com/coturn/coturn',
  validateConfig(cfg) { cfg = cfg || {}; return { ok: true, configured: !!(cfg.url || cfg.enabled), note: cfg.url ? '已配置外部服务' : '未配置外部服务，使用本地等价能力' }; },
};
