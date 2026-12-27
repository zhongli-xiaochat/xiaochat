#!/usr/bin/env bash
# Copyright (C) 2026 钟李 (XiaoChat)
# SPDX-License-Identifier: AGPL-3.0-only
# 小聊一键部署（Mac / Linux 本机双击或运行版）
# Mac：双击本文件（首次可能要右键“打开”）；Linux：bash deploy/一键部署.command
# 本文件不保存密码；密码只在 SSH 连接时由你亲自输入，输入时屏幕不显示字符是正常的。
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
if [ ! -f package.json ]; then
  echo "❌ 上级目录里没有 package.json，请把整个小聊仓库下载完整再运行。"
  read -r -p "按回车关闭…" _ || true
  exit 1
fi
for cmd in ssh scp tar; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "❌ 没找到 $cmd，请先安装 OpenSSH 客户端与 tar。"; exit 1; }
done

echo "============================================================"
echo "  小聊 XiaoChat 一键部署（Mac / Linux 双击版）"
echo "============================================================"
echo "准备：一台 Ubuntu 22.04/24.04 服务器（建议 2 核 2GB 起）、公网 IP、SSH 账号密码。"
echo "域名可填可不填；填了请先把 A 记录解析到服务器 IP，安全组放行 22/80/443。"
echo

read -r -p "请输入服务器公网 IP（例如 203.0.113.10）：" SERVER_IP
[ -n "$SERVER_IP" ] || { echo "❌ 服务器 IP 不能为空。"; exit 1; }
read -r -p "请输入 SSH 用户名（直接回车默认 root）：" SSH_USER
SSH_USER="${SSH_USER:-root}"
read -r -p "请输入域名（例如 chat.example.com；没有就直接回车）：" DOMAIN
CERT_EMAIL=""
if [ -n "$DOMAIN" ]; then
  read -r -p "请输入 HTTPS 证书通知邮箱（可直接回车跳过）：" CERT_EMAIL
fi

echo
echo "即将部署：$SSH_USER@$SERVER_IP，域名：${DOMAIN:-无（IP:3000 临时访问）}"
read -r -p "确认开始吗？[y/N] " CONFIRM
case "$CONFIRM" in y|Y) ;; *) echo "已取消。"; exit 0 ;; esac

PKG="$(mktemp -t xiaochat-src.XXXXXX.tar.gz)"
trap 'rm -f "$PKG"' EXIT
echo
echo "[1/4] 打包代码（排除 .git、data、uploads、node_modules、.env）…"
tar -czf "$PKG" --exclude=.git --exclude=data --exclude=uploads --exclude=node_modules --exclude=.env --exclude=backup . || {
  echo "❌ 打包失败。"; exit 1;
}

echo "[2/4] 上传代码到服务器（接下来可能要输入服务器密码，输入时不显示字符）…"
scp "$PKG" "$SSH_USER@$SERVER_IP:/tmp/xiaochat-src.tar.gz" || {
  echo "❌ 上传失败。检查：IP、安全组 22 端口、用户名密码。"
  exit 1
}

echo "[3/4] 在服务器上解压并运行一键安装…"
REMOTE_CMD="rm -rf ~/xiaochat-src && mkdir -p ~/xiaochat-src && tar -xzf /tmp/xiaochat-src.tar.gz -C ~/xiaochat-src && cd ~/xiaochat-src && sudo bash deploy/install.sh --yes"
[ -n "$DOMAIN" ] && REMOTE_CMD="$REMOTE_CMD --domain $DOMAIN"
[ -n "$CERT_EMAIL" ] && REMOTE_CMD="$REMOTE_CMD --email $CERT_EMAIL"
ssh -t "$SSH_USER@$SERVER_IP" "$REMOTE_CMD"
RC=$?

echo
if [ "$RC" -eq 0 ]; then
  echo "[4/4] ✅ 部署完成！"
  if [ -n "$DOMAIN" ]; then
    echo "  前台：https://$DOMAIN"
    echo "  后台：https://$DOMAIN/admin"
  else
    echo "  前台：http://$SERVER_IP:3000"
    echo "  后台：http://$SERVER_IP:3000/admin"
  fi
  echo "下一步：打开前台注册账号，按安装输出的命令提升为站长，再进后台开 TOTP、配 AI 和邮件。"
else
  echo "❌ 远程安装失败（退出码 $RC）。对照 deploy/README.md 的“常见报错排查”处理；不要把 .env 或密码发给任何人。"
fi
read -r -p "按回车关闭…" _ || true
exit "$RC"
