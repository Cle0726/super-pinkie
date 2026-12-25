# Qoder（只给管理员自己用）

| 部件 | 固定版本 | 许可 |
|---|---|---|
| [foxy1402/qoder-proxy](https://github.com/foxy1402/qoder-proxy) | `b6facd03be30f2ac114a4c87b2cd42ccef302884` | MIT（原文在镜像 `/app/LICENSE`） |
| 官方 [`@qoder-ai/qodercli`](https://www.npmjs.com/package/@qoder-ai/qodercli) | 1.2.5 | 官方程序，构建时从 npm 取；镜像不要对外分发 |

Qoder 条款（qoder.com/product-service 2.3）：账号只能本人使用，不许出借。所以线路不能挂会员档位，`self-use.mjs` 会拦。

`qodercli-shim.mjs` 夹在两者中间，只换参数：关掉官方命令行自带的读写文件 / 跑命令工具，用户的话走标准输入，令牌每次从文件读。
qoder-proxy 的主要源码读过：没有往别处发令牌，也没有下载执行；它的网页面板关掉，请求内容不留。官方命令行是混淆过的，没法审。

## 部署（还没做过）
```bash
podman build -f services/qoder-proxy/Dockerfile -t localhost/qoder-proxy .
install -d -m 700 /opt/qoder && install -d -m 755 /opt/qoder/token
podman run -d --name qoder-proxy --restart=always --memory 512m --read-only --tmpfs /home/node:mode=1777 --tmpfs /tmp \
  --cap-drop=all --security-opt=no-new-privileges -p 10.88.0.1:8320:8320 \
  --env-file /opt/qoder/env -v /opt/qoder/token:/token:ro localhost/qoder-proxy     # env 里只有 PROXY_API_KEY=随机串
```
中控台容器加 `QODER_PROXY_KEY`（同一个随机串）和挂载 `/opt/qoder/token:/qoder`。没设时中控台不显示 Qoder。
令牌在中控台「Qoder → 添加账号」里贴。

## 限制
- 只有一枚令牌，换号就重新贴；没有账号文件，所以不支持导入导出。
- 一次请求的文字上限约 128 KB（上游用命令行参数传给转换层）。每次请求起一个官方命令行进程，慢，也吃内存。
- 模型清单是上游写死的，可能已经旧了。
- 没有真令牌：真实回答、流式、额度都没验。
