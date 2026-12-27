#!/usr/bin/env bash
# Copyright (C) 2026 钟李 (XiaoChat)
# SPDX-License-Identifier: AGPL-3.0-only
# 小聊 XiaoChat 一键安装脚本（Ubuntu / Debian）
#
# 最简单用法（在服务器上、仓库根目录里）：
#   bash deploy/install.sh
# 只检查不改系统：
#   bash deploy/install.sh --dry-run
# 指定域名（已解析到本机时自动配 Nginx + HTTPS）：
#   bash deploy/install.sh --domain chat.example.com --email you@example.com
#
# 安全原则：
# - 不回显、不上传任何密钥；.env 权限 600。
# - 重复运行先备份已有 data/、uploads/、.env，同步代码时不覆盖这三项。
# - 没有默认管理员、没有默认密码；装完请自己注册账号再提升为站长。

set -Eeuo pipefail

APP_NAME="xiaochat"
APP_USER="xiaochat"
INSTALL_DIR="/opt/xiaochat"
BACKUP_ROOT="/opt/xiaochat-backups"
APP_PORT="3000"
DOMAIN=""
CERT_EMAIL=""
DRY_RUN=0
ASSUME_YES=0
WITH_FFMPEG=0
WITH_FACE=1
FACE_PORT="3101"
SOURCE_DIR=""

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_SOURCE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

usage() {
  cat <<'EOF'
小聊 XiaoChat 一键安装

用法：
  bash deploy/install.sh [选项]

选项：
  --dry-run              只检查环境并打印计划，不修改系统
  --domain 域名          例如 chat.example.com；填了会配置 Nginx，并尝试申请 HTTPS 证书
  --email 邮箱           HTTPS 证书通知邮箱（可选）
  --port 端口            小聊本机端口，默认 3000
  --dir 目录             安装目录，默认 /opt/xiaochat
  --source 目录          源码目录，默认是本脚本所在仓库根目录
  --with-ffmpeg          同时安装 ffmpeg（视频转码需要，体积较大）
  --no-face              不安装人脸服务 face-svc（人脸功能降级为密码验证）
  --face-port 端口       人脸服务本机端口，默认 3101（只监听 127.0.0.1，不对公网开放）
  --yes                  不询问，直接按参数执行
  -h, --help             显示帮助

例子：
  bash deploy/install.sh --dry-run
  bash deploy/install.sh
  bash deploy/install.sh --domain chat.example.com --email you@example.com
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --email) CERT_EMAIL="${2:-}"; shift 2 ;;
    --port) APP_PORT="${2:-}"; shift 2 ;;
    --dir) INSTALL_DIR="${2:-}"; shift 2 ;;
    --source) SOURCE_DIR="${2:-}"; shift 2 ;;
    --with-ffmpeg) WITH_FFMPEG=1; shift ;;
    --no-face) WITH_FACE=0; shift ;;
    --face-port) FACE_PORT="${2:-}"; shift 2 ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "❌ 不认识的参数：$1"; usage; exit 2 ;;
  esac
done

[ -n "$SOURCE_DIR" ] || SOURCE_DIR="$DEFAULT_SOURCE_DIR"
SOURCE_DIR="$(cd "$SOURCE_DIR" 2>/dev/null && pwd || echo "$SOURCE_DIR")"

info() { printf '\n▶ %s\n' "$*"; }
ok()   { printf '✅ %s\n' "$*"; }
warn() { printf '⚠️  %s\n' "$*"; }
fail() { printf '❌ %s\n' "$*" >&2; }

on_error() {
  local code=$?
  fail "安装在第 ${BASH_LINENO[0]} 行附近失败（退出码 $code）。"
  cat >&2 <<'EOF'
排查建议：
  1. 先看上面最后几行报错，常见原因是网络、软件源、端口占用、域名还没解析到本机。
  2. 查看服务日志：sudo journalctl -u xiaochat -n 100 --no-pager
     人脸服务日志：sudo journalctl -u xiaochat-face -n 100 --no-pager（人脸装失败只会降级为密码验证，不影响主站）
  3. 查看 Nginx 配置：sudo nginx -t
  4. 已有 data/、uploads/、.env 不会被本脚本删除；重复运行前仍建议先备份：
     bash deploy/backup.sh
  5. 不要把 .env、数据库、API Key 发到聊天或提交到 Git。
EOF
  exit "$code"
}
trap on_error ERR

# ---------- 基础校验 ----------
case "$APP_PORT" in
  ''|*[!0-9]*) fail "端口必须是数字：$APP_PORT"; exit 2 ;;
esac
if [ "$APP_PORT" -lt 1 ] || [ "$APP_PORT" -gt 65535 ]; then
  fail "端口范围应为 1-65535：$APP_PORT"; exit 2
fi
case "$FACE_PORT" in
  ''|*[!0-9]*) fail "人脸服务端口必须是数字：$FACE_PORT"; exit 2 ;;
esac
if [ "$FACE_PORT" -lt 1 ] || [ "$FACE_PORT" -gt 65535 ] || [ "$FACE_PORT" = "$APP_PORT" ]; then
  fail "人脸服务端口不合法或与主站端口冲突：$FACE_PORT"; exit 2
fi
if [ -n "$DOMAIN" ]; then
  DOMAIN="$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]' | sed 's#^https\?://##; s#/$##')"
  if ! printf '%s' "$DOMAIN" | grep -Eq '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'; then
    fail "域名格式不正确：$DOMAIN（只填域名，不要带 http:// 和路径）"; exit 2
  fi
fi
case "$INSTALL_DIR" in
  /|/opt|/usr|/etc|/var|/home) fail "安装目录太危险，请换一个专用目录，例如 /opt/xiaochat"; exit 2 ;;
esac

OS_ID="unknown"; OS_VERSION=""; OS_NAME="$(uname -s 2>/dev/null || echo unknown)"
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  OS_ID="${ID:-unknown}"; OS_VERSION="${VERSION_ID:-}"; OS_NAME="${PRETTY_NAME:-$OS_ID}"
fi
ARCH="$(uname -m 2>/dev/null || echo unknown)"
MEM_MB=0
if [ -r /proc/meminfo ]; then
  MEM_MB="$(awk '/MemTotal:/ {printf "%d", $2/1024}' /proc/meminfo)"
fi
DISK_FREE_MB=0
if command -v df >/dev/null 2>&1; then
  DISK_FREE_MB="$(df -Pm /opt 2>/dev/null | awk 'NR==2 {print $4}')"
  [ -n "$DISK_FREE_MB" ] || DISK_FREE_MB=0
fi

port_in_use() {
  local p="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "(^|:)$p\$"
  elif command -v netstat >/dev/null 2>&1; then
    netstat -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "(^|:)$p\$"
  else
    return 2
  fi
}

print_checks() {
  info "环境检查"
  echo "操作系统：$OS_NAME（ID=$OS_ID，版本=${OS_VERSION:-未知}）"
  echo "CPU 架构：$ARCH"
  echo "内存：约 ${MEM_MB} MB（建议 2GB 起；1GB 只能勉强试运行）"
  echo "磁盘可用：约 ${DISK_FREE_MB} MB（建议至少留 5GB 给代码、依赖、图片和备份）"
  echo "源码目录：$SOURCE_DIR"
  echo "安装目录：$INSTALL_DIR"
  echo "本机端口：$APP_PORT"
  if [ "$WITH_FACE" -eq 1 ]; then
    echo "人脸服务：自动安装 face-svc（127.0.0.1:$FACE_PORT，只监听本机；模型权重已随包附带；装失败自动降级为密码验证）"
  else
    echo "人脸服务：已用 --no-face 关闭（人脸功能降级为密码验证）"
  fi
  if [ -n "$DOMAIN" ]; then echo "域名：$DOMAIN（将配置 Nginx，并尝试 HTTPS）"; else echo "域名：未填写（将用 服务器IP:$APP_PORT 访问，正式运营强烈建议绑域名 + HTTPS）"; fi

  if [ -f "$SOURCE_DIR/package.json" ] && [ -f "$SOURCE_DIR/src/server.js" ]; then
    ok "源码完整：找到 package.json 与 src/server.js"
  else
    warn "源码目录里没找到 package.json 或 src/server.js，请确认是在小聊仓库里运行本脚本"
  fi
  if [ -f "$SOURCE_DIR/public/face-models/tiny_face_detector_model-weights_manifest.json" ] && [ -f "$SOURCE_DIR/public/face-models/face_recognition_model-shard1" ]; then
    ok "人脸模型权重完整：public/face-models/（face-api.js，MIT）"
  elif [ "$WITH_FACE" -eq 1 ]; then
    warn "没找到人脸模型权重（public/face-models/），人脸服务将无法启用并自动降级为密码验证"
  fi
  if command -v node >/dev/null 2>&1; then echo "Node.js：$(node -v)"; else echo "Node.js：未安装（正式安装时会自动装 Node.js 22）"; fi
  if command -v npm >/dev/null 2>&1; then echo "npm：$(npm -v)"; else echo "npm：未安装"; fi
  if command -v nginx >/dev/null 2>&1; then echo "Nginx：已安装"; else echo "Nginx：未安装（填域名时会自动安装）"; fi
  if command -v systemctl >/dev/null 2>&1; then echo "systemd：可用"; else echo "systemd：不可用（正式安装需要 systemd 管理服务）"; fi
  for p in 22 80 443 "$APP_PORT" "$FACE_PORT"; do
    if port_in_use "$p"; then echo "端口 $p：已被占用"; else echo "端口 $p：未发现占用"; fi
  done
  if [ "$OS_ID" != "ubuntu" ] && [ "$OS_ID" != "debian" ]; then
    warn "当前不是 Ubuntu/Debian。本脚本正式安装只支持 Ubuntu 22.04/24.04 与 Debian 12；其他系统请看 deploy/README.md 的 Docker 方式。"
  fi
  if [ "$MEM_MB" -gt 0 ] && [ "$MEM_MB" -lt 1500 ]; then
    warn "内存偏小：聊天、图片和后台一起用可能卡顿，建议升级到 2 核 2GB 起。"
  fi
  if [ "$DISK_FREE_MB" -gt 0 ] && [ "$DISK_FREE_MB" -lt 5120 ]; then
    warn "磁盘可用空间偏小：上传图片/视频和备份会很快占满。"
  fi
}

print_checks

if [ "$DRY_RUN" -eq 1 ]; then
  info "dry-run 计划（不会修改系统）"
  cat <<EOF
将要执行：
  1. 安装基础依赖（curl、ca-certificates、gnupg、rsync、openssl、git）
  2. Node.js 不足 22 时，通过 NodeSource 安装 Node.js 22
  3. 把源码同步到 $INSTALL_DIR（排除 .git、data、uploads、node_modules、.env）
  4. 若已有旧安装，先把 data/、uploads/、.env 备份到 $BACKUP_ROOT/时间戳/
  5. 生成或保留 .env（随机密钥、权限 600、不回显；含人脸服务 FACE_SVC_* 配置）
  6. 在 $INSTALL_DIR 执行 npm install --omit=dev
EOF
  if [ "$WITH_FACE" -eq 1 ]; then
    echo "  7. 安装人脸服务 face-svc 依赖（canvas/face-api.js），创建 systemd 服务 xiaochat-face（127.0.0.1:$FACE_PORT，开机自启），健康检查模型就绪；装失败只降级为密码验证，不中断主站"
  else
    echo "  7. 人脸服务：--no-face 已关闭，跳过（人脸功能降级为密码验证）"
  fi
  echo "  8. 创建 systemd 服务 xiaochat 并开机自启"
  if [ -n "$DOMAIN" ]; then
    echo "  9. 配置 Nginx 反代到 127.0.0.1:$APP_PORT，并用 Certbot 尝试申请 HTTPS 证书"
  else
    echo "  9. 未填域名：不配 Nginx/HTTPS，装完用 http://服务器IP:$APP_PORT 访问"
  fi
  echo " 10. 健康检查 http://127.0.0.1:$APP_PORT/ 与 /api/version/current"
  ok "dry-run 完成：没有修改任何文件、没有安装软件、没有启动服务。"
  exit 0
fi

# ---------- 正式安装前确认 ----------
if [ "$(uname -s)" != "Linux" ]; then
  fail "正式安装只能在 Linux 服务器上运行。Windows/Mac 请双击 deploy/一键部署.bat 或 deploy/一键部署.command。"
  exit 1
fi
if [ "$OS_ID" != "ubuntu" ] && [ "$OS_ID" != "debian" ]; then
  fail "只支持 Ubuntu / Debian。当前系统：$OS_NAME。请换 Ubuntu 22.04/24.04，或用 Docker 方式。"
  exit 1
fi
if [ ! -f "$SOURCE_DIR/package.json" ] || [ ! -f "$SOURCE_DIR/src/server.js" ]; then
  fail "源码不完整：$SOURCE_DIR 里没有 package.json 或 src/server.js。"
  exit 1
fi

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
  else
    fail "需要 root 或 sudo 权限。请用 root 登录，或给当前用户开通 sudo 后重试。"
    exit 1
  fi
fi

if [ "$ASSUME_YES" -ne 1 ] && [ -t 0 ]; then
  if [ -z "$DOMAIN" ]; then
    printf '\n请输入已解析到这台服务器的域名（例如 chat.example.com；没有就直接回车，先用 IP 访问）：'
    read -r DOMAIN || true
    DOMAIN="$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]' | sed 's#^https\?://##; s#/$##; s/[[:space:]]//g')"
    if [ -n "$DOMAIN" ] && ! printf '%s' "$DOMAIN" | grep -Eq '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'; then
      fail "域名格式不正确：$DOMAIN"; exit 2
    fi
  fi
  if [ -n "$DOMAIN" ] && [ -z "$CERT_EMAIL" ]; then
    printf '请输入 HTTPS 证书通知邮箱（可直接回车跳过）：'
    read -r CERT_EMAIL || true
  fi
  printf '\n即将安装到 %s，端口 %s，域名 %s。继续吗？[y/N] ' "$INSTALL_DIR" "$APP_PORT" "${DOMAIN:-无（IP 访问）}"
  read -r ANSWER || true
  case "$ANSWER" in y|Y|yes|YES) ;; *) echo "已取消，没有修改系统。"; exit 0 ;; esac
fi

export DEBIAN_FRONTEND=noninteractive

info "安装基础依赖"
$SUDO apt-get update
$SUDO apt-get install -y curl ca-certificates gnupg rsync openssl git

NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
fi
if [ "$NODE_MAJOR" -lt 22 ]; then
  info "安装 Node.js 22（小聊需要 Node.js ≥ 22）"
  curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash -
  $SUDO apt-get install -y nodejs
else
  ok "Node.js 已满足要求：$(node -v)"
fi

if [ "$WITH_FFMPEG" -eq 1 ]; then
  info "安装 ffmpeg（视频转码）"
  $SUDO apt-get install -y ffmpeg
fi

if [ -n "$DOMAIN" ]; then
  info "安装 Nginx 与 Certbot（域名反代 + HTTPS）"
  $SUDO apt-get install -y nginx certbot python3-certbot-nginx
fi

# ---------- 备份旧数据并同步代码 ----------
STAMP="$(date +%Y%m%d-%H%M%S)"
if [ -d "$INSTALL_DIR/data" ] || [ -d "$INSTALL_DIR/uploads" ] || [ -f "$INSTALL_DIR/.env" ]; then
  info "检测到已有安装，先备份 data/、uploads/、.env"
  $SUDO mkdir -p "$BACKUP_ROOT/$STAMP"
  [ -d "$INSTALL_DIR/data" ] && $SUDO cp -a "$INSTALL_DIR/data" "$BACKUP_ROOT/$STAMP/"
  [ -d "$INSTALL_DIR/uploads" ] && $SUDO cp -a "$INSTALL_DIR/uploads" "$BACKUP_ROOT/$STAMP/"
  [ -f "$INSTALL_DIR/.env" ] && $SUDO cp -a "$INSTALL_DIR/.env" "$BACKUP_ROOT/$STAMP/.env"
  ok "旧数据已备份到 $BACKUP_ROOT/$STAMP"
fi

info "同步代码到 $INSTALL_DIR（不覆盖 data/、uploads/、.env）"
$SUDO mkdir -p "$INSTALL_DIR"
if [ "$(cd "$SOURCE_DIR" && pwd)" != "$(cd "$INSTALL_DIR" 2>/dev/null && pwd || echo "$INSTALL_DIR")" ]; then
  $SUDO rsync -a \
    --exclude '.git/' \
    --exclude 'data/' \
    --exclude 'uploads/' \
    --exclude 'node_modules/' \
    --exclude '.env' \
    --exclude 'backup/' \
    "$SOURCE_DIR"/ "$INSTALL_DIR"/
else
  warn "源码目录就是安装目录，跳过代码同步。"
fi
$SUDO mkdir -p "$INSTALL_DIR/data" "$INSTALL_DIR/uploads/avatar" "$INSTALL_DIR/uploads/image" "$INSTALL_DIR/uploads/video" "$INSTALL_DIR/uploads/file" "$INSTALL_DIR/backup"

if ! id "$APP_USER" >/dev/null 2>&1; then
  info "创建专用运行用户 $APP_USER"
  $SUDO useradd --system --home "$INSTALL_DIR" --shell /usr/sbin/nologin "$APP_USER" || \
  $SUDO useradd --system --home "$INSTALL_DIR" --shell /bin/false "$APP_USER"
fi

# ---------- .env ----------
ENV_FILE="$INSTALL_DIR/.env"
random_secret() { openssl rand -hex 48; }
set_env() {
  local key="$1" value="$2"
  if $SUDO grep -q "^${key}=" "$ENV_FILE" 2>/dev/null; then
    # 用临时文件替换，避免把密钥写进进程参数被 ps 看到太多细节
    $SUDO awk -v k="$key" -v v="$value" 'BEGIN{FS=OFS="="} $1==k{$0=k"="v} {print}' "$ENV_FILE" | $SUDO tee "$ENV_FILE.tmp" >/dev/null
    $SUDO mv "$ENV_FILE.tmp" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$value" | $SUDO tee -a "$ENV_FILE" >/dev/null
  fi
}
get_env() {
  $SUDO sed -n "s/^$1=//p" "$ENV_FILE" 2>/dev/null | head -n 1
}

if [ ! -f "$ENV_FILE" ]; then
  info "生成 .env（随机密钥，只保存在服务器上，不回显）"
  $SUDO touch "$ENV_FILE"
  $SUDO chmod 600 "$ENV_FILE"
  set_env PORT "$APP_PORT"
  set_env JWT_SECRET "$(random_secret)"
  set_env FACE_ENC_KEY "$(random_secret)"
  set_env AI_ENC_KEY "$(random_secret)"
  set_env USER_QUOTA_BYTES "1073741824"
else
  ok "保留已有 .env，不重置密钥（重置会让旧登录和加密数据失效）"
  $SUDO chmod 600 "$ENV_FILE"
  set_env PORT "$APP_PORT"
  if [ -z "$(get_env JWT_SECRET)" ]; then
    warn ".env 里 JWT_SECRET 为空，正在生成随机密钥。"
    set_env JWT_SECRET "$(random_secret)"
  fi
fi
if [ -n "$DOMAIN" ]; then
  set_env SITE_URL "https://$DOMAIN"
fi
# 人脸服务配置：补齐缺失项（已有值保留）。FACE_SVC_SECRET 为空时随机生成，
# 主服务与 face-svc 读同一份 .env，签名自动一致；不回显任何密钥。
# 注意：已有安装不补 FACE_ENC_KEY——存量人脸模板可能由 JWT_SECRET 派生加密，
# 突然新增独立密钥会让旧模板解不开；新装时上面已生成。
ensure_env() {
  local key="$1" value="$2"
  if [ -z "$(get_env "$key")" ]; then set_env "$key" "$value"; fi
}
if [ "$WITH_FACE" -eq 1 ]; then
  ensure_env FACE_SVC_SECRET "$(random_secret)"
  set_env FACE_SVC_URL "http://127.0.0.1:$FACE_PORT"
  set_env FACE_SVC_HOST "127.0.0.1"
  set_env FACE_SVC_PORT "$FACE_PORT"
  ensure_env FACE_SVC_MAX_CONC "2"
  ensure_env FACE_MODELS_DIR "$INSTALL_DIR/public/face-models"
fi
$SUDO chown "$APP_USER:$APP_USER" "$ENV_FILE"
$SUDO chmod 600 "$ENV_FILE"

info "安装 Node 依赖（npm install --omit=dev）"
cd "$INSTALL_DIR"
$SUDO npm install --omit=dev --no-audit --no-fund
$SUDO chown -R "$APP_USER:$APP_USER" "$INSTALL_DIR"

# ---------- 人脸服务 face-svc（失败只降级，不中断主站） ----------
FACE_OK=0
face_health_ready() {
  # 带 HMAC 签名探活 /internal/health；密钥只在进程内读取，不回显
  $SUDO -u "$APP_USER" env FACE_HEALTH_ENV="$ENV_FILE" FACE_HEALTH_PORT="$FACE_PORT" "$(command -v node)" <<'NODE'
const fs = require('fs'), crypto = require('crypto');
const env = {};
for (const line of fs.readFileSync(process.env.FACE_HEALTH_ENV, 'utf8').split(/\r?\n/)) {
  const i = line.indexOf('='); if (i > 0) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}
const secret = env.FACE_SVC_SECRET || crypto.createHash('sha256').update('face-svc:' + (env.JWT_SECRET || '')).digest('hex');
const raw = Buffer.from('{}'), ts = String(Date.now()), nonce = crypto.randomBytes(12).toString('hex');
const sig = crypto.createHmac('sha256', secret)
  .update(ts + '.' + nonce + '.' + crypto.createHash('sha256').update(raw).digest('hex')).digest('hex');
fetch('http://127.0.0.1:' + process.env.FACE_HEALTH_PORT + '/internal/health', {
  method: 'POST', body: raw,
  headers: { 'Content-Type': 'application/json', 'x-face-ts': ts, 'x-face-nonce': nonce, 'x-face-sig': sig },
  signal: AbortSignal.timeout(3000),
}).then(async r => { const d = await r.json().catch(() => ({})); process.exit(d.ready ? 0 : 2); })
  .catch(() => process.exit(1));
NODE
}
install_face_svc() {
  [ -f "$INSTALL_DIR/face-svc/package.json" ] || { warn "没找到 face-svc/package.json，跳过人脸服务。"; return 1; }
  [ -f "$INSTALL_DIR/public/face-models/tiny_face_detector_model-weights_manifest.json" ] || { warn "没找到人脸模型权重 public/face-models/，跳过人脸服务。"; return 1; }
  info "安装人脸服务 face-svc 依赖（canvas / face-api.js，模型权重已随包附带）"
  if ! (cd "$INSTALL_DIR/face-svc" && $SUDO npm install --omit=dev --no-audit --no-fund); then
    warn "人脸依赖首次安装失败，正在补装 canvas 编译所需的系统库后重试（小服务器可能需要几分钟）…"
    $SUDO apt-get install -y build-essential python3 pkg-config libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev || return 1
    (cd "$INSTALL_DIR/face-svc" && $SUDO npm install --omit=dev --no-audit --no-fund) || return 1
  fi
  $SUDO chown -R "$APP_USER:$APP_USER" "$INSTALL_DIR/face-svc" || return 1
  info "创建 systemd 服务 xiaochat-face（开机自启，只监听 127.0.0.1:$FACE_PORT）"
  $SUDO tee /etc/systemd/system/xiaochat-face.service >/dev/null <<EOF
[Unit]
Description=XiaoChat face service (face-svc)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$INSTALL_DIR/face-svc
EnvironmentFile=$ENV_FILE
Environment=NODE_ENV=production
ExecStart=$(command -v node) server.js
Restart=always
RestartSec=3
TimeoutStopSec=20
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full

[Install]
WantedBy=multi-user.target
EOF
  $SUDO systemctl daemon-reload || return 1
  $SUDO systemctl enable xiaochat-face >/dev/null 2>&1 || return 1
  $SUDO systemctl restart xiaochat-face || return 1
  info "人脸服务健康检查（等模型加载，127.0.0.1:$FACE_PORT）"
  local i
  for i in $(seq 1 30); do
    if face_health_ready; then
      ok "人脸服务已启用：模型加载完成（127.0.0.1:$FACE_PORT，仅本机可达）"
      return 0
    fi
    sleep 2
  done
  warn "人脸服务 60 秒内未就绪。查看日志：sudo journalctl -u xiaochat-face -n 100 --no-pager"
  return 1
}
if [ "$WITH_FACE" -eq 1 ]; then
  if install_face_svc; then
    FACE_OK=1
  else
    warn "人脸服务没装成功：主站照常使用，人脸验证自动降级为账号密码验证。"
    warn "排查：sudo journalctl -u xiaochat-face -n 100 --no-pager；修好后重跑 bash deploy/install.sh 即可补装。"
  fi
else
  warn "已用 --no-face 关闭人脸服务：人脸验证降级为账号密码验证。"
fi

# ---------- systemd ----------
info "创建 systemd 服务 xiaochat（开机自启、崩溃自动重启）"
NODE_BIN="$(command -v node)"
$SUDO tee /etc/systemd/system/xiaochat.service >/dev/null <<EOF
[Unit]
Description=XiaoChat
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$INSTALL_DIR
EnvironmentFile=$ENV_FILE
Environment=NODE_ENV=production
ExecStart=$NODE_BIN src/server.js
Restart=always
RestartSec=3
TimeoutStopSec=20
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ReadWritePaths=$INSTALL_DIR/data $INSTALL_DIR/uploads $INSTALL_DIR/backup

[Install]
WantedBy=multi-user.target
EOF
$SUDO systemctl daemon-reload
$SUDO systemctl enable xiaochat
$SUDO systemctl restart xiaochat

# ---------- 防火墙（只在 ufw 已启用时补规则，不擅自开启 ufw） ----------
if command -v ufw >/dev/null 2>&1 && $SUDO ufw status 2>/dev/null | grep -qi 'Status: active'; then
  info "检测到 ufw 已启用，补放行 SSH/HTTP/HTTPS"
  $SUDO ufw allow OpenSSH >/dev/null || $SUDO ufw allow 22/tcp >/dev/null || true
  $SUDO ufw allow 80/tcp >/dev/null || true
  $SUDO ufw allow 443/tcp >/dev/null || true
  if [ -z "$DOMAIN" ]; then
    $SUDO ufw allow "$APP_PORT/tcp" >/dev/null || true
  fi
fi

# ---------- Nginx + HTTPS ----------
HTTPS_OK=0
if [ -n "$DOMAIN" ]; then
  info "配置 Nginx 反代：$DOMAIN -> 127.0.0.1:$APP_PORT"
  $SUDO tee /etc/nginx/sites-available/xiaochat >/dev/null <<EOF
server {
    listen 80;
    server_name $DOMAIN www.$DOMAIN;

    client_max_body_size 110m;

    location / {
        proxy_pass http://127.0.0.1:$APP_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
}
EOF
  $SUDO ln -sfn /etc/nginx/sites-available/xiaochat /etc/nginx/sites-enabled/xiaochat
  if $SUDO nginx -t; then
    $SUDO systemctl enable nginx >/dev/null 2>&1 || true
    $SUDO systemctl restart nginx
    ok "Nginx 已启动"
  else
    fail "Nginx 配置检查失败，请运行 sudo nginx -t 看具体哪一行。"
    exit 1
  fi

  info "尝试申请 HTTPS 证书（域名必须已解析到这台服务器，且云厂商安全组放行 80/443）"
  CERTBOT_ARGS=(--nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect)
  # www 也解析到本机时才一起申请，避免因 www 没解析导致整张证书失败
  if getent hosts "www.$DOMAIN" >/dev/null 2>&1; then
    CERTBOT_ARGS+=(-d "www.$DOMAIN")
  fi
  if [ -n "$CERT_EMAIL" ]; then
    CERTBOT_ARGS+=(-m "$CERT_EMAIL")
  else
    CERTBOT_ARGS+=(--register-unsafely-without-email)
  fi
  if $SUDO certbot "${CERTBOT_ARGS[@]}"; then
    HTTPS_OK=1
    ok "HTTPS 证书申请成功，证书会自动续期"
  else
    warn "HTTPS 证书没申请成功，网站先用 http://$DOMAIN 访问。"
    warn "常见原因：域名还没解析到本机、云安全组没放行 80/443、域名备案/拦截。解析生效后重跑："
    warn "  sudo certbot --nginx -d $DOMAIN"
    set_env SITE_URL "http://$DOMAIN"
    $SUDO chown "$APP_USER:$APP_USER" "$ENV_FILE"; $SUDO chmod 600 "$ENV_FILE"
    $SUDO systemctl restart xiaochat
  fi
fi

# ---------- 健康检查 ----------
info "健康检查"
HEALTH_OK=0
for i in $(seq 1 30); do
  if curl -fsS --max-time 3 "http://127.0.0.1:$APP_PORT/api/version/current" >/tmp/xiaochat-version.json 2>/dev/null; then
    HEALTH_OK=1; break
  fi
  sleep 1
done
if [ "$HEALTH_OK" -eq 1 ]; then
  ok "版本接口正常：$(cat /tmp/xiaochat-version.json)"
  rm -f /tmp/xiaochat-version.json
else
  fail "服务没有在 30 秒内响应。查看日志：sudo journalctl -u xiaochat -n 100 --no-pager"
  $SUDO systemctl status xiaochat --no-pager || true
  exit 1
fi
if curl -fsS --max-time 5 "http://127.0.0.1:$APP_PORT/" >/dev/null; then
  ok "首页响应正常"
else
  warn "版本接口正常但首页检查失败，请打开网站确认，并查看日志。"
fi

PUBLIC_IP="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "============================================================"
ok "小聊安装完成"
if [ "$FACE_OK" -eq 1 ]; then
  echo "人脸服务：已启用（xiaochat-face，127.0.0.1:$FACE_PORT，仅本机可达，公网不要放行此端口）"
elif [ "$WITH_FACE" -eq 1 ]; then
  echo "人脸服务：未启用（安装失败已降级为密码验证，见上方日志排查提示）"
else
  echo "人脸服务：已关闭（--no-face，降级为密码验证）"
fi
if [ -n "$DOMAIN" ] && [ "$HTTPS_OK" -eq 1 ]; then
  echo "前台地址：https://$DOMAIN"
  echo "后台地址：https://$DOMAIN/admin"
elif [ -n "$DOMAIN" ]; then
  echo "前台地址：http://$DOMAIN（HTTPS 未成功，见上方提示）"
  echo "后台地址：http://$DOMAIN/admin"
else
  echo "前台地址：http://${PUBLIC_IP:-你的服务器IP}:$APP_PORT"
  echo "后台地址：http://${PUBLIC_IP:-你的服务器IP}:$APP_PORT/admin"
  warn "现在是 IP + HTTP 访问：密码和聊天内容没有 HTTPS 加密，只适合临时测试。"
  warn "正式使用请绑域名后重跑：bash deploy/install.sh --domain 你的域名"
  warn "云厂商安全组还要放行 $APP_PORT 端口，否则外网打不开。"
fi
cat <<EOF

下一步（很重要）：
  1. 打开前台，自己注册一个账号（没有默认管理员、没有默认密码）。
  2. 回服务器把这个账号提升为站长，把“你的账号”换成刚注册的账号：
       cd $INSTALL_DIR
       sudo -u $APP_USER node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('data/chat.db');const r=db.prepare(\\"UPDATE users SET role='owner' WHERE account=?\\").run('你的账号');console.log('已更新',r.changes,'个账号')"
  3. 退出重新登录，进入后台 /admin，开启 TOTP 二次验证。
  4. 在后台配置 AI 模型、邮件；API Key 只填后台，不要写进代码、不要发聊天、不要提交 Git。
  5. 备份 .env 到离线安全处；JWT_SECRET 丢了或改了，旧登录与加密数据会失效。

常用命令：
  查看状态：sudo systemctl status xiaochat
  查看日志：sudo journalctl -u xiaochat -n 100 --no-pager
  重启服务：sudo systemctl restart xiaochat
  人脸服务：sudo systemctl status xiaochat-face（日志把 xiaochat 换成 xiaochat-face）
  立即备份：bash deploy/backup.sh
  更新代码：bash deploy/update.sh
============================================================
EOF
