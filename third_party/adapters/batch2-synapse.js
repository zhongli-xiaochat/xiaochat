'use strict';
// 第二批适配层：AGPL-3.0服务器可选，不打包进APK；后台填服务地址启用
module.exports={validateConfig(cfg){return{configured:!!(cfg&&cfg.url),note:'AGPL-3.0服务器可选，不打包进APK；后台填服务地址启用'};}};
