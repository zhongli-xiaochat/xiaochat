#!/usr/bin/env bash
# Copyright (C) 2026 钟李 (XiaoChat)
# SPDX-License-Identifier: AGPL-3.0-only
# 小聊卸载：默认只停服务、删 systemd 与 Nginx 站点配置，保留 /opt/xiaochat 全部数据。
# 彻底删数据必须加 --purge-data 并手动输入 DELETE（不可恢复）。
set -Eeuo pipefail

INSTALL_DIR="/opt/xiaochat"
PURGE_DATA=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) INSTALL_DIR="${2:-}"; shift 2 ;;
    --purge-data) PURGE_DATA=1; shift ;;
    -h|--help) echo "用法：bash deploy/uninstall.sh [--dir /opt/xiaochat] [--purge-data]"; exit 0 ;;
    *) echo "❌ 不认识的参数：$1"; exit 2 ;;
  esac
done
case "$INSTALL_DIR" in
  /|/opt|/usr|/etc|/var|/home|"") echo "❌ 安装目录太危险，拒绝卸载：$INSTALL_DIR"; exit 2 ;;
esac

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 && SUDO="sudo" || { echo "❌ 需要 root 或 sudo。"; exit 1; }
fi

echo "即将卸载小聊服务（安装目录：$INSTALL_DIR）。"
if [ "$PURGE_DATA" -eq 1 ]; then
  echo "⚠️  你选择了 --purge-data：将永久删除 $INSTALL_DIR，含聊天数据库、上传文件和 .env 密钥，不可恢复！"
  printf '确认已备份且真的要删，请输入 DELETE：'
  read -r CONFIRM || true
  [ "$CONFIRM" = "DELETE" ] || { echo "已取消，没有删除任何东西。"; exit 0; }
else
  printf '默认保留全部数据，只停服务并移除系统配置。继续吗？[y/N] '
  read -r ANSWER || true
  case "$ANSWER" in y|Y|yes|YES) ;; *) echo "已取消。"; exit 0 ;; esac
fi

if command -v systemctl >/dev/null 2>&1; then
  $SUDO systemctl stop xiaochat 2>/dev/null || true
  $SUDO systemctl disable xiaochat 2>/dev/null || true
  $SUDO systemctl stop xiaochat-face 2>/dev/null || true
  $SUDO systemctl disable xiaochat-face 2>/dev/null || true
fi
$SUDO rm -f /etc/systemd/system/xiaochat.service /etc/systemd/system/xiaochat-face.service
command -v systemctl >/dev/null 2>&1 && $SUDO systemctl daemon-reload || true

if [ -e /etc/nginx/sites-enabled/xiaochat ] || [ -e /etc/nginx/sites-available/xiaochat ]; then
  $SUDO rm -f /etc/nginx/sites-enabled/xiaochat /etc/nginx/sites-available/xiaochat
  if command -v nginx >/dev/null 2>&1 && $SUDO nginx -t 2>/dev/null; then
    $SUDO systemctl restart nginx 2>/dev/null || true
  fi
  echo "✅ 已移除 Nginx 站点配置（HTTPS 证书文件保留在 /etc/letsencrypt，可自行用 certbot delete 删除）"
fi

if [ "$PURGE_DATA" -eq 1 ]; then
  $SUDO rm -rf "$INSTALL_DIR"
  echo "✅ 已彻底删除 $INSTALL_DIR。"
  echo "备份目录 /opt/xiaochat-backups 没有自动删除，如确认不要请手动清理。"
else
  echo "✅ 服务已卸载，数据保留在 $INSTALL_DIR（data/、uploads/、.env 都在）。"
  echo "想重新装回来：bash deploy/install.sh（会保留旧数据和密钥）。"
  echo "想彻底删除：bash deploy/uninstall.sh --purge-data"
fi
