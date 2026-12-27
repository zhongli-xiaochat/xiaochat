/* batch3-fairy-stockfish 适配层：上游源码完整在 third_party/batch3-full/original-batch3.zip；Go/原生/GPL/AGPL/AI模型需自备服务或原生工程，服务器可选，不打包进APK分发。后台填服务地址后启用。 */
module.exports={validateConfig(cfg){return{configured:!!(cfg&&cfg.url),note:'batch3-fairy-stockfish 适配层已就绪，后台填服务地址后启用外部服务'};}};
