# Copyright (C) 2026 钟李 (XiaoChat)
# SPDX-License-Identifier: AGPL-3.0-only
# 小聊 Docker 镜像（构建上下文是仓库根目录，见 deploy/docker-compose.yml）
# 两个目标：app=主站，face=人脸服务 face-svc（模型权重已随包附带）

# ---------- 主站 ----------
FROM node:22-alpine AS app

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

# 先装依赖，利用 Docker 缓存；--ignore-scripts 避免未知安装脚本
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force

# 运行时需要的代码与静态资源（不把 .env、data、uploads 打进镜像）
# public/ 含 face-models 人脸模型权重（face-api.js，MIT，见 THIRD_PARTY.md）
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

# ---------- 人脸服务 face-svc ----------
# canvas 原生模块在 Alpine(musl) 上没有预编译包，改用 Debian(glibc) 镜像；
# 只在 compose 内部网络监听 3101，不映射公网端口。
FROM node:22-bookworm-slim AS face

WORKDIR /app
ENV NODE_ENV=production \
    FACE_SVC_HOST=0.0.0.0 \
    FACE_SVC_PORT=3101 \
    FACE_MODELS_DIR=/app/public/face-models

# canvas 运行库 + 编译兜底工具（无预编译包时本地编译）
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ca-certificates build-essential python3 pkg-config \
       libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev \
    && rm -rf /var/lib/apt/lists/*

COPY face-svc/package.json face-svc/package-lock.json ./face-svc/
RUN cd face-svc \
    && npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force

COPY face-svc/server.js ./face-svc/
# 人脸模型权重（face-api.js，MIT；识别模型源于 dlib，见 THIRD_PARTY.md）
COPY public/face-models ./public/face-models

RUN chown -R node:node /app
USER node
EXPOSE 3101

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "require('net').connect(3101,'127.0.0.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))"

CMD ["node", "face-svc/server.js"]
