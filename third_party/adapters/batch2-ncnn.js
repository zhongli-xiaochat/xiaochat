'use strict';
// 第二批适配层：BSD原生推理需NDK工程，当前本地张量演示
module.exports={validateConfig(cfg){return{configured:!!(cfg&&cfg.url),note:'BSD原生推理需NDK工程，当前本地张量演示'};}};
