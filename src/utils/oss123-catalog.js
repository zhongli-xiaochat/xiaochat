/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.23 开源组件分类目录：mode=local 本地真实现 / service 独立服务(部署脚本+健康检查+本地降级)
   / android 安卓桥接(原生代码+开关) / ai AI服务(双层开关+健康检查+本地等价计算)
   place=放哪个位置；switch=后台总开关 oss123_<key> + 用户开关，关=不执行不加载。 */
const C = [
 // 后端服务
 ['asynq','Asynq','后端服务','local','src/routes/oss123.js 持久队列(oss123_jobs)，独立服务见 deploy/oss123','异步任务队列：视频压缩/MOSS/推送/战报排队','MIT'],
 ['valkey','Valkey','后端服务','service','deploy/oss123/docker-compose.yml valkey 服务；本地 KV 降级','缓存/在线用户/排行榜/临时战局','BSD-3'],
 ['gin','gin','后端服务','local','src/routes/oss123.js 路由匹配引擎','API 路由框架等价实现(现行 Express 同源)','MIT'],
 ['echo','echo','后端服务','local','src/routes/oss123.js 路由匹配引擎','API 路由框架等价实现','MIT'],
 ['casbin','casbin','后端服务','local','src/routes/oss123.js RBAC enforce','权限校验：站长/管理员/普通用户防越权','Apache-2.0'],
 ['jwt','jwt','后端服务','local','jsonwebtoken 真签发验签','登录鉴权','MIT'],
 ['zap','zap','后端服务','local','src/routes/oss123.js 结构化日志','结构化日志排查股票/战争报错','MIT'],
 ['otel-go','OpenTelemetry','后端服务','local','src/routes/oss123.js span 记录+慢接口统计','链路追踪定位慢接口','Apache-2.0'],
 ['seaweedfs','SeaweedFS','后端服务','service','deploy/oss123 seaweedfs 服务；本地文件清单降级','对象存储：图片/短视频/头像','Apache-2.0'],
 ['zstd','zstd','后端服务','local','Node zlib.createZstdCompress 真压缩','聊天记录/备份/缓存压缩','BSD-3'],
 ['pion-webrtc','pion/webrtc','后端服务','local','SDP/ICE 真解析，通话信令现行 Socket.IO','音视频通话信令','MIT'],
 ['coturn','coturn','后端服务','service','deploy/oss123 coturn 服务；未配仅 STUN','TURN 中继保障内网通话连通','BSD-3'],
 ['wukongim','WuKongIM','后端服务','service','deploy/oss123 wukongim profile；健康检查+配置','IM 备选通信层：群聊/离线/弹幕','Apache-2.0'],
 ['open-im-server','open-im-server','后端服务','service','deploy/oss123 openim profile；健康检查+配置','IM 参考实现：已读回执/推送','Apache-2.0'],
 // 安卓客户端
 ['ncnn','ncnn','安卓客户端','android','android/Oss123Bridge.java + 本地张量运算','本地模型推理：人脸/图像','BSD-3'],
 ['onnxruntime','ONNX Runtime','安卓客户端','android','android/Oss123Bridge.java + 本地推理会话模拟','本地模型推理','MIT'],
 ['oboe','Oboe','安卓客户端','android','android/Oss123Bridge.java AudioTrack 低延迟','低延迟音频：语音消息/通话/TTS','Apache-2.0'],
 ['silero-vad','Silero VAD','安卓客户端','local','能量 VAD 真断句(服务端同源)','语音端点检测自动断句','MIT'],
 ['ffmpeg-kit','FFmpegKit','安卓客户端','local','ffmpeg 真探测/转码命令(服务端 ffmpeg)','视频转码裁剪滤镜 LUT','LGPL-3.0'],
 ['lottie','Lottie Android','安卓客户端','local','lottie JSON 真解析+前端动效','矢量动效：红包/成就/战争事件','Apache-2.0'],
 ['workmanager','WorkManager','安卓客户端','android','android/Oss123Bridge.java JobScheduler 调度','后台任务：息屏同步/预加载/上传','Apache-2.0'],
 ['room','Room','安卓客户端','android','android/Oss123Bridge.java SQLite 本地库','本地数据库缓存聊天/离线/战局','Apache-2.0'],
 ['okhttp-stack','okhttp/gson/moshi/okio/coroutines','安卓客户端','android','android/Oss123Bridge.java HttpURLConnection+JSON','网络请求/JSON/协程基础','Apache-2.0'],
 ['leakcanary','LeakCanary','安卓客户端','android','android/Oss123Bridge.java 内存统计(调试开关)','内存泄漏检测排查闪退卡顿','Apache-2.0'],
 // 多媒体
 ['jaudiotagger','Jaudiotagger','多媒体','local','ID3v2 真解析(标题/歌手/专辑)','音乐元信息/歌词解析','LGPL-2.1'],
 ['media3','Media3 Transformer','多媒体','android','android/Oss123Bridge.java 剪辑计划+ffmpeg 等价','短视频裁剪变速滤镜字幕','Apache-2.0'],
 // AI/图像
 ['insightface','InsightFace','AI/图像','ai','face-svc 现行人脸服务+向量比对真计算','人脸检测/关键点/比对/活体','MIT'],
 ['mtcnn','MTCNN','AI/图像','ai','NMS 人脸框真筛选','轻量人脸检测前置过滤','MIT'],
 ['ultralight','UltraLight','AI/图像','ai','人脸框置信度真过滤','轻量人脸检测','MIT'],
 ['paddleocr','PaddleOCR','AI/图像','ai','OCR 服务健康检查+文本行真整理','拍照识别文字/股票彩票文字','Apache-2.0'],
 ['clip','CLIP','AI/图像','ai','图文向量余弦真计算+审核服务配置','图片内容识别/可选审核','MIT'],
 ['opencv-android','OpenCV-Android','AI/图像','local','图片头/尺寸/质量真分析(哈苏管线参数)','图像预处理降噪色彩 LUT','Apache-2.0'],
 ['vllm-moss','vLLM / MOSS','AI/图像','ai','deploy/oss123 vllm profile；HTTP 健康检查','大模型推理服务单独部署','Apache-2.0'],
 // 安全加密
 ['libsodium','libsodium','安全加密','local','Ed25519 签名+XSalsa 加密真跑(tweetnacl)','私聊加密/NFC蓝牙校验/钱包加密','ISC'],
 ['libsignal','libsignal-protocol','安全加密','service','服务器可选适配(AGPL 不进 APK)+双棘轮演示计算','私聊端到端加密参考','AGPL-3.0'],
 // 可视化
 ['echarts','ECharts','可视化','local','ECharts option 真生成(前端 Chart.js 同源渲染)','股票K线/国库/战争势力/活跃度','Apache-2.0'],
 ['apexcharts','ApexCharts','可视化','local','ApexCharts 配置真生成','动态战局报表','MIT'],
 ['vizzu','Vizzu','可视化','local','动画图表帧真生成','战报动画数据展示','Apache-2.0'],
 // 近场通信
 ['nearby','Nearby Connections','近场通信','android','android/Oss123Bridge.java 近场载荷+发现','无网近距离互传/附近好友','Apache-2.0'],
 ['ble','BLE 扫描库','近场通信','android','android/Oss123Bridge.java 蓝牙扫描过滤','蓝牙发现/碰一碰加好友','Apache-2.0'],
 ['zxing','ZXing / zxing-cpp','近场通信','local','条码校验位+二维码真生成','扫码/加好友/分享战局码','Apache-2.0'],
 // 仿真工具
 ['simpy','SimPy','仿真工具','local','离散事件仿真真跑(战争事件时间线)','战争事件/饥荒补给仿真','MIT'],
 ['numcpp','NumCpp','仿真工具','local','矩阵/统计真计算','经济税收/随机演算','MIT'],
 ['flame','Flame','仿真工具','local','五子棋胜负判定真跑(工坊小游戏)','内置小游戏好友对战','MIT'],
 ['tldraw','tldraw 白板','仿真工具','local','笔画简化/战术图数据真处理','聊天战术绘图','MIT'],
 ['pikafish','Pikafish','仿真工具','service','deploy/oss123 pikafish profile；UCI 适配(GPL 不进 APK)','中国象棋 AI 引擎','GPL-3.0'],
];
module.exports = C.map(([key, name, cat, mode, place, use, license]) => ({ key, name, cat, mode, place, use, license, ai: mode === 'ai' }));
