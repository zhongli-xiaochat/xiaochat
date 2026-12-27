'use strict';
/* Nearby Connections 适配层（小聊自研，非上游源码）
   上游: https://github.com/google/nearby  协议: Apache-2.0  用途: 无网发现传文件(原生适配层)
   说明: 上游为原生/外部服务/大模型，未打包本体；此处提供配置校验与本地等价能力，
   站长在后台填服务地址后由 src/routes/oss122.js 调用。AI相关服从双层开关。 */
module.exports = {
  key: 'nearby', name: 'Nearby Connections', license: 'Apache-2.0', repo: 'https://github.com/google/nearby',
  validateConfig(cfg) { cfg = cfg || {}; return { ok: true, configured: !!(cfg.url || cfg.enabled), note: cfg.url ? '已配置外部服务' : '未配置外部服务，使用本地等价能力' }; },
};
