# mm 会话标识：内核配置校验阻塞

## 结论

当前固定的 C.le. 内核 `2026.7.1-2-c.3` 不能安全地在 `openclaw.json` 中启用 `models.providers.mm.models[].compat.sendSessionAffinityHeaders`。此分支暂不修改用户配置，也不新增内核补丁。

## 核对证据

- 本仓库 `core-manifest.json` 固定 `cle-core-v2026.7.1-2-c.3`。该标签对应 cle-core 提交 `371890222bef790cafb72b0c92a226370f99591c`。
- 该提交的 `packages/ai/src/providers/openai-completions.ts` 在会话 ID 存在且模型 compat 中的开关为真时发送会话头；仅有传输层支持不足以证明配置可以写入。
- 同一提交 `src/config/zod-schema.core.ts` 的 `ModelCompatSchema` 使用严格校验，未声明 `sendSessionAffinityHeaders`，但 `ModelDefinitionSchema` 使用此 schema 校验模型 compat。添加该字段会被配置校验拒绝，存在网关无法启动的风险。
- 碧琪仓库中的 Windows 运行时快照 `desktop/windows/mac-runtime/openclaw/dist/sessions-D8qGY7uC.js` 的模型 compat 协议 schema 也未列出该字段，需要连同内核中的运行时传递链路一起验证。

## 可另行验证的替代路径

内核的 `supportsPromptCacheKey` 通过配置校验，传输层在满足缓存条件且有会话 ID 时可发送请求体 `prompt_cache_key`，控制台 PR #18 据任务说明可读取该字段。这不是本任务要求的会话请求头，且需要验证所有 mm 上游对额外请求体字段的兼容性、缓存关闭和显式 false 的行为；本分支未启用。

## 解阻后要做

1. 在 cle-core 使配置和相关协议校验接受该字段，并测试从配置到实际请求头的完整链路，然后发布内核版本；碧琪更新内核清单。
2. 在碧琪的新建、发现和迁移路径为 mm 模型设置开关，保留已有字段和显式 `false`，覆盖 Windows、macOS、Linux 的安装与升级路径。
3. 与控制台 [PR #18](https://github.com/Cle0726/C.le.console/pull/18) 一起启用并验证，才能建立稳定的会话标识；缓存命中还取决于上游缓存条件。
