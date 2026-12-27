#!/bin/bash
# 用法: bash install.sh [cache|turn|storage|im|ai|chess]  默认只装 valkey 缓存
set -e
cd "$(dirname "$0")"
PROFILE="${1:-cache}"
echo "启动 profile=$PROFILE（2核2G 勿全开）"
docker compose --profile "$PROFILE" up -d
sleep 2
bash healthcheck.sh || true
echo "然后到小聊后台「开源工坊」给对应模块填服务地址并开开关"
