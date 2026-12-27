// 密钥不在此文件写死：JWT_SECRET 等从项目根目录 .env 读取（cp .env.example .env 后填写），主服务与 face-svc 共用同一份 .env。
module.exports = {
  apps: [{
    name: 'xiao-chat',
    script: 'src/server.js',
    instances: 1, // 单实例：在线状态与房间都在内存中，不要多开
    max_memory_restart: '600M',
    env: { NODE_ENV: 'production', PORT: 3000 }
  }, {
    /* (28) 人脸服务 face-svc：同机独立进程，仅监听 127.0.0.1:3101，公网不暴露。
       主服务经 HMAC 签名 + 一次性 nonce 调用它做特征提取/比对；它挂了主站自动降级为密码验证。
       首次部署需先在 face-svc/ 里执行一次 npm install（依赖 canvas + face-api.js）。 */
    name: 'face-svc',
    script: 'face-svc/server.js',
    instances: 1,
    max_memory_restart: '500M',
    env: { NODE_ENV: 'production', FACE_SVC_PORT: 3101, FACE_SVC_HOST: '127.0.0.1', FACE_SVC_MAX_CONC: 2 }
  }]
};
