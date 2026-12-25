# 1 + 2 免费模型聚合网关（`services/free-router/`）

零外部依赖的轻量 Node.js 服务（容器常驻 ~30 MB 内存）：将 **官方免费层 Key 池（Tier 1）** 与 **免 Key 零配置通道（Tier 2）** 自动发现、定期探活、聚合成 **单一 OpenAI 兼容 `/v1` 接口**，挂进中转站只占一条线路。

## 特性
- **开箱即用（免 Key 通道）**：内置 Kilo Gateway、OVHcloud AI、Pollinations、LLM7，不填任何 Key 即可拉取免费模型并作最后兜底。
- **官方免费 Key 池（自动提权）**：内置 OpenRouter `:free`、Groq、Cerebras、NVIDIA NIM、Google AI Studio、GitHub Models、SiliconFlow 免费模型、智谱 BigModel 免费模型、SambaNova、Mistral、Cohere、Vaaya、Requesty；**强锁定只收免费模型，绝不触发收费额度**。
- **分层故障转移**：官方免费 Key 多把轮询 → 429 自动冷却切下一家官方免费层 → 最终降级到免 Key 通道；流式 SSE 在收到上游 200 响应头后才透传，首包失败透明切线。
- **4 个智能聚合入口**：`free/auto`（智能最优）、`free/fast`（极速）、`free/reasoning`（推理）、`free/code`（代码），外加所有实时发现的具体免费模型。
- **密钥安全**：所有 BYOK 免费 Key 以 AES-256-GCM 加密存 SQLite，明文不落日志、不回传接口。

## 部署
```bash
podman build -f services/free-router/Dockerfile -t localhost/free-router .
install -d -m 700 /opt/free-router
podman run -d --name free-router --restart=always --memory 128m --security-opt=no-new-privileges \
  -p 10.88.0.1:8322:8322 -v /opt/free-router:/data \
  -e FREE_ROUTER_KEY="<随机长串>" \
  localhost/free-router
```
在中控台容器增加环境变量 `FREE_ROUTER_KEY`（默认地址 `FREE_ROUTER_BASE=http://10.88.0.1:8322`），中控台「账号」页即出现 **`免费聚合`** 入口，可管理各源开关、填入免费 Key、一键发现/探活，并一键同步成中转站里的一条免费线路。
