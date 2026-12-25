# Qoder（只给管理员自己用）：开源的 qoder-proxy + 官方 qodercli，都固定版本。在仓库根目录构建：
#   podman build -f services/qoder-proxy/Dockerfile -t qoder-proxy .
FROM docker.io/library/node:22-bookworm-slim
ARG PROXY_COMMIT=b6facd03be30f2ac114a4c87b2cd42ccef302884
ARG QODERCLI_VERSION=1.2.5
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
 && git init -q /app && cd /app \
 && git fetch -q --depth 1 https://github.com/foxy1402/qoder-proxy.git "$PROXY_COMMIT" && git checkout -q FETCH_HEAD && rm -rf .git \
 && npm ci --omit=dev --ignore-scripts \
 && npm install -g --ignore-scripts "@qoder-ai/qodercli@$QODERCLI_VERSION" \
 && apt-get purge -y git && apt-get autoremove -y && rm -rf /var/lib/apt/lists/* /root/.npm \
 && mkdir -p /work /home/node && chown node:node /work /home/node
COPY services/qoder-proxy/qodercli-shim.mjs /usr/local/bin/qodercli-shim.mjs
RUN chmod 755 /usr/local/bin/qodercli-shim.mjs
ENV NODE_ENV=production PORT=8320 HOME=/home/node QODERCLI_BIN=/usr/local/bin/qodercli-shim.mjs \
    DASHBOARD_ENABLED=false LOG_MAX_ENTRIES=1 LOG_BODY_MAX_BYTES=1 CORS_ORIGIN=http://localhost
WORKDIR /app
USER node
# 没有口令时上游会放行所有人，所以没有口令就不启动。
CMD ["sh", "-c", "test -n \"$PROXY_API_KEY\" || { echo 'PROXY_API_KEY missing'; exit 1; }; echo '{\"autoUpdates\":false}' > \"$HOME/.qoder.json\"; exec node src/server.js"]
