# Copyright (C) 2026 钟李 (XiaoChat)
# SPDX-License-Identifier: AGPL-3.0-only
# 小聊 Docker 镜像（构建上下文是仓库根目录，见 deploy/docker-compose.yml）
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

# 先装依赖，利用 Docker 缓存；--ignore-scripts 避免未知安装脚本
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force

# 运行时需要的代码与静态资源（不把 .env、data、uploads 打进镜像）
COPY src ./src
COPY public ./public
COPY third_party ./third_party
COPY scripts ./scripts
COPY docs ./docs
COPY keys ./keys
COPY LICENSE NOTICE TRADEMARK.md THIRD_PARTY.md ./

RUN mkdir -p data uploads/avatar uploads/image uploads/video uploads/file backup \
    && chown -R node:node /app

USER node
EXPOSE 3000
VOLUME ["/app/data", "/app/uploads"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/version/current >/dev/null 2>&1 || exit 1

CMD ["node", "src/server.js"]
