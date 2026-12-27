#!/usr/bin/env bash
# Copyright (C) 2026 钟李 (XiaoChat)
# SPDX-License-Identifier: AGPL-3.0-only
# 小聊备份：打包 data/、uploads/、.env 到 /opt/xiaochat-backups/
# 用法：bash deploy/backup.sh [--dir /opt/xiaochat] [--out /opt/xiaochat-backups]
set -Eeuo pipefail

INSTALL_DIR="/opt/xiaochat"
OUT_DIR="/opt/xiaochat-backups"
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) INSTALL_DIR="${2:-}"; shift 2 ;;
    --out) OUT_DIR="${2:-}"; shift 2 ;;
    -h|--help) echo "用法：bash deploy/backup.sh [--dir /opt/xiaochat] [--out /opt/xiaochat-backups]"; exit 0 ;;
    *) echo "❌ 不认识的参数：$1"; exit 2 ;;
  esac
done

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 && SUDO="sudo" || { echo "❌ 需要 root 或 sudo。"; exit 1; }
fi
[ -d "$INSTALL_DIR" ] || { echo "❌ 安装目录不存在：$INSTALL_DIR"; exit 1; }

STAMP="$(date +%Y%m%d-%H%M%S)"
DEST="$OUT_DIR/xiaochat-backup-$STAMP.tar.gz"
$SUDO mkdir -p "$OUT_DIR"

# 数据库先做一致性快照（WAL 模式直接打包可能丢最近数据）
SNAPSHOT=""
if [ -f "$INSTALL_DIR/data/chat.db" ] && command -v node >/dev/null 2>&1; then
  SNAPSHOT="$INSTALL_DIR/backup/chat-snapshot-$STAMP.db"
  $SUDO mkdir -p "$INSTALL_DIR/backup"
  if $SUDO node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);db.exec(\"VACUUM INTO '\"+process.argv[2].replace(/'/g,\"''\")+\"'\");db.close();" "$INSTALL_DIR/data/chat.db" "$SNAPSHOT"; then
    echo "✅ 数据库一致性快照已生成"
  else
    echo "⚠️  数据库快照失败，将直接打包 data/（建议停服后再备份一次）"
    SNAPSHOT=""
  fi
fi

ITEMS=()
[ -d "$INSTALL_DIR/data" ] && ITEMS+=(data)
[ -d "$INSTALL_DIR/uploads" ] && ITEMS+=(uploads)
[ -f "$INSTALL_DIR/.env" ] && ITEMS+=(.env)
[ -n "$SNAPSHOT" ] && ITEMS+=("backup/$(basename "$SNAPSHOT")")
[ "${#ITEMS[@]}" -gt 0 ] || { echo "❌ 没有可备份的数据。"; exit 1; }

echo "▶ 正在备份：${ITEMS[*]}"
$SUDO tar -czf "$DEST" -C "$INSTALL_DIR" "${ITEMS[@]}"
$SUDO chmod 600 "$DEST"
[ -n "$SNAPSHOT" ] && $SUDO rm -f "$SNAPSHOT"

echo "✅ 备份完成：$DEST"
echo "   大小：$($SUDO du -h "$DEST" | awk '{print $1}')"
echo "⚠️  备份包里含 .env 密钥和全部聊天数据：请下载到离线安全处，不要传公开网盘、不要发聊天。"
echo "恢复方法见 deploy/README.md 的“备份与恢复”一节。"
