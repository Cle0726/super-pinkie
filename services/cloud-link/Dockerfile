# 在仓库根目录构建：podman build -f services/cloud-link/Dockerfile -t cloud-link .
FROM docker.m.daocloud.io/library/node:24-alpine
WORKDIR /srv
RUN npm install --no-save --no-package-lock --no-audit --no-fund ws@8.23.0
COPY services/cloud-link/about-you.mjs services/cloud-link/
COPY services/mode-architecture/phone-link-protocol.mjs services/mode-architecture/
COPY services/cloud-link/server.mjs services/cloud-link/builds.mjs services/cloud-link/membership.mjs services/cloud-link/profile.mjs services/cloud-link/
ENV NODE_ENV=production
USER node
CMD ["node", "services/cloud-link/server.mjs"]
