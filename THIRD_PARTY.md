# 第三方组件与素材声明

小聊自有代码按 AGPL-3.0-only 开源（见 LICENSE 与 LICENSE-CHOICE.md）；本文件登记仓库内的第三方内容。第三方代码保留其原许可证，完整文本见各目录 `LICENSE` 文件。

## 一、已打包的第三方开源库（vendored，含 LICENSE）

以下组件位于 `third_party/<名称>/`，均为上游源码/构建产物 + LICENSE 一并打包，许可证以各目录 LICENSE 为准：

| 组件 | 许可证 |
|---|---|
| dayjs / marked / qrcode-generator / chart.js / howler / konva / fflate / lunr / matter-js / bwip-js / validator / otpauth / zxcvbn / croner / geolib / wink-sentiment / sortablejs / cropperjs / short-uuid | MIT |
| dompurify | MPL-2.0 OR Apache-2.0 |
| pako | MIT AND Zlib |
| fuse.js / localforage | Apache-2.0 |
| highlight.js / rrule | BSD-3-Clause |
| chess.js / leaflet | BSD-2-Clause |
| tweetnacl | Unlicense |
| simple-statistics / canvas-confetti | ISC |

`public/vendor122/` 是上述部分库（canvas-confetti、chart.js、cropperjs、dompurify、howler、konva、leaflet、localforage、sortablejs）的前端构建文件，文件头保留版权与许可证声明，完整 LICENSE 见 `third_party/` 对应目录。

`third_party/compiled1291/` 仅保留 ECharts 构建文件 `echarts.min.js`（Apache-2.0，见 `LICENSE-echarts.txt`）与构建报告；其余上游源码与二进制已移除（见第三节）。

`third_party/batch1/` 保留 2048（MIT，含其 ClearSans 字体文件，随 2048 上游分发）、lottie-android（Apache-2.0）、silero-vad（MIT）、echarts/flame 的 LICENSE 与说明文件；本体未打包的在各自 README 中如实标注。

npm 依赖（express、socket.io、jsonwebtoken、bcryptjs、multer、cors、compression、dotenv、web-push 等）由 `package.json`/`package-lock.json` 声明，安装时从 npm 获取，各自遵循其许可证（以 MIT 为主）。`face-svc/` 依赖 canvas 与 face-api.js（MIT），人脸模型权重已随包附带，见下。

### 人脸识别：face-api.js 与模型权重（MIT）

- 库：[face-api.js](https://github.com/justadudewhohacks/face-api.js) 0.22.2，作者 Vincent Mühler，MIT 许可证。`face-svc/package.json` 声明依赖，安装时从 npm 获取；前端构建文件 `public/js/vendor/face-api.min.js` 保留其版权声明。
- 模型权重位于 `public/face-models/`，来自 face-api.js 项目的 weights，随本包一并分发（MIT）：

  | 文件 | 用途 | 大小 |
  |---|---|---|
  | `tiny_face_detector_model-*` | 人脸检测（Tiny Face Detector） | 约 193KB |
  | `face_landmark_68_model-*` | 68 点人脸关键点 | 约 357KB |
  | `face_recognition_model-*` | 人脸特征提取（128 维描述子） | 约 6.4MB |

- 识别模型的网络结构与权重源于 dlib 作者 Davis King 训练的 ResNet 人脸识别模型（`dlib_face_recognition_resnet_model_v1`），经 face-api.js 移植为 TensorFlow.js 格式。小聊自研的是模型外围代码：活体动作判定、质量检测、多帧融合、模板加密与降级兜底，属小聊自有代码。
- 部署者无需再单独下载模型：一键部署脚本会自动安装 face-svc 并启用人脸服务（见 `deploy/README.md`）。

## 二、仅适配层/登记、无本体代码的组件

`third_party/adapters/` 是小聊自研的适配层代码，`src/utils/oss122-registry.js`、`oss123-catalog.js`、`oss1291-catalog.js` 是组件登记目录。其中登记为 GPL-3.0 / AGPL-3.0 / LGPL 的项目（如 tinode、synapse、libsignal、stockfish、pikafish、fairy-stockfish、ffmpeg-kit、jaudiotagger 等）在本包中**没有本体代码**，仅有适配/登记；部署者如自行引入本体，须自行遵守其许可证并评估与本项目许可证的兼容性。适配层中提及的商标与项目名归各自权利人所有，不代表背书。

原始登记表（`third_party/README.md`）内容附后，供核对来源链接。

## 三、已从本包移除（权利不明/专有/二进制/个人素材）

以下内容无法确认可再分发，已从本开源包移除，相关功能入口将显示缺失/不可用或降级，部署者需自行准备有权使用的替代品：

- 哈苏相机相关说明与原包引用（专有应用与他人商标，未附带任何 APK）。
- 吉祥物/奶蛙/Hello Kitty 风格图片与笑声音频（他人 IP/个人素材）：`public/img/mascot*`、`public/audio/`。
- 装扮商城图片、车辆图片、圣诞树图片、种子短视频：`public/assets/`、`public/img/shop-vehicles/`、`public/img/tree1240/`、`public/video/`（生成/来源权利未逐项确认）。
- 第三方上游源码大包清单与编译二进制：`third_party/batch*-full/`、`third_party/compiled1291/upstream/`、`bin/`、`oss1291.jar`（许可证文件不齐全且含二进制，不适合直接再分发）。
- 生产运维文档、内部测试脚本与历史发布说明（含生产环境信息）。

保留的品牌图片仅 `public/img/xiaochat-logo.png` 与 `public/img/icons/`（项目自有 Logo/图标）；名称与 Logo 的商标权利不随代码许可证转让，二次分发请勿冒充官方。

## 四、字体

除 2048 上游自带的 ClearSans 外，本包未打包其他字体文件；界面使用系统字体栈。

---

## 附：third_party/README.md 原始登记

# third_party 开源组件（v1.22）

vendored：上游源码+LICENSE 真打包；adapter：适配层源码（上游原生/外部服务未打包本体）。

- dayjs · dayjs · MIT · vendored · 消息/战报时间格式化 · git+https://github.com/iamkun/dayjs.git
- marked · marked · MIT · vendored · 留言墙/动态排版 · git+https://github.com/markedjs/marked.git
- dompurify · dompurify · (MPL-2.0 OR Apache-2.0) · vendored · Markdown渲染防XSS · git://github.com/cure53/DOMPurify.git
- qrcode-generator · qrcode-generator · MIT · vendored · 加好友/分享战局二维码 · git+https://github.com/kazuhikoarase/qrcode-generator.git
- chart.js · chart.js · MIT · vendored · 股票/战争/后台图表 · git+https://github.com/chartjs/Chart.js.git
- howler · howler · MIT · vendored · 音乐/提示音 · git://github.com/goldfire/howler.js.git
- konva · konva · MIT · vendored · 白板/战术图 · git://github.com/konvajs/konva.git
- pako · pako · (MIT AND Zlib) · vendored · 备份/历史压缩 · git+https://github.com/nodeca/pako.git
- fflate · fflate · MIT · vendored · 导出导入打包 · git+https://github.com/101arrowz/fflate.git
- fuse.js · fuse.js · Apache-2.0 · vendored · 好友/公司搜索 · git+https://github.com/krisk/Fuse.git
- lunr · lunr · MIT · vendored · 聊天记录搜索 · git+https://github.com/olivernn/lunr.js.git
- highlight.js · highlight.js · BSD-3-Clause · vendored · 留言墙代码块 · git://github.com/highlightjs/highlight.js.git
- matter-js · matter-js · MIT · vendored · 小游戏物理 · git+https://github.com/liabru/matter-js.git
- chess.js · chess.js · BSD-2-Clause · vendored · 棋类小游戏 · git+https://github.com/jhlywa/chess.js.git
- bwip-js · bwip-js · MIT · vendored · 分享码/票据码 · git+https://github.com/metafloor/bwip-js.git
- validator · validator · MIT · vendored · 注册/表单校验 · git+https://github.com/validatorjs/validator.js.git
- tweetnacl · tweetnacl · Unlicense · vendored · 私聊加密/签名 · git+https://github.com/dchest/tweetnacl-js.git
- otpauth · otpauth · MIT · vendored · 二次验证 · git+https://github.com/hectorm/otpauth.git
- zxcvbn · zxcvbn · MIT · vendored · 注册改密提示 · git+https://github.com/dropbox/zxcvbn.git
- croner · croner · MIT · vendored · 巡检/开奖调度 · git+https://github.com/Hexagon/croner.git
- rrule · rrule · BSD-3-Clause · vendored · 打卡/提醒 · git://github.com/jakubroztocil/rrule.git
- leaflet · leaflet · BSD-2-Clause · vendored · 定位轨迹地图 · git://github.com/Leaflet/Leaflet.git
- geolib · geolib · MIT · vendored · 距离/围栏 · git+https://github.com/manuelbieh/geolib.git
- simple-statistics · simple-statistics · ISC · vendored · 行情/活跃度统计 · git://github.com/simple-statistics/simple-statistics.git
- wink-sentiment · wink-sentiment · MIT · vendored · 动态氛围/审核辅助 · git+https://github.com/winkjs/wink-sentiment.git
- localforage · localforage · Apache-2.0 · vendored · 离线缓存 · git://github.com/localForage/localForage.git
- canvas-confetti · canvas-confetti · ISC · vendored · 红包/成就动效 · git+https://github.com/catdad/canvas-confetti.git
- sortablejs · sortablejs · MIT · vendored · 列表排序 · git://github.com/SortableJS/Sortable.git
- cropperjs · cropperjs · MIT · vendored · 头像/相册裁剪 · git+https://github.com/fengyuanchen/cropperjs.git
- short-uuid · short-uuid · MIT · vendored · 分享短码 · git+https://github.com/oculus42/short-uuid.git
- wukongim · WuKongIM 悟空IM · Apache-2.0 · adapter · 频道/弹幕/离线消息备选通信层 · https://github.com/WuKongIM/WuKongIM
- live2d · Live2D / Open-LLM-VTuber · MIT(方案) · adapter · 聊天助手/战报播报员形象 · https://github.com/Open-LLM-VTuber/Open-LLM-VTuber
- whiteboard · tldraw 白板思路 · MIT(思路) · adapter · 聊天涂鸦/战争战术图(本地Canvas真实现) · https://github.com/tldraw/tldraw
- minigames · Flame 小游戏思路 · MIT(思路) · adapter · 五子棋/你画我猜(本地真实现) · https://github.com/flame-engine/flame
- media3 · Media3 Transformer · Apache-2.0 · adapter · 快刷裁剪变速字幕(原生适配层) · https://github.com/androidx/media
- opencv-lut · OpenCV LUT · Apache-2.0 · adapter · 哈苏/富士LUT导入预览(适配层) · https://github.com/opencv/opencv
- jaudiotagger · Jaudiotagger · LGPL(仅接口) · adapter · 歌曲信息歌词读取(适配层) · https://github.com/marcoc1710/jaudiotagger
- labelstudio · Label Studio · Apache-2.0 · adapter · 人脸难例审核标注(内置等价) · https://github.com/HumanSignal/label-studio
- clip · CLIP 内容审核 · MIT · adapter · 图片审核可选模型(适配层) · https://github.com/openai/CLIP
- paddleocr · PaddleOCR · Apache-2.0 · adapter · 拍照识字/票据识别(适配层) · https://github.com/PaddlePaddle/PaddleOCR
- nearby · Nearby Connections · Apache-2.0 · adapter · 无网发现传文件(原生适配层) · https://github.com/google/nearby
- nfc-tag · NFC Tag 读写 · Apache-2.0 · adapter · 碰一碰名片红包标记 · https://developer.android.com/develop/connectivity/nfc
- silero-vad · Silero VAD · MIT · adapter · 语音消息断句(能量VAD真实现) · https://github.com/snakers4/silero-vad
- porcupine · Porcupine 唤醒词 · Apache-2.0(引擎) · adapter · 喊话唤起AI(适配层) · https://github.com/Picovoice/porcupine
- task-queue · Asynq 任务队列思路 · MIT(思路) · adapter · 视频/AI/推送排队(本地真队列) · https://github.com/hibiken/asynq
- cache-limit · Valkey/RedisBloom 思路 · BSD(思路) · adapter · 热点缓存/限流去重(本地真实现) · https://github.com/valkey-io/valkey
- coturn · Coturn TURN · BSD-3-Clause · adapter · WebRTC中继配置生成 · https://github.com/coturn/coturn
- onnx-ncnn · ONNX Runtime / NCNN · MIT/BSD · adapter · 人脸/CLIP本地推理(适配层) · https://github.com/microsoft/onnxruntime
- otel-trace · OpenTelemetry 思路 · Apache-2.0 · adapter · 请求耗时追踪(本地真实现) · https://github.com/open-telemetry/opentelemetry-js
- zstd-pack · Zstd 压缩思路 · BSD(思路) · adapter · 备份压缩(fflate等价真实现) · https://github.com/facebook/zstd

- MapleStock（FengYeTrade/MapleStock，MIT 声明）· 玩法借鉴：10 只 A 股对战房、90 万模拟资金、倒计时砸盘、买入拉升、富豪排行榜等玩法参数；小聊自研实现，未复制其代码、素材与默认口令。

<!-- 来源水印：本项目含多层来源标记，验真见 README。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ -->
