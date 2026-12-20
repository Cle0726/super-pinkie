## 接力卡（2026-12-19，Codex-Win-b219，草稿 #1160）

- 状态：用户已确认样式，等待 #1160 双端 CI，未合并、未发版。
- 2026-12-19 用户：「样式可以，就按这个继续做，重点优化碧琪使用浏览器的效率，常用操作直接做成模板，别每次都重新摸索，模型拉取和添加的问题也一起解决掉，双端验证通过后再发版。」「我不反对消耗更多的额度，重点是有自己的键盘鼠标不要影响用户使用」
- 基线 82ee216b9，纳入 Mac 4457fb7a0、1f94ebdf0 和 Windows 适配，内核清单与 v2.5.55 相同。准备版号 2.5.56。
- Windows 实测：双引擎独立标签、中文搜索、后台原生指针、截图像素、会话隔离和敏感按钮。隐藏视图停止绘制；透明窗直接 Show 曾抢焦点，现用非激活方式短暂承载目标视图。检测 5ms 一次，不采集用户输入。预览窗样式 150% DPI 已确认。
- 运行中：GitHub CI 全量门禁（预计 30–60 分钟，见 PR Checks），包括 macOS 输入法/恢复、Windows 后台双引擎。下一步核对 CI、正式签名双端候选包和升级回归，全部通过前不能打 tag。
- 网关的 fast 支持 search(query, expect)、extract/compare(columns)、chart(goal)；对比最多四页，返回请求数、耗时、各页原文、缺失字段。搜索只在一个页面操作，同名冲突、敏感页面或旧结果标志不会盲点。
- 模型服务：pinkie_model_capability 的 sync 和 add 只访问已配置上游；点名添加需匹配上游清单。密钥、默认项与通用配置防护不变。目录新增不保证模型可调用；未知品牌按既有选择器规则可能不展示，设置页可查。

## 复查（2026-12-19 23:14，Windows）

- Mac 原生后台输入、WebKit 恢复、Chromium、WebKit UI 首轮通过；Windows 首轮后台激活检测失败，Linux 门禁发现旧提示变更和遗漏退出钩子。
- 修正：延后置顶到用户点开、隐藏窗重排加 NOACTIVATE。实机双引擎连续五次通过。保留旧模式提示和基线，新增指导只在支持新功能的桌面启用。修复 CI 命令和 Windows 快捷方式测试夹具 8.3 别名，未降低比较要求。
- 用户确认悬浮、大小接近 Mac 且可自调。支持拖两个下角，分开保存预览/放大/接管宽度。150% 显示实测宽度 687 → 777，接管调整至 1125，交还与折叠还原后保持。后续仍须复查同一提交的全量 CI 和双端升级。
- 本机验证：在临时环境设置 PINKIE_TEST_WIN_DESK=1、PINKIE_NODE_BIN、PINKIE_OPENCLAW_ENTRY 后运行 python tests/windows_browser_desk_live_test.py。需 pywebview、Pillow、匹配的 Playwright headless shell，详见 CI 脚本。

## Windows 样式预览

运行 python tools/windows-package/preview_browser_desk.py，在独立小窗中试用两个本地示例标签。顶部悬停显示控制栏，点标题切换页面，点接管后可点「收藏时间表」，再点交还。预览脚本关闭即结束；完整 App 内关闭只隐藏小窗。

## 2.5.56 发版前复查

- 旧版为已发布 v2.5.55（8517c9a8e4a942f4979d65b5315696f7cc8e60ec）。在 GitHub Release 逐项核对 Windows 便携 ZIP、单文件 EXE、macOS ZIP 的 SHA-256；三阶段旧版、升级、回滚均须为同一已发布内核。旧版专用的启动超时例外不扩展到 2.5.56。
- 本机候选流程 48 项、K5 工具 20 项、健康/区域/视觉/热点 28 项过。反例：临时加 !important 被拦（186→187），页面内四个按钮偏移 9px 差异 0.2823% 超阈值，已还原，未动基线。CI 50595274588 已过 Windows 后台输入、Mac 原生与 WebKit。最终全量结果和合并状态以 #1160 同提交检查和自查留言为准。
- 后台默认 Windows WebView2、Mac WebKit。额外选择 Chromium 依赖本机已有的匹配无头内核，缺少时明确提示，不会改用用户的 Chrome 窗口。Windows 用 Ctrl+Alt+B 打开悬浮窗。

## 12-20 统一浏览器入口（用户反馈 Mac 侧边仍会打开旧版，要求 Windows 同查）

- 查到两个桌面都有双入口。两端只保留原侧栏地球按钮，移除悬浮任务角标、计数轮询和重复的 Mac 菜单；Windows Ctrl+Alt+B / Mac ⌥⌘B 也只唤起同一个 BrowserDesk。空窗可打开网址；已有标签原地恢复，普通链接进入独立的本人标签，不顶掉后台任务。Mac 文件预览和 ChatGPT 协作也走悬浮窗，协作页与普通页面分开。
- 重现测试：Windows 双引擎真机测试增加无任务冷启动、隐藏后再打开、本人页面与后台标签隔离、旧窗不可见检查，2 项均过。Mac 原生夹具检查同一窗口且不创建旧面板。旧提交的七项检查全过，改动后须重跑。四页固定延迟 600 ms 的 Windows 实测见 PR 1160 留言。
- 初轮本机 Node 未对齐 CI 的 Playwright / python3 命令，第二轮未提供固定内核和独立 Windows PowerShell 模块路径；不改失败清单和基线，使用清单内核对应 SHA、固定 Playwright、隔离的 HOME 等重跑。

## 12-20 OpenUI 与浏览器、模型一起发布

- 用户明确选择「等 OpenUI 一起做好，三项合并验证后再发」。前述 PR 检查仅覆盖对应提交，放行以三项合并后的最终提交为准，签名候选通过前不打标签。
- 适合对比、选方案、图表或清单时才补组件写法。沿用现有富回复模块，在助手消息输出完后，按需加载本地 @openuidev/lang-core 1.3.1 的 parse 和碧琪的组件，不加载远程脚本，不运行生成的表达式、请求或工具。只支持 Card / Text / Table / Bars / Choices / Checklist。选项写入当前对话草稿，不发送。清单为当前卡片的临时状态，刷新后不保存。
- tests/openui-replies.test.mjs：Chromium / WebKit 测试检查延迟加载、流式与用户消息不处理、排序、图表占比、草稿、换会话、畸形输入回退。Windows 实际打包的 Control UI + 隔离历史消息测试：表头排序后高铁在前、点选填入原会话输入框、勾选后计数 1/2；使用示例数据，非模型线上实测。
- 本地构建离线资源见 tools/openui/build.mjs。组件和主题归 chat-thread，regions.json 按功能组登记富回复和 OpenUI，不提高任何例外。
- 增补：隔离配置只请求 workbuddy/hy4flash-free，无付费回退。使用 RICH_RULES + openUiHint 和虚构的出行对比数据。第一次 max_tokens=1000 返回空正文，第二次 4096 在 4.57 秒返回可解析的五组件卡片。完整回复放进隔离 Control UI 历史消息实测：方案倾向填入草稿，高铁 160 / 自驾 240，切换占比 40% / 60%，勾选 1 / 4。只验证样例，非正式用户会话。
