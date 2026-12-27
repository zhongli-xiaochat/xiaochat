# 小聊安卓 APK 打包说明（Capacitor 壳）

原理：APK 是一个原生壳，打开后直接加载你服务器上的小聊网页（和 PWA 同一套代码）。
好处：网站更新后 App 自动就是最新版，不用重新打包；坏处：手机必须联网（聊天应用本来就必须联网）。

## 打包步骤（在你自己的电脑上，约 30 分钟，只需做一次）

1. 装 Node.js 22（nodejs.org 下载 LTS）和 Android Studio（developer.android.com，免费），Android Studio 里装好 Android SDK（向导默认会装）。
2. 把本文件夹（android-app）拷到电脑上，进到文件夹里打开终端：
   - `npm install`
   - `npx cap add android`（生成 android 原生工程）
3. 打开 `capacitor.config.json`，把 `server.url` 改成你的小聊地址，如 `https://chat.example.com`（必须是 HTTPS，否则摄像头/语音/通话用不了）。
4. `npx cap sync android`
5. `npx cap open android` 打开 Android Studio，等 Gradle 同步完成（第一次较慢，要下载依赖）。
6. 换图标（可选）：把 `android/app/src/main/res` 里的图标换成项目 `public/img/icons/icon-512.png`（Android Studio 里右键 res → New → Image Asset 向导最方便）。
7. 生成 APK：Android Studio 菜单 Build → Build App Bundle(s) / APK(s) → Build APK(s)。
   生成的调试版 APK 在 `android/app/build/outputs/apk/debug/app-debug.apk`，可以直接发给朋友安装（手机要允许"安装未知来源应用"）。
8. 要发应用商店或长期分发，再走 Build → Generate Signed Bundle / APK，用向导建一个签名密钥（keystore 文件务必备份，丢了以后更新不了这个 App）。

## 注意
- 通话/扫码/拍照在壳里需要原生权限：Capacitor 的 Camera 插件和 AndroidManifest 权限已在同步时处理大半，如遇摄像头打不开，在 Android Studio 的 AndroidManifest.xml 里确认有 CAMERA、RECORD_AUDIO、MODIFY_AUDIO_SETTINGS 三条权限。
- 推送：PWA 的 Web Push 在安卓 Chrome/壳内可用；要原生推送需接 Firebase（FCM），属于进阶配置，需要时再说。
