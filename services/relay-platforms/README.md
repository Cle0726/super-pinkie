# 第二个平台内核：CodeBuddy / WorkBuddy、Kiro、Cursor

主内核（在跑的 `cpa`）不动。这里另起一个同版本的内核，装三个开源插件，中控台用同一套管理接口连它。

## 来源和许可
| 部件 | 固定版本 | 许可 |
|---|---|---|
| [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) 官方镜像 | v8.1.38 | MIT |
| [ygq-future/cpa-workbuddy](https://github.com/ygq-future/cpa-workbuddy) | `586028d4a4b7eb9bf9757e48bf9a41694b7e6b55` | MIT |
| [xiaokui-dev/cliproxyapi-kiro-plugin](https://github.com/xiaokui-dev/cliproxyapi-kiro-plugin) | `f7b60a605c3613c18e4011b922f93b5bad70522c` | MIT |
| [kilolonion/cursor-cpa-plugin](https://github.com/kilolonion/cursor-cpa-plugin) | `388690742290b45004a21fca9abfddee4361d8f7` | MIT |

三份许可证原文打进镜像的 `/CLIProxyAPI/licenses/`。开源许可允许商用，但**不代表平台允许把订阅账号转给别人用**：
给会员供货有被封号的风险。

## 审过什么
做过的是扫描加抽读，**不是逐行读完**（WorkBuddy 插件约 1.2 万行）：
- 写死的外联地址只有各平台官方域名（copilot.tencent.com、workbuddy.ai、*.amazonaws.com、*.kiro.dev），账号里带的域名有白名单。
- 没有执行外部命令、下载代码、解码隐藏串；日志两处，不含令牌。WorkBuddy 插件会写自己的配置、用量和调度状态文件。
- 插件是进程内动态库，能读这个内核里的所有账号——所以单独一个内核，不和 GPT / Claude 的账号放一起。
- Cursor 插件：登录、续期、写文件、管理接口逐行读过，协议转换只扫描。只连 cursor.com、api2.cursor.sh；Cursor 想读本机文件一律拒绝，只会往容器里写生成的图片。它对 Cursor 报的客户端类型是官方命令行。

**Cursor 只能管理员自己用**：作者声明不得用于共享或转售账号。`self-use.mjs` 不许 `cursor/` 模型进任何会员档位（新建、改模型、改路由都拦），新线路放在中转站的 `default` 分组。
升级提交时要重新看差异。

## 部署（还没做过）
占用：内存上限 256 MB（实际没在服务器上量过），硬盘约等于主内核镜像加两个几 MB 到几十 MB 的动态库。
```bash
podman build -f services/relay-platforms/Dockerfile -t localhost/relay-platforms .
install -d -m 700 /opt/cpa-extra/auths
install -m 600 services/relay-platforms/config.example.yaml /opt/cpa-extra/config.yaml   # 然后填两个随机串
podman run -d --name cpa-extra --restart=always --memory 256m --security-opt=no-new-privileges \
  -p 10.88.0.1:8318:8318 -v /opt/cpa-extra/config.yaml:/CLIProxyAPI/config.yaml -v /opt/cpa-extra/auths:/data/auths \
  localhost/relay-platforms
```
只绑容器内网 `10.88.0.1`（中控台和中转站都在容器里，绑 127.0.0.1 它们连不到），公网不开。
中控台容器加环境变量 `EXTRA_CORE_PASSWORD`（和 secret-key 一样），默认地址 `http://10.88.0.1:8318`。
没设这个变量时中控台和原来完全一样。开机自启要把 `cpa-extra` 加进 `pinkie-containers.service`，备份要加 `/opt/cpa-extra`。
回滚：`podman rm -f cpa-extra`，去掉环境变量。
