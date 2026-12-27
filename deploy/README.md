# 小聊 XiaoChat 一键部署 · 小白一条龙教程

> 目标：**完全没部署过网站的人，照着这一页也能把小聊装到自己的服务器上。**
> 你只需要准备：一台服务器、一个域名（可选但强烈建议）、30 分钟左右的时间。
> 全程不用改代码。脚本会自动装 Node.js、生成密钥、建系统服务、配域名和 HTTPS。

官方仓库：https://github.com/zhongli-xiaochat/xiaochat
官网：https://zhongli.lol

---

## 0. 先看懂全貌（1 分钟）

小聊跑起来需要三样东西：

| 东西 | 是什么 | 打个比方 |
|---|---|---|
| 服务器 | 一台 24 小时开机的云电脑，代码和数据都放这里 | 店面 |
| 域名 | 别人访问你网站时输入的地址，如 `chat.example.com` | 门牌号 |
| HTTPS 证书 | 让地址变成 `https://` 开头、内容加密传输 | 门锁 |

部署流程就是：**买服务器 → 域名解析到服务器 → 运行一键脚本 → 注册账号 → 把自己提升为站长 → 后台配置**。

三种部署方式选一种即可：

| 方式 | 适合谁 | 操作 |
|---|---|---|
| **A. Windows 双击**（最简单） | 本机是 Windows 的小白 | 下载仓库 → 双击 `deploy/一键部署.bat` → 填 IP/用户名/域名 |
| **B. Mac/Linux 双击** | 本机是 Mac 或 Linux | 双击 `deploy/一键部署.command`（Mac 首次右键“打开”） |
| **C. 服务器上运行** | 会用 SSH 登录服务器的人 | `git clone` 后运行 `bash deploy/install.sh` |
| **D. Docker** | 熟悉 Docker 的人 | 见本文第 9 节 |

三种方式装出来的东西一样：代码在 `/opt/xiaochat`，数据在 `/opt/xiaochat/data` 与 `uploads`，服务名 `xiaochat`，开机自启、崩溃自动重启。

---

## 1. 买服务器

### 1.1 配置怎么选

| 项目 | 最低能跑 | 推荐（正式用） | 说明 |
|---|---|---|---|
| CPU | 1 核 | **2 核** | 聊天、图片处理、后台一起用 |
| 内存 | 1GB（勉强） | **2GB 起** | 小聊单进程 + SQLite，2GB 是舒服线 |
| 硬盘 | 20GB | **40~50GB SSD** | 图片/视频/备份都占硬盘，用户多要更大 |
| 带宽 | 1Mbps | **3~5Mbps 起** | 发图片视频吃带宽；带宽小打开慢 |
| 系统 | — | **Ubuntu 22.04 或 24.04** | 一键脚本只支持 Ubuntu/Debian；别选 Windows 系统 |
| 地域 | — | 离你的用户近 | 用户在国内选国内/香港/新加坡；注意备案要求（见 2.3） |

### 1.2 在哪买

腾讯云轻量应用服务器、阿里云轻量/ECS、华为云、Vultr、DigitalOcean、Hetzner 等都可以。**选“轻量应用服务器”类产品最省心**，自带公网 IP 和防火墙面板。

买的时候注意：

- 系统镜像选 **Ubuntu 22.04 / 24.04**，不要选带宝塔/1Panel 的应用镜像（不是不能用，但和一键脚本的 Nginx 可能冲突；纯净系统最稳）。
- 记下三样东西：**公网 IP、SSH 用户名（常见 `root` 或 `ubuntu`）、密码**。密码只存在你自己的密码管理器里，**不要发聊天、不要写进任何文件、不要提交 Git**。
- 新手活动价很便宜，但续费可能涨价；先买 1 个月或 1 年试，别一上来买 3 年。
- 服务器到期会被释放、数据全没。开自动续费或设到期提醒，并定期把备份下载到本地（第 11 节）。

### 1.3 放行端口（安全组 / 防火墙）

在云厂商控制台找到这台服务器的**安全组 / 防火墙**，放行以下入站端口：

| 端口 | 用途 | 必须吗 |
|---|---|---|
| 22 | SSH 登录服务器 | 必须（建议只放行你自己的 IP，更安全） |
| 80 | HTTP，申请 HTTPS 证书也要用 | 绑域名必须 |
| 443 | HTTPS 正式访问 | 绑域名必须 |
| 3000 | 小聊本机端口 | **只在不用域名、IP 直连时**才放行；绑域名后不要放行 |

> 最常见的“装好了打不开”就是安全组没放行。脚本只能管服务器内部，管不了云厂商控制台，这一步必须你自己点。

---

## 2. 买域名并解析

### 2.1 买域名

在阿里云、腾讯云、Cloudflare、Namecheap、Dynadot 等注册商买一个域名即可，一年几十元。**域名和服务器不在同一家完全没问题。**

建议用子域名跑小聊，例如主域名 `example.com`，小聊用 `chat.example.com`，以后主站、博客还能用别的子域名，互不影响。

### 2.2 添加解析记录

到域名注册商的 **DNS 解析**页面，添加两条 **A 记录**：

| 主机记录 | 类型 | 记录值 | TTL |
|---|---|---|---|
| `chat`（你想要的子域名） | A | 你的服务器公网 IP | 600（10 分钟）或默认 |
| `www` | A | 你的服务器公网 IP | 600 或默认 |

如果就想用主域名本身（`example.com`），主机记录填 `@`。

注意：

- 记录值填**公网 IP**，不要填内网 IP（`192.168.*`、`10.*`、`172.16.*` 都是内网）。
- 同一个主机记录不要同时存在 A 记录和 CNAME，会冲突。
- TTL 是“解析缓存多久”，改解析后最长等 TTL 时间才全网生效；新加记录一般几分钟生效。

### 2.3 备案提醒（国内服务器）

服务器在中国大陆且域名要对外提供网站服务，通常需要 **ICP 备案**，没备案域名会被拦截。嫌麻烦可以选香港/新加坡/日本等境外服务器，一般免备案，但国内访问速度略慢。请按你所在地和服务商的规则办，本文不构成法律意见。

### 2.4 检查解析是否生效

在你自己电脑上打开终端（Windows 用 PowerShell，Mac 用终端）：

```bash
ping chat.example.com
```

看到回复的 IP 是你的服务器公网 IP，就说明解析生效了。也可以用在线 DNS 查询工具查 A 记录。**解析没生效就先别跑带域名的安装**，HTTPS 证书会申请失败（脚本会降级成 HTTP 并提示，解析好了重跑即可）。

---

## 3. 方式 A：Windows 双击一键部署（最简单）

1. 打开官方仓库 https://github.com/zhongli-xiaochat/xiaochat ，点绿色 **Code** 按钮 → **Download ZIP**，下载后**解压**（不要在压缩包里直接双击）。
2. 进入解压出的文件夹，再进入 `deploy` 文件夹。
3. 双击 **`一键部署.bat`**。
4. 按提示输入：
   - 服务器公网 IP
   - SSH 用户名（直接回车默认 `root`；腾讯云 Ubuntu 镜像常是 `ubuntu`）
   - 域名（没有就直接回车；有就填 `chat.example.com` 这种，不要带 `https://`）
   - 证书通知邮箱（可跳过）
5. 确认后脚本自动打包、上传、在服务器上安装。中间会让你输服务器密码：**输入时屏幕不显示任何字符，这是正常的**，输完按回车。
6. 看到“部署完成”和前台/后台地址，就装好了。跳到第 6 节注册站长账号。

前提：Windows 10/11 自带 `ssh`、`scp`、`tar`。如果提示没找到 ssh：设置 → 应用 → 可选功能 → 添加 **OpenSSH 客户端**，装完重新双击。

> 脚本不会保存你的密码，也不会把密码写进任何文件；密码只在 SSH 连接时由你亲自输入。

## 4. 方式 B：Mac / Linux 双击一键部署

1. 同样下载并解压仓库，进入 `deploy` 文件夹。
2. Mac 双击 **`一键部署.command`**（第一次被系统拦住时，右键 → 打开 → 再点打开）；Linux 在终端运行 `bash deploy/一键部署.command`。
3. 其余步骤和 Windows 一样：填 IP、用户名、域名，输密码，等完成。

## 5. 方式 C：在服务器上直接运行

会 SSH 的人最推荐这种，全程在服务器上完成：

```bash
# 1. SSH 登录服务器（把 IP 换成你的）
ssh root@你的服务器IP

# 2. 下载代码
apt-get update && apt-get install -y git
git clone https://github.com/zhongli-xiaochat/xiaochat.git
cd xiaochat

# 3. 先只检查、不改系统，看看环境有没有问题（可选但推荐）
bash deploy/install.sh --dry-run

# 4. 正式安装（会询问域名；也可以直接带参数）
bash deploy/install.sh
# 或者：bash deploy/install.sh --domain chat.example.com --email you@example.com
```

脚本会自动完成：装基础依赖 → 装 Node.js 22 → 同步代码到 `/opt/xiaochat` → 生成随机密钥 `.env`（权限 600）→ 装依赖 → 建 systemd 服务并开机自启 → **自动安装并启用人脸服务 face-svc**（模型权重已随包附带，见第 9.5 节；装失败只降级为密码验证，不中断主站）→ （有域名时）配 Nginx 反代并申请 HTTPS → 健康检查。

重复运行脚本是安全的：会先备份旧的 `data/`、`uploads/`、`.env`，同步代码时不覆盖这三项，密钥不会被重置。

### 常用参数

```bash
bash deploy/install.sh --dry-run          # 只检查
bash deploy/install.sh --domain 域名       # 绑域名 + HTTPS
bash deploy/install.sh --port 3000         # 改本机端口
bash deploy/install.sh --with-ffmpeg       # 同时装 ffmpeg（视频转码）
bash deploy/install.sh --no-face           # 不装人脸服务（降级为密码验证）
bash deploy/install.sh --yes               # 不询问，直接装
```

---

## 6. 装完第一件事：注册并提升站长账号

小聊**没有默认管理员、没有默认密码**（这是故意的，默认密码等于把后台送给全网扫描的人）。

1. 打开前台地址（`https://你的域名` 或 `http://服务器IP:3000`），**注册你自己的账号**。密码用强密码，不要和服务器密码、邮箱密码相同。
2. 回到服务器终端，把刚注册的账号提升为站长（把 `你的账号` 换成你注册的账号名）：

```bash
cd /opt/xiaochat
sudo -u xiaochat node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('data/chat.db');const r=db.prepare(\"UPDATE users SET role='owner' WHERE account=?\").run('你的账号');console.log('已更新',r.changes,'个账号')"
```

看到“已更新 1 个账号”就成功了。如果是 0，说明账号名写错了，去前台确认自己的账号名再跑一次。

3. 退出登录再重新登录，打开后台 `https://你的域名/admin`，确认能进。
4. **立刻在后台开启 TOTP 二次验证**（用手机验证器 App 扫码），并把恢复码离线保存。后台能改用户、资金和全站配置，是整个站最敏感的入口。

---

## 7. 后台配置（AI、邮件等）

这些都在后台网页里配置，**不要改代码、不要把 Key 写进 `.env` 以外的地方，更不要提交 Git**：

- **AI 模型**：后台填模型服务商的 Base URL、模型名和 API Key。Key 加密存数据库。先确认服务商的计费方式：免费额度用完会不会自动转付费、要不要绑卡，自己看清再填。没配 AI 时，客服/管家等 AI 功能会如实显示不可用，不影响聊天本体。
- **邮件**：后台配 SMTP 或邮件服务商，用于注册验证码、找回密码。发件域名要按服务商要求加 SPF/DKIM/DMARC 解析，否则容易进垃圾箱或被拒收。先用自己的邮箱实测一封验证码邮件再开放注册。
- **站点信息**：站名、公告、协议文本。仓库里的用户协议/隐私政策只是模板，**上线前必须按你的主体和业务改写**。
- **发版（APK）**：后台上传你自己签名的 APK 前，先在 `.env` 填 `XC_APK_CERT_SHA256`（你 APK 签名证书的 SHA-256 指纹）；没填时后台会拒绝所有 APK 上传，这是防冒充的安全设计，不是 bug。

---

## 8. HTTPS 证书说明

- 绑域名安装时，脚本用 Certbot（Let's Encrypt 免费证书）自动申请并配置续期，正常情况你什么都不用管。
- 申请失败的常见原因：域名没解析到本机、安全组没放行 80/443、域名被备案拦截、申请太频繁被限流。脚本会先用 HTTP 让网站能开，并打印重试命令；问题解决后在服务器运行：

```bash
sudo certbot --nginx -d chat.example.com
```

- 证书 90 天有效，Certbot 的定时任务会自动续期。可以手动验一次：`sudo certbot renew --dry-run`。
- **不用域名、IP + HTTP 访问时，密码和聊天内容在网络上是明文**，只适合临时测试，正式给别人用务必绑域名开 HTTPS。摄像头、定位、推送等浏览器能力也要求 HTTPS。

---

## 9. 方式 D：Docker 部署

适合熟悉 Docker 的人。服务器先装 Docker 与 Compose 插件，然后：

```bash
git clone https://github.com/zhongli-xiaochat/xiaochat.git
cd xiaochat
cp .env.example .env
# 编辑 .env：填 JWT_SECRET（随机长字符串）和 SITE_URL
# 生成密钥：openssl rand -hex 48
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml ps      # 看健康状态
docker compose -f deploy/docker-compose.yml logs -f # 看日志
```

- 打开 `http://服务器IP:3000`，后台 `/admin`，注册与提升站长同第 6 节（提升命令在容器里跑：`docker compose -f deploy/docker-compose.yml exec xiaochat node -e "..."`，命令内容同上）。
- 数据在仓库目录的 `data/`、`uploads/`、`backup/`（挂载卷），删容器不删数据；**删这三个文件夹等于删站**。
- 正式运营同样要在前面加 Nginx/Caddy 反代 + HTTPS，并把 compose 里的端口改成只绑本机 `127.0.0.1:3000:3000`。
- 仓库根目录也有一份基础版 `Dockerfile` / `docker-compose.yml`；`deploy/` 里的是带健康检查、日志轮转、非 root 运行的完整版，推荐用 `deploy/` 这份。
- Docker 方式同样自动启用人脸：compose 会多起一个 `face-svc` 容器（模型在镜像里），只在容器内部网络监听 3101、不映射公网端口；关人脸：`docker compose -f deploy/docker-compose.yml stop face-svc`。

---

## 9.5 人脸服务 face-svc（自动启用，不用手动装）

人脸登录/支付验证由同机独立进程 `face-svc` 提供，模型权重已随包附带在 `public/face-models/`（face-api.js，MIT 许可证；识别模型源于 dlib，来源见仓库 `THIRD_PARTY.md`），**一键部署会自动装好并启用，不需要你再下载模型或填 Key**。

- **怎么启用**：`deploy/install.sh` 自动完成装依赖（canvas/face-api.js）→ 在 `.env` 补齐 `FACE_SVC_*` 配置（签名密钥随机生成、不回显）→ 建 systemd 服务 `xiaochat-face` 开机自启 → 健康检查模型就绪。Docker 方式自动多起一个 `face-svc` 容器。
- **装失败会怎样**：只降级，不中断主站。人脸入口自动回落账号密码验证，聊天、钱包、后台照常。修好后重跑 `bash deploy/install.sh` 即可补装。
- **资源占用**：纯 JS 推理，常驻内存约 200–500MB，识别时短时吃 CPU；2 核 2GB 能跑，人多时识别会排队变慢（默认并发 2、短队列等待）。服务器只有 1GB 内存时建议 `--no-face` 关闭，先保聊天流畅。
- **端口安全**：face-svc 只监听 `127.0.0.1:3101`（Docker 为容器内部网络），**不要在云安全组放行 3101**，公网不需要、也不应该能访问它；主站通过 HMAC 签名调用，防重放。
- **数据边界**：人脸原图只在内存处理，不落盘、不进日志；存库的是加密后的特征模板。`FACE_ENC_KEY`/`JWT_SECRET` 改了旧模板会解不开，不要乱改 `.env` 里的密钥。
- **关闭方法**（任选其一）：
  - 安装时不装：`bash deploy/install.sh --no-face`
  - 已装后停用：`sudo systemctl disable --now xiaochat-face`（人脸自动降级为密码验证；想恢复：`sudo systemctl enable --now xiaochat-face`）
  - Docker：`docker compose -f deploy/docker-compose.yml stop face-svc`
- **常用命令**：`sudo systemctl status xiaochat-face` 看状态；`sudo journalctl -u xiaochat-face -n 100 --no-pager` 看日志（日志不含人脸图片与特征）。

---

## 10. 日常运维命令速查

```bash
sudo systemctl status xiaochat        # 服务状态
sudo systemctl restart xiaochat       # 重启
sudo systemctl stop xiaochat          # 停服
sudo journalctl -u xiaochat -n 100 --no-pager   # 最近 100 行日志
sudo journalctl -u xiaochat -f        # 实时日志（Ctrl+C 退出）
curl http://127.0.0.1:3000/api/version/current  # 版本接口探活
sudo systemctl status xiaochat-face   # 人脸服务状态（日志：journalctl -u xiaochat-face）
sudo nginx -t                         # 检查 Nginx 配置
df -h                                 # 看磁盘还剩多少
free -h                               # 看内存
```

文件都在哪：

| 路径 | 内容 | 能删吗 |
|---|---|---|
| `/opt/xiaochat/src`、`public` | 代码 | 更新时会被覆盖，别手改（改了下次更新就没了） |
| `/opt/xiaochat/data/chat.db` | 全部业务数据库 | **绝对不能删**，删了全站数据没了 |
| `/opt/xiaochat/uploads` | 用户上传的图片/视频/文件 | 不能删 |
| `/opt/xiaochat/.env` | 密钥配置（权限 600） | 不能删、不能改 JWT_SECRET、不能外传 |
| `/opt/xiaochat-backups` | 脚本自动备份 | 定期下载到本地后可清理旧的 |

---

## 11. 备份与恢复

### 备份

```bash
bash deploy/backup.sh
```

会把 `data/`、`uploads/`、`.env` 打包到 `/opt/xiaochat-backups/xiaochat-backup-时间.tar.gz`（权限 600）。**备份包含密钥和全部聊天数据**：下载到离线硬盘/安全处，不要传公开网盘、不要发聊天。

建议加定时备份（每天凌晨 3 点）：

```bash
crontab -e
# 加一行：
0 3 * * * cd /opt/xiaochat && bash deploy/backup.sh >> /var/log/xiaochat-backup.log 2>&1
```

并定期把备份**下载到服务器以外**（自己电脑/移动硬盘）。只放在同一台服务器上的备份，服务器被释放或硬盘坏了就一起没了，不叫备份。

### 恢复

```bash
sudo systemctl stop xiaochat
cd /opt/xiaochat
sudo tar -xzf /opt/xiaochat-backups/xiaochat-backup-时间.tar.gz -C /opt/xiaochat
sudo chown -R xiaochat:xiaochat /opt/xiaochat
sudo chmod 600 /opt/xiaochat/.env
sudo systemctl start xiaochat
curl http://127.0.0.1:3000/api/version/current
```

恢复会覆盖现有数据，动手前先给现状也做一次备份。

---

## 12. 更新升级

```bash
# 方式一：在新代码目录里运行（Windows/Mac 双击部署的，先把新代码传上去）
cd ~/xiaochat-src        # 或你放新代码的目录
bash deploy/update.sh

# 方式二：/opt/xiaochat 本身是 git clone 的
bash deploy/update.sh --git
```

更新脚本会：先自动备份 → 同步新代码（保留 `data/`、`uploads/`、`.env`）→ 装依赖 → 重启 → 健康检查。更新后打开前台、后台、发一条消息确认正常。

注意：

- **不要覆盖 `data/`、`uploads/`、`.env`**，手动覆盖代码时也要避开这三项。
- 不要改 `JWT_SECRET`，改了所有人被踢下线、加密存的 AI Key 等也解不开。
- 大版本更新前先看仓库的更新说明；更新失败先看日志，实在不行用更新前备份恢复（第 11 节）。

## 13. 卸载

```bash
bash deploy/uninstall.sh              # 只停服务、删系统配置，保留全部数据
bash deploy/uninstall.sh --purge-data # 彻底删除 /opt/xiaochat（要手动输入 DELETE，不可恢复）
```

默认卸载后数据还在，重新运行 `bash deploy/install.sh` 就能装回来。彻底删除前务必先备份并下载到本地。

---

## 14. 常见报错排查

| 现象 | 先查什么 | 怎么解决 |
|---|---|---|
| 双击 bat 提示没找到 ssh/tar | Windows 没装 OpenSSH | 设置→应用→可选功能→添加 OpenSSH 客户端 |
| 上传/SSH 连不上、超时 | IP、安全组 22 端口、服务器是否开机 | 控制台确认公网 IP 和安全组；本机 `ping IP` |
| 密码输了没反应 | SSH 输入密码不显示字符 | 正常现象，输完回车；输错会提示重新输入 |
| 装完 IP:3000 打不开 | 安全组没放行 3000；服务没起来 | 放行 3000；服务器上 `systemctl status xiaochat` 看状态 |
| 域名打不开 | 解析没生效；安全组 80/443 | `ping 域名` 看 IP 对不对；放行端口；等 TTL |
| HTTPS 申请失败 | 解析/端口/备案/限流 | 先用 HTTP，修好后 `sudo certbot --nginx -d 域名` |
| 打开是 Nginx 欢迎页 | 默认站点抢了请求 | `sudo rm /etc/nginx/sites-enabled/default` 后 `sudo systemctl restart nginx` |
| 502 Bad Gateway | 小聊进程没起来或端口不对 | `journalctl -u xiaochat -n 100` 看报错；确认 `.env` 的 PORT 和 Nginx 反代一致 |
| 服务反复重启 | .env 密钥缺失/太短、数据库损坏、内存不足 | 看日志第一行报错；JWT_SECRET 至少 32 字符随机串 |
| 注册收不到验证码邮件 | 邮件没配或进垃圾箱 | 后台检查 SMTP/邮件服务配置，查 SPF/DKIM，先自测 |
| 上传大视频失败 | Nginx 请求体上限 | 本脚本已设 110m；自改配置别调小；也查磁盘空间 |
| 磁盘满了 | uploads/备份/日志占满 | `df -h`、`du -sh /opt/xiaochat/*`；清理旧备份，扩容硬盘 |
| 内存不够、很卡 | 配置太低或用户太多 | 升到 2 核 2GB 起；关掉不用的可选服务 |
| 后台 APK 上传被拒绝 | 没填证书指纹 | `.env` 填 `XC_APK_CERT_SHA256` 后重启（见第 7 节） |
| 提升站长显示更新 0 个 | 账号名写错 | 确认前台注册的账号名，大小写也要对 |
| 人脸验证用不了/提示降级 | face-svc 没起来或模型未就绪 | `systemctl status xiaochat-face`、`journalctl -u xiaochat-face -n 100`；确认 `public/face-models/` 权重齐全；修好重跑 `bash deploy/install.sh`。降级期间密码验证照常可用 |
| 人脸识别很慢 | 纯 JS 推理吃 CPU、并发排队 | 2 核 2GB 是下限；人多升配置，或 `--no-face` 关闭人脸保聊天流畅 |

排查时**不要把 `.env`、数据库、完整日志里的密钥贴到网上求助**；描述问题时打码 IP、域名、账号即可。

---

## 15. 费用与注意事项

- **服务器**：主要成本，轻量服务器活动价每月几十元起，续费看清价格；带宽和硬盘升级都要加钱。
- **域名**：每年几十元，注意续费，过期会被别人抢注。
- **HTTPS 证书**：Let's Encrypt 免费，自动续期。
- **AI / 邮件服务**：按服务商计费，免费额度用完可能收费或停服；**先设用量上限、关掉自动续费/超额转付费**，别绑不设防的支付方式。
- **流量**：图片视频多时流量费可能比服务器还贵，关注控制台流量用量。
- 本项目本身 AGPL-3.0 开源免费；你运营站点产生的数据、内容与合规责任归你自己。

## 16. 安全与隐私底线（务必看完）

1. **密钥永不外传**：`.env`、JWT_SECRET、API Key、服务器密码、数据库备份，不要发聊天、不要截图、不要提交 Git、不要传公开网盘。泄露了立刻轮换（服务器密码、API Key）并改强密码。
2. **后台是命门**：强密码 + TOTP 二次验证；有条件再给 `/admin` 加 Nginx IP 白名单（示例见仓库 `nginx.conf.example`）。
3. **SSH 加固**：改强密码或用密钥登录；安全组 22 端口尽量只放行你自己的 IP。
4. **定期备份并下载到本地**，并偶尔真的恢复一次验证备份可用。
5. **协议与合规**：用户协议、隐私政策按你的主体改写；采集定位/设备信息等要明示并可关闭；股票/彩票/贷款/钱包是站内虚拟模拟玩法，不要接真实充值提现冒充金融业务；对外运营请自行评估备案、实名、内容审核等要求。
6. **不要对别人的站点做未经授权的测试**；自己站发现问题先备份再修。
7. 开源范围：本仓库只开源小聊软件自有代码，项目所有者的博客网站不在开源范围内。名称与 Logo 商标不随代码授权，Fork 改名与冒充官方的边界见 `TRADEMARK.md`；来源水印与验真见 README。

---

装不下去时，先把报错最后几十行（打码 IP/域名/账号）留好，对照第 14 节逐项查。绝大多数问题出在安全组、域名解析和密码这三处。
