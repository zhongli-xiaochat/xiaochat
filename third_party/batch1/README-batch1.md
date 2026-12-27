# 第一批开源源码盘点（用户上传 _1__1_t18p.zip，94,196,608 字节）
实际包内共 5 个项目（README_先看这里.md 自述 5 个），解压后 224,888,712 字节/8176 文件；与转述的 56 个/两卷不一致，其余项目不在本包内，等后续批次。
|项目|协议|原路径|用途|状态|
|---|---|---|---|---|
|airbnb/lottie-android|Apache-2.0|02_相机与音视频/lottie-android|矢量动画|核心源码/LICENSE/heart.json动画已打包 third_party/batch1/lottie-android，工坊可试运行解析动画；Android原生库未编入APK(手工构建无Gradle依赖)，网页端用JSON动效等价|
|snakers4/silero-vad|MIT|02_相机与音视频/silero-vad|语音活动检测|Python核心源码/LICENSE已打包，服务端能量VAD真运行，模型权重未打包|
|apache/echarts|Apache-2.0|08_数据可视化/echarts|图表|LICENSE/package.json已打包，源码本体95MB未全塞交付包，clone脚本可拉；图表由已集成的Chart.js等价真运行|
|gabrielecirulli/2048|MIT|09_互动与游戏/2048|2048游戏|完整源码已打包，工坊内真玩|
|flame-engine/flame|MIT|09_互动与游戏/flame|Flutter游戏引擎|LICENSE/pubspec已打包，本体34MB且需Flutter工程，未编入APK，小游戏由本地五子棋/2048真运行|
GPL/AGPL项目本包内无；后续批次 Pikafish/Stockfish/libsignal 只做服务器可选进程/配置位，不打包进APK。
clone: git clone https://github.com/airbnb/lottie-android ; https://github.com/snakers4/silero-vad ; https://github.com/apache/echarts ; https://github.com/gabrielecirulli/2048 ; https://github.com/flame-engine/flame
