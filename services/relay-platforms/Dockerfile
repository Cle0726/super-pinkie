# 第二个平台内核：官方 CLIProxyAPI + 三个固定到提交的开源插件。在仓库根目录构建：
#   podman build -f services/relay-platforms/Dockerfile -t relay-platforms .
FROM docker.io/library/golang:1.27-bookworm AS plugins
ARG WORKBUDDY_COMMIT=586028d4a4b7eb9bf9757e48bf9a41694b7e6b55
ARG KIRO_COMMIT=f7b60a605c3613c18e4011b922f93b5bad70522c
ARG CURSOR_COMMIT=388690742290b45004a21fca9abfddee4361d8f7
ENV CGO_ENABLED=1
RUN mkdir -p /out/licenses \
 && git init -q /src/workbuddy && cd /src/workbuddy \
 && git fetch -q --depth 1 https://github.com/ygq-future/cpa-workbuddy.git "$WORKBUDDY_COMMIT" && git checkout -q FETCH_HEAD \
 && go test ./internal/... \
 && go build -trimpath -ldflags="-s -w" -buildmode=c-shared -o /out/cpa-workbuddy.so ./cmd/cpa-workbuddy \
 && cp LICENSE /out/licenses/cpa-workbuddy.LICENSE \
 && git init -q /src/kiro && cd /src/kiro \
 && git fetch -q --depth 1 https://github.com/xiaokui-dev/cliproxyapi-kiro-plugin.git "$KIRO_COMMIT" && git checkout -q FETCH_HEAD \
 && go test ./internal/... \
 && go build -trimpath -ldflags="-s -w" -buildmode=c-shared -o /out/kiro.so . \
 && cp LICENSE /out/licenses/cliproxyapi-kiro-plugin.LICENSE \
 && git init -q /src/cursor && cd /src/cursor \
 && git fetch -q --depth 1 https://github.com/kilolonion/cursor-cpa-plugin.git "$CURSOR_COMMIT" && git checkout -q FETCH_HEAD \
 && go test ./internal/... \
 && go build -trimpath -ldflags="-s -w" -buildmode=c-shared -o /out/cursor.so . \
 && cat LICENSE THIRD_PARTY_NOTICES.md DISCLAIMER.md > /out/licenses/cursor-cpa-plugin.LICENSE

FROM docker.io/eceasy/cli-proxy-api:v8.1.37
COPY --from=plugins /out/cpa-workbuddy.so /out/kiro.so /out/cursor.so /CLIProxyAPI/plugins/linux/amd64/
COPY --from=plugins /out/licenses /CLIProxyAPI/licenses
