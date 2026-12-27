## 接力卡（最后更新：2026-12-27 10:12 UTC，Codex-Win-6f4a @ Windows）

- 状态：本地自查通过。基线 `93b6c36fa`，分支 `maint/pt2-ideas-references`，[#1334](https://github.com/Cle0726/super-pinkie/pull/1334)，接续 #1332。
- 已完成：在想法模式的 MD 里补「先看实例，再发散、试用和筛选」。入口只改一行（净增 51 字符）；原有沿江慢走三个样例、用户选定后的融合、非前端创意等内容保留。未改身份、人格、共用审美规范、其他模式或服务逻辑。
- 正在做：提交复核，等远端 CI。下一步：看完整 CI；本批未合并、不单独发版。
- 未推送：只有临时测试数据和日志，不入库。环境：Windows 工作区 `F:\Projects\pinkie-wt\pt2-exec`，隔离目录 `F:\tmp\pinkie-pt2-exec-6f4a`，无长操作或常驻进程。
- 限制：未调用计费模型。能证明资料安装和请求指路，不能据此断言每次都读、审美必然变好。

### 为什么补入口

- 用临时目录装入真实文件，调用 `ModeArchitecture.prompt`（agentId 为 `thinking`）。「帮我做一个乐队巡演网页，我说不清风格，想看点没见过的，别像模板。」分类为 `web_ui`，插件指向 `web-and-ui.md` 和 `design-review.md`，没有把 `ideas.md` 正文直接送给模型。「给我几个前端页面的创意方案」则指到三份。纯「我说不上来喜欢哪种风格，想看点不一样的」没有页面上下文时只判为简单问答。
- 因此除了三份打法，在 `personas/thinking/AGENTS.md` 原入口补了简版做法，网页打法也回指风格探索。对照原稿只改前端相关内容；联网允许才看公开演示，拿不到就用本地参考。链接逐一查过原页，未拷入代码或素材，未增加依赖。
- 同步 `tests/metre-roles.test.mjs` 的想法入口预期长度增量和整份文件固定 SHA-256；先实测旧断言会报 `thinking: unexpected AGENTS.md change`。历史样本、截图和其它模式期望未改。

### 复核

- 隔离 HOME、AppData、状态和临时目录，使用锁定的 Core 缓存与临时 Playwright Chromium。反例：临时增加一处强制样式，棘轮 556 → 557 拦截后原字节还原；假网关想法首页模式按钮在内存中平移 8px，差异 0.1722% > 0.1%，还原差异为 0。未改截图基线。
- `node --test --test-concurrency=1 tests/work-cards.test.mjs tests/work-kinds.test.mjs tests/design-directions.test.mjs tests/skill-routes.test.mjs tests/metre-roles.test.mjs tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs tests/hotspot-ui-regression.test.mjs tests/visual-baseline.test.mjs`：94 过。Windows 视觉项检查清单和渲染，Linux 像素比较交给 CI。另用 CI 固定提交 `cb7931c3` 的 services/personas/skills 重建临时参考，Metre 组复核 18 过（不另加总）。Windows tar 解中文名失败，改用 Python tarfile 解到独立目录。
- `python -m unittest discover -s tests -p "persona_bundle_test.py"` 和 `windows_mode_agents_test.py`：共 19 过，1 项限非 Windows 跳过。另在临时目录用 Windows `install_personas(register=False)` 和 Git Bash `sync-personas.sh` 各跑两遍，4 份 MD 的更新、原文备份和保留用户资料均通过；不是 macOS 真机结果。

简言之：把「去看看」换成能照着做的步骤，让用户直接试差异，不要求他先会设计术语。后续如需评估模型，用相同输入、同一模型与预算盲比新旧版，分开记是否查实例、去色后是否有区别、能否完成同一操作。
