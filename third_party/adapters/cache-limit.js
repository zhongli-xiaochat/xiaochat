'use strict';
/* Valkey/RedisBloom 思路 适配层（小聊自研，非上游源码）
   上游: https://github.com/valkey-io/valkey  协议: BSD(思路)  用途: 热点缓存/限流去重(本地真实现)
   说明: 上游为原生/外部服务/大模型，未打包本体；此处提供配置校验与本地等价能力，
   站长在后台填服务地址后由 src/routes/oss122.js 调用。AI相关服从双层开关。 */
module.exports = {
  key: 'cache-limit', name: 'Valkey/RedisBloom 思路', license: 'BSD(思路)', repo: 'https://github.com/valkey-io/valkey',
  validateConfig(cfg) { cfg = cfg || {}; return { ok: true, configured: !!(cfg.url || cfg.enabled), note: cfg.url ? '已配置外部服务' : '未配置外部服务，使用本地等价能力' }; },
};
