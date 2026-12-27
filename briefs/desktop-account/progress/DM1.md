# DM1 · 官方模型发现、上下文上限与实时用量

> 负责人：Codex-Win-b9e3（Windows，2026-12-27 UTC）。用户已指定由 Codex 独立维护本文件及本次发版更新清单。其他助手请勿修改、接手或推送本分支；意见只留在 [PR #1329](https://github.com/Cle0726/super-pinkie/pull/1329)。

- 状态：自查通过，等待最新提交的完整 CI，尚未发布。原版 c888c4d5b 的七项远端检查通过。对齐主线 db5a2d7d0 后，四个提交的补丁与修改文件内容逐一核对一致，包含 Antigravity 的实时更新和测试。Windows 隔离复验：上下文、模型、官方服务、热点、视觉、区域与健康度合计 211/211 通过，无跳过；严格像素比较以 Linux CI 为准。
- 登录和后续自动发现对齐官方 ID 和 500 项目录上限；官方未知别名不再靠品牌/版本号判断。同步只给空白或等于 ID 的占位名称补上服务器的有效名称，保留既有自定义名和完整路由。第三方仍按旧规则识别。账号或套餐变化时重新读取已加载的目录，旧响应不能写回新列表。
- [内核 #1752](https://github.com/Cle0726/cle-core/pull/1752) 已合并，修复原生目录及搜索。当前安装界面仍由注入脚本负责，联调未替换内核包，未加补丁。

## 复现与验证

隔离目录 `F:\tmp\pinkie-models-exec-b9e3`，Node 24.16、Chromium、清单指定的 C.le. 2027.1.9、假网关。未使用用户密钥、未调用付费模型，未更改正式 App 或截图基线。

1. 旧版放入 1 个识别品牌和 3 个无版本号的官方别名，点「全部」只剩 1 个。修复后同一夹具显示 4 个。旧版切换账号事件后仍显示旧目录；修复后同一窗口只剩新目录。
2. `node --test tests/official-model-picker.test.mjs tests/model-picker-surface.test.cjs tests/model-sync.test.mjs`：覆盖 202 项初始保存、增量发现、重名、显式不可用、非法路由、名称回填、上下文及推理参数、重复同步无写入、点击与账号切换。与选择器其余测试、账号、设置、模型工具、区域、健康度和慢目录就绪等合计 166/166 通过。
3. 额外用模拟登录返回 169 项，自动同步新增 1 项。真实 UI 显示「全部 170」「其他 169」，逐项核对完整路由；搜「新月」或「vendor/NEWCHAT」均命中唯一行，点选只发一次 `sessions.patch`，模型为 `official/vendor/newchat`，切换目录后只剩 `official/spring-breeze`。非线上账号权益验证。
4. `node --test tests/visual-baseline.test.mjs tests/hotspot-ui-regression.test.mjs` 13/13 通过（Windows 渲染 24 景，不做 Linux 严格像素比较）。补验反例：临时加 1 个强制样式触发 145 → 146 拦截，按原字节恢复并重跑健康度 9/9；内存里移动按钮 11px，差异 3400 像素，超过 0.1% 阈值。
5. 原生目录在隔离目录按原路径复制四组源码与测试，Vitest 4.1.9：修复前新增 2 例失败，修复后 134/134 通过。未构建内核发布包。

## 交接

- 不改 #1324 认领的 `official-service.mjs`，它登录、兑换时只取 `/v1/models` 的 ID；别名显示名可由后续同步补齐。上线前确认服务器按账号只返回授权的模型，尤其 Free 计划对照表与真实可用目录。同步只增量加入，不自动删除已有配置。目录可见不代表调用成功。
- 2026-12-27 用户指示：「你这个做完就合，然后检查所有做完的分支不要遗漏，直接推用户更新」「由你（Codex）接回，保留对方提交，检查通过后合并发布」「这个md你负责啊」「不能让他改」。仍需完整 CI、主线候选包和升级验证，不跳过门禁。

## DM1.2 · 模型上下文上限

- 已在同一批次追加，独立提交。点输入区上下文百分比即可选档，1M 常规模型提供自动、300K、500K、800K、1M。小模型按实际容量和最大回复长度选取档位。每个完整 provider/model 路由独立；只改变工作上限 contextTokens，保留声明的 contextWindow，自动可恢复。降低不是立即压缩，不保证节省额度。
- 复发检查：`node --test tests/context-model-limit.test.mjs tests/context-model-limit-real.test.mjs`。新增服务测试修复前 3 红。隔离真实 UI + 实际设置服务 + 模拟会话，日间 1280、夜间 820：128K/1M → 128K/300K（43%）→ 自动恢复。切换模型后旧面板不误写，未发出压缩和聊天请求。上游降容和复原、重复登录、同名异源与新变体分别验证。
- `node --test --test-force-exit --test-concurrency=2 tests/context-*.test.cjs tests/context-*.test.mjs tests/model-setup.test.mjs tests/model-sync*.test.mjs tests/chat-model-catalog.test.mjs tests/official*.test.mjs tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs`：112/112 过。

## DM1.3 · 每次请求实时更新上下文占用量

- 已保留 Antigravity-Win-7654 补齐的独立提交，后续由 Codex 核查与发布：
  - 收到 `session.message` 中的模型用量、`sessions.changed` 中的有效会话快照或 `chat` 终态用量时即时刷新。上游未提供数据前无法保证零延迟。
  - 引入单调请求序号 `fetchSeq` 与实时事件序号 `liveSeq`，阻止旧 `sessions.list` 回读覆盖新实时用量或新请求，切换会话 A→B→A 丢弃旧在途请求；同时对同一 WS 帧附带的 `laolao:sessions-changed` 去重。
  - 运行中兜底轮询周期从 15 秒缩短到 3 秒（空闲仍保持 15 秒），终态补查缩短到 600ms。
  - 用量变动但整数百分比不变时，精确更新 `summary.title`（如 `124k / 1M（12.4%）`）、`aria-label`、面板 `.lcv-amount` 与轻量刷新反馈（`prefers-reduced-motion` 下关闭，不改动静态视觉基线）；上游未返回用量时绝不用文本估算冒充。
- 复发检查：`node --test tests/context-live-usage.test.mjs`（修复前 4/4 红；修复后 5/5 绿）。
- 完整定向回归（含真实 Chromium UI、热点回归、24 景视觉基线、代码健康度棘轮与区域检查）：65/65 过，`laolao-context-compact.js` 行数由 799 降至 782（`baseline.json` 已同步）。
