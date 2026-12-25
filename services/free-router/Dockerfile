FROM docker.m.daocloud.io/library/node:24-alpine
WORKDIR /app
COPY services/free-router/ /app/services/free-router/
RUN mkdir -p /data && chown -R node:node /app /data
USER node
EXPOSE 8322
ENV PORT=8322 FREE_ROUTER_DATA=/data
CMD ["node", "services/free-router/server.mjs"]
