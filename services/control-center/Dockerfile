# 在仓库根目录构建：podman build -f services/control-center/Dockerfile -t control-center .
# 运行要挂：/data（自己的库）、/link（连接服务的库，兑换码在里面）、/gpt（GPT 号池登录文件）、/backups（只读）；RELAY_ADMIN_TOKEN 从 env 文件给。
FROM docker.m.daocloud.io/library/node:24-alpine
RUN apk add --no-cache chromium font-wqy-zenhei nss freetype harfbuzz ca-certificates
WORKDIR /srv
COPY services/cloud-link/membership.mjs services/cloud-link/signup.mjs services/cloud-link/member-memory.mjs services/cloud-link/
COPY services/control-center services/control-center
ENV NODE_ENV=production CHROME_PATH=/usr/bin/chromium-browser
CMD ["node", "services/control-center/server.mjs"]
