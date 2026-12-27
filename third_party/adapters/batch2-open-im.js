'use strict';
// 第二批适配层：Go IM服务适配层，后台填服务地址启用
module.exports={validateConfig(cfg){return{configured:!!(cfg&&cfg.url),note:'Go IM服务适配层，后台填服务地址启用'};}};
