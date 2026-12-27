'use strict';
// 第二批适配层：Kotlin协程需原生工程，当前JS并发池等价
module.exports={validateConfig(cfg){return{configured:!!(cfg&&cfg.url),note:'Kotlin协程需原生工程，当前JS并发池等价'};}};
