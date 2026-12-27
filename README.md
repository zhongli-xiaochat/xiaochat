# 小聊 XiaoChat

**一套可以自己部署、自己运营的即时通讯与社区软件，全部开源。**

官方仓库：[github.com/zhongli-xiaochat/xiaochat](https://github.com/zhongli-xiaochat/xiaochat) ｜ 官网：[zhongli.lol](https://zhongli.lol) ｜ 作者：钟李

> 当前版本：**5.0.236**（versionCode 389）｜ 许可证：**AGPL-3.0-only**

## 小聊是什么

小聊是一套单机可部署的聊天与社区系统：好友与群组、私聊/群聊实时消息、动态与发现页、管理后台、AI 客服与后台管家、Android APK 打包，一套代码全包含。服务端是 Node.js + Express + Socket.IO + SQLite（Node 内置 `node:sqlite`），不需要 MySQL、Redis 等额外数据库；前台与后台是原生 JS，APK 用 Capacitor 打包。设计目标是 **2 核 2GB 的小服务器也能跑**，个人、社群、学校/公司内部沟通都能自己搭、自己管数据。

## 适合谁

- **想拥有自己聊天站的人**：数据在自己服务器上，不依赖第三方平台的审核与封号。
- **独立开发者 / 学习者**：一套真实迭代中的完整产品代码，含前台、后台、服务端、APK 工程，可读、可改、可二次开发。
- **小团队 / 社群运营者**：有完整管理后台（用户、群组、内容、权限、发版、数据统计），不用从零造轮子。

不适合：需要超大规模集群、跨机房高可用的场景（当前是单实例架构）；以及想接真实金融业务的人（站内股票/彩票/贷款/钱包均为虚拟模拟玩法，见下方合规边界）。

## 🚀 一键部署（小白一条龙）

**完全没部署过网站也能装。** 详细图文级教程（买服务器、域名解析、安全组、HTTPS、备份、排错）见 **[deploy/README.md](deploy/README.md)**，最简单路径三选一：

**Windows 电脑（双击）**：下载本仓库 ZIP 并解压 → 进入 `deploy` 文件夹 → 双击 **`一键部署.bat`** → 输入服务器 IP、SSH 用户名、域名（可空）→ 自动上传并安装。

**Mac / Linux 电脑（双击）**：解压后双击 `deploy/一键部署.command`，其余同上。

**服务器上运行**（Ubuntu 22.04/24.04，2 核 2GB 起）：

```bash
git clone https://github.com/zhongli-xiaochat/xiaochat.git
cd xiaochat
bash deploy/install.sh --dry-run   # 可选：只检查环境，不改系统
bash deploy/install.sh             # 正式安装，会询问域名并自动配 HTTPS
```

脚本自动完成：装 Node.js 22 → 同步代码到 `/opt/xiaochat` → 生成随机密钥 → 装依赖 → systemd 开机自启 → 自动安装并启用人脸服务 face-svc（模型已随包附带，装失败自动降级为密码验证、不影响主站）→ Nginx 反代 + 免费 HTTPS 证书 → 健康检查。装完打开前台注册账号，再按脚本输出的命令把自己提升为站长即可。更新、备份、卸载、Docker 方式都在 `deploy/` 里：`update.sh`、`backup.sh`、`uninstall.sh`、`docker-compose.yml`。

> 开源范围：仅小聊软件自有代码全部开源（前台、后台、服务端、APK 工程、脚本与文档）。项目所有者的**博客网站不在开源范围内**，未包含在本仓库中。真实密钥、数据库、用户数据、签名私钥、专有第三方代码与未确认权利的素材也不在仓库内；第三方开源组件保留各自许可证（见 `THIRD_PARTY.md`）。

## 界面截图

> 以下为本仓库代码在本地隔离环境运行的真实界面截图（本地演示数据截图，非效果图）；账号、好友与数字均为演示数据，不含真实用户数据。

| 登录页 | 消息首页 | 发现页 | 我的页 |
|---|---|---|---|
| ![登录页](docs/screenshots/login.png) | ![消息首页](docs/screenshots/home.png) | ![发现页](docs/screenshots/discover.png) | ![我的页](docs/screenshots/profile.png) |

管理后台（数据看板 + AI 管家）：

![管理后台](docs/screenshots/admin.png)

## 功能概览

- **聊天**：账号/邮箱注册登录、好友与群组、私聊/群聊实时消息、图片/视频/文件/语音、引用/撤回/转发/收藏、置顶与免打扰、群管理（公告/禁言/踢人/入群审批）、二维码加好友与入群。
- **社区**：动态与发现页、相册、留言板、打卡、圣诞树祝福、云盘、音乐与短视频入口。
- **玩法**：象棋（含 AI）、股票/彩票/贷款/钱包等**站内虚拟模拟**玩法（不接真实充值提现，见下方合规说明）、商城装扮、成就与排行榜。
- **AI**：前台客服、后台 AI 管家、AI 聊天专区；模型服务商与 API Key 由部署者在后台自行配置（Key 加密存库，不写进代码），未配置时相关功能降级不可用。
- **安全**：支付密码（平台数字键盘）、人脸验证（可选，账号密码永远可用）、TOTP 二次验证、限流与风控、违规词拦截、审计日志、数据备份与恢复。
- **管理后台**（`/admin`）：数据总览、用户/群组/内容管理、权限管控、发版（上传 APK）、AI 与邮件配置、网站数据统计。

功能很多、历史迭代密集，部分入口依赖部署者自行配置的外部服务（AI、邮件、音乐服务等），未配置时应如实显示不可用，而不是假装可用。人脸识别模型已随包附带，一键部署会自动启用。

## 环境要求

- Node.js **≥ 22**（使用内置 `node:sqlite`）
- 可选：ffmpeg（视频转码）、Java 17（部分开源工坊模块）、Android Studio（构建 APK）

## 本地启动

```bash
npm install
cp .env.example .env
# 编辑 .env：至少填写 JWT_SECRET（随机长字符串，生成方法见 .env.example 注释）
# 对外访问时再填 SITE_URL=https://你的域名
npm start
# 前台 http://localhost:3000 ，后台 http://localhost:3000/admin
```

首次使用先在网页注册自己的账号，再把它提升为站长（owner）：

```bash
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('data/chat.db');db.prepare(\"UPDATE users SET role='owner' WHERE account='你的账号'\").run();console.log('已设为站长')"
```

本项目**没有默认管理员账号和默认密码**；JWT_SECRET 未设置、为占位值或过短时服务拒绝启动。

只读自检（不注册账号、不写业务数据）：

```bash
npm run smoke            # 默认探活本机 3000 端口
npm run smoke -- --base https://你的域名
```

## 配置说明（.env）

| 变量 | 必填 | 说明 |
|---|---|---|
| `JWT_SECRET` | 是 | 随机长字符串（≥32 字符）；同时是多类加密的派生根，泄露等于全站沦陷，务必离线备份 |
| `PORT` | 否 | 默认 3000 |
| `SITE_URL` | 对外时 | 站点公开地址，如 `https://chat.example.com`；邮件链接、Socket.IO 跨源白名单用它 |
| `FACE_ENC_KEY` / `AI_ENC_KEY` | 否 | 独立加密密钥；不设则由 JWT_SECRET 派生，设置后不要再改 |
| `FACE_SVC_*` | 否 | 人脸服务 face-svc（同机独立进程，默认仅监听 127.0.0.1:3101；一键部署自动生成并启用，手动部署不填也能由 JWT_SECRET 派生签名密钥） |
| `XC_APK_CERT_SHA256` | 发版时 | 你自己 APK 签名证书的 SHA-256 指纹；未配置时后台 APK 上传校验拒绝通过（fail-closed） |
| `USER_QUOTA_BYTES` | 否 | 单用户存储配额，默认 1GB |

AI 模型、邮件（SMTP/Resend）、支付相关参数都在**管理后台**里配置并加密存入数据库，不要写进代码或提交到仓库。真实 `.env`、数据库、上传文件、签名密钥永远不要提交（见 `.gitignore`）。

## 部署注意事项

- 新手直接用一键部署：见上方“一键部署”与 [deploy/README.md](deploy/README.md)（含服务器选购、域名解析、安全组、HTTPS、备份恢复、排错全流程）。
- 手动部署推荐：Node 22 + PM2（`pm2 start ecosystem.config.js`）或 Docker Compose（`deploy/docker-compose.yml`），前面加 Nginx/Caddy 反代并开启 HTTPS 与 WebSocket；请求体上限调到 110M 以上（视频上传）。
- 单实例运行：在线状态与房间在内存中，不要多开进程；3000 端口只给本机反代，公网只放行 80/443/SSH。
- 备份：`node scripts/backup.js`（一致性备份）；升级前先备份 `data/`，覆盖代码时不要覆盖 `data/`、`uploads/`、`.env`。
- 人脸服务是同机独立进程（`face-svc/`），模型权重已随包附带在 `public/face-models/`（face-api.js，MIT，见 THIRD_PARTY.md），一键部署会自动安装依赖、生成配置并启用；手动部署需在 `face-svc/` 单独 `npm install --omit=dev` 并启动该进程。不装或装失败时人脸功能自动降级为密码验证，不影响聊天本体。本开源包未附带部分图片/音视频素材，相关入口会显示缺失/不可用，部署者需自行准备有权使用的素材。

## 构建 Android APK

`android-app/` 是 Capacitor 工程说明：把 `capacitor.config.json` 的 `server.url` 改成你的站点地址后按其中步骤构建；`android/` 下是原生桥 Java 源码。前端 `public/js/app-bootstrap.js`、`public/js/music113.js`、`android/XcMusicService.java` 里的 `https://example.com` 是开源占位，打包前改成你自己的服务器地址。签名密钥（keystore）请自行生成并离线备份，丢了将无法覆盖更新已安装的 App。

## 目录结构

```
src/            服务端（Express 路由、Socket.IO、工具库）
public/         前台与后台静态资源（原生 JS/CSS）
face-svc/       人脸服务（同机独立进程，模型权重在 public/face-models/，一键部署自动启用）
android/        Android 原生桥源码
android-app/    Capacitor 打包说明与配置
third_party/    第三方开源组件（见 THIRD_PARTY.md 与各目录 LICENSE）
scripts/        备份、自检、打包等运维脚本
deploy/         一键部署（小白教程、安装/更新/备份/卸载脚本、Docker、Windows/Mac 双击入口）
docs/           协议文本与说明文档
```

## 安全与隐私

- 部署者是自己站点的数据控制者：聊天、钱包、人脸、定位等数据都存在你自己的服务器上，请按所在地法律做好隐私政策、用户协议、数据保留与删除机制；仓库内 `docs/用户协议.md`、`docs/隐私政策.md` 只是模板，**上线前必须按你的主体与业务改写**。
- 股票/彩票/贷款/钱包等为站内虚拟模拟玩法，不构成真实金融服务；如对外运营，请自行评估合规要求，不要接真实充值提现冒充金融业务。
- 发现安全问题请按 `SECURITY.md` 私下报告，不要公开贴出可利用细节；也不要对他人的站点做未经授权的测试。
- 采集类功能（定位、设备信息等）应以用户知情同意为前提，部署者需在协议中明示并提供关闭入口。

## 第三方声明

第三方组件的来源与许可证见 `THIRD_PARTY.md` 和 `third_party/` 各目录的 LICENSE 文件。本包已移除权利不明或无法确认可再分发的素材与二进制（见 THIRD_PARTY.md 的“已移除”一节）。

## 来源水印与验真

本仓库含显形版权声明（源文件头、NOTICE、版本接口与页面指纹）与多层来源标记（包括不易见的标记，删除一处其他层仍可识别；标记不联网、不收集信息、不改变业务逻辑）。官方发布包附 `release-manifest.json`（文件清单与 SHA256）及签名，验真：

```bash
node scripts/verify-origin.js
```

- 发布签名公钥：`keys/release-signing-public.pem`，公钥 SHA-256 指纹 `df0c5f051bc58d8a240fe41c4e5de69c82f3ed750cee75b79f07b98b6e930e3c`。
- 官方 Android APK（5.0.236）签名证书 SHA-256 指纹：`3a51231f5754b38350433589b866cd6751ae34f80d278e529b88d42be677dc41`。
- 如实说明：开源代码任何人都能修改，**无法做到物理上不可篡改**。水印与签名的作用是让改动可发现、官方版可验真；删除版权声明/NOTICE 违反 AGPL-3.0 要求，冒充官方违反 TRADEMARK.md。

## 许可证

小聊自有代码按 **GNU Affero General Public License v3.0（AGPL-3.0-only）** 开源，完整文本见仓库根目录 `LICENSE`：你可以自由使用、修改和分发；如果你修改后通过网络向用户提供服务，必须向这些用户提供修改后的源代码。第三方组件仍遵循其各自的许可证（见 `THIRD_PARTY.md`）。“小聊 / XiaoChat”名称与 Logo 的商标权利不随代码许可证授权，见 `TRADEMARK.md`。

<!-- 来源水印：本项目含多层来源标记，验真见 README。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ -->
