#!/usr/bin/env bash
# Copyright (C) 2026 钟李 (XiaoChat)
# SPDX-License-Identifier: AGPL-3.0-only
# 小聊更新：先备份，再同步新代码（保留 data/、uploads/、.env），装依赖并重启。
# 用法：
#   在新代码仓库目录里：bash deploy/update.sh
#   若 /opt/xiaochat 本身是 git 仓库：bash deploy/update.sh --git
set -Eeuo pipefail

INSTALL_DIR="/opt/xiaochat"
SOURCE_DIR=""
USE_GIT=0
ASSUME_YES=0
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) INSTALL_DIR="${2:-}"; shift 2 ;;
    --source) SOURCE_DIR="${2:-}"; shift 2 ;;
    --git) USE_GIT=1; shift ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    -h|--help) echo "用法：bash deploy/update.sh [--source 新代码目录] [--git] [--dir /opt/xiaochat] [--yes]"; exit 0 ;;
    *) echo "❌ 不认识的参数：$1"; exit 2 ;;
  esac
done
[ -n "$SOURCE_DIR" ] || SOURCE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 && SUDO="sudo" || { echo "❌ 需要 root 或 sudo。"; exit 1; }
fi
[ -d "$INSTALL_DIR" ] || { echo "❌ 安装目录不存在：$INSTALL_DIR（还没安装？先运行 bash deploy/install.sh）"; exit 1; }

if [ "$ASSUME_YES" -ne 1 ] && [ -t 0 ]; then
  printf '即将更新 %s（先自动备份，保留 data/uploads/.env）。继续吗？[y/N] ' "$INSTALL_DIR"
  read -r ANSWER || true
  case "$ANSWER" in y|Y|yes|YES) ;; *) echo "已取消。"; exit 0 ;; esac
fi

echo "▶ 第 1 步：备份当前数据"
bash "$SCRIPT_DIR/backup.sh" --dir "$INSTALL_DIR"

if [ "$USE_GIT" -eq 1 ]; then
  echo "▶ 第 2 步：在 $INSTALL_DIR 拉取最新代码（git pull）"
  [ -d "$INSTALL_DIR/.git" ] || { echo "❌ $INSTALL_DIR 不是 git 仓库，不能用 --git。请下载新代码后在新代码目录运行本脚本。"; exit 1; }
  $SUDO git -C "$INSTALL_DIR" pull --ff-only
else
  echo "▶ 第 2 步：从 $SOURCE_DIR 同步新代码（不覆盖 data/、uploads/、.env）"
  [ -f "$SOURCE_DIR/package.json" ] || { echo "❌ 新代码目录不正确：$SOURCE_DIR"; exit 1; }
  if [ "$(cd "$SOURCE_DIR" && pwd)" != "$(cd "$INSTALL_DIR" && pwd)" ]; then
    $SUDO rsync -a \
      --exclude '.git/' --exclude 'data/' --exclude 'uploads/' \
      --exclude 'node_modules/' --exclude '.env' --exclude 'backup/' \
      "$SOURCE_DIR"/ "$INSTALL_DIR"/
  else
    echo "⚠️  源码目录就是安装目录，跳过同步（请先 git pull 或覆盖新代码后再运行）。"
  fi
fi

echo "▶ 第 3 步：安装依赖"
cd "$INSTALL_DIR"
$SUDO npm install --omit=dev --no-audit --no-fund
if id xiaochat >/dev/null 2>&1; then
  $SUDO chown -R xiaochat:xiaochat "$INSTALL_DIR"
  [ -f "$INSTALL_DIR/.env" ] && $SUDO chmod 600 "$INSTALL_DIR/.env"
fi

echo "▶ 第 4 步：重启服务并健康检查"
$SUDO systemctl restart xiaochat
# 人脸服务装过就一并重启（没装/已关闭时跳过，不影响主站）
if $SUDO systemctl cat xiaochat-face >/dev/null 2>&1; then
  $SUDO systemctl restart xiaochat-face || echo "⚠️  人脸服务重启失败，已降级为密码验证；日志：sudo journalctl -u xiaochat-face -n 100 --no-pager"
fi
PORT="$(sed -n 's/^PORT=//p' "$INSTALL_DIR/.env" 2>/dev/null | head -n 1)"
PORT="${PORT:-3000}"
for i in $(seq 1 30); do
  if curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/version/current" >/tmp/xiaochat-version.json 2>/dev/null; then
    echo "✅ 更新完成，版本接口：$(cat /tmp/xiaochat-version.json)"
    rm -f /tmp/xiaochat-version.json
    echo "请打开网站确认前台、后台、聊天都正常；有问题看日志：sudo journalctl -u xiaochat -n 100 --no-pager"
    echo "回滚方法：停服后用更新前备份包恢复 data/、uploads/、.env，再换回旧代码，见 deploy/README.md。"
    exit 0
  fi
  sleep 1
done
echo "❌ 更新后服务没有响应。日志：sudo journalctl -u xiaochat -n 100 --no-pager"
$SUDO systemctl status xiaochat --no-pager || true
exit 1
