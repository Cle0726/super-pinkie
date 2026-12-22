# C.le. 内核接管 · 接力记录

先读 `briefs/program-1120/CONCURRENCY.md`，再读 `PLAN.md` 第九节「接手规矩」和第四节「和维护计划的关系」。

- 本文件只放总表和全局的决定。每一批的详细记录写在 `progress/<批号>.md`，最上面放接力卡（格式见 `CONCURRENCY.md` 第〇节），边做边更新、边推送。
- 总表只改自己那一行，并且只在自己这一批的 PR 里改。

| 批 | 状态 | 谁在做 | 更新日期 | 分支 / PR |
|---|---|---|---|---|
| K0 摸底 | 已合并 | Gemini-Win-9c2a（接手 Codex-Win-4d8c） | 2026-12-02 | [PR #41](https://github.com/Cle0726/super-pinkie/pull/41) |
| K1 建内核仓库 | 已合并；`K1-1★` 闭环：`cle-core` 已转私有（`PRIVATE`），私有态下 `#807`–`#817` 的 `C.le. 内核` / `windows-build` 均按清单拉取 c.5 跑绿 | Gemini-Win-9c2a | 2026-12-02 | [PR #50](https://github.com/Cle0726/super-pinkie/pull/50) |
| K2 换成自己编译的内核 | 已合并（#54 支持两种内核）；C7★ 在 c.5 下闭环（`cle-core` run `46780360971` 含 `Super Pinkie Reverse Test (C7)` 全绿）；默认内核已切 c.5（#795）。**K2-5★ Windows 冒烟已由 #827（A3b）补齐**：CI 成功产物解包 → 隔离启动 → 六模式 6/6、聊天一轮、学习台、Metre 派活 + 打包 WebView2 截图（见 `review/K2.md` 的 W3 节） | Quick-Win-n1k2（Win）+ Gemini-Mac-k2m6（Mac）+ kx2（Win 补测） | 2026-12-03 | [PR #54](https://github.com/Cle0726/super-pinkie/pull/54) / [PR #795](https://github.com/Cle0726/super-pinkie/pull/795) / [PR #827](https://github.com/Cle0726/super-pinkie/pull/827) |
| K3 补丁搬进源码 | 已收口：`patch/` 共 37 个文件 = 36 个 `apply`（含 `apply-all` 调度器）+ 1 个 `reapply`；具体 `apply-*` 入口 35 个中 **34 条已搬进源码**（`pinkie-patches.json` 34 条、sha256 逐字匹配）、`apply-computer-v2`(#34) 不进内核，另有 `reapply-unrestricted-patch`(#21) 按设计不进内核；待同步 0，随 c.5 同步 | | 2026-12-02 | [PR #795](https://github.com/Cle0726/super-pinkie/pull/795) / [PR #799](https://github.com/Cle0726/super-pinkie/pull/799) / [PR #803](https://github.com/Cle0726/super-pinkie/pull/803) |
| K4 显示名字改为 C.le. | 已收口（#77 合并；12-01 #775 全仓最终逐条核对收口；12-04 [cle-core #67](https://github.com/Cle0726/cle-core/pull/67) 更新 `UPSTREAM.md`；12-07 [super-pinkie #874](https://github.com/Cle0726/super-pinkie/pull/874) 在 [K4 接力记录](progress/K4.md) 确认收口，[cle-core #409](https://github.com/Cle0726/cle-core/pull/409) 补记发布包实测） | ui4（P199-A 核对收口） | 2026-12-14 | [PR #77](https://github.com/Cle0726/super-pinkie/pull/77) / [PR #775](https://github.com/Cle0726/super-pinkie/pull/775) |
| K5 正式切换 | Mac：K5-1 c.5 隔离升级/回退 #806 已合；K5-2 Mac 隔离试用两轮前端深验完成，Wave 1–9（#811–#819、#821，另 #820 为文档同步）CI 绿合入。Windows：**K5-1 已合**——#825 补 `build-win.ps1` 写 `core/coreVersion/coreSha256` + `cle_pkg.py` 优先核 `core=cle`（`095df335a`），#791 用合规 c.5 包完成隔离升级/回退（`5131bcab9`）。**K5-2 Windows 本机安装与全页自走查由协调者进行中**。内核仓库已发 `c.6` 与 `2027.1.1`，但碧琪清单仍指 c.5，升级挂在 #837（OPEN）。**正式切换发版待用户拍板** | Mac（mac-coord）+ Windows（Codex k5win2 / 协调者） | 2026-12-03 | [PR #806](https://github.com/Cle0726/super-pinkie/pull/806) / [PR #811](https://github.com/Cle0726/super-pinkie/pull/811)–[PR #821](https://github.com/Cle0726/super-pinkie/pull/821)；Windows [PR #825](https://github.com/Cle0726/super-pinkie/pull/825) / [PR #791](https://github.com/Cle0726/super-pinkie/pull/791) / [PR #837](https://github.com/Cle0726/super-pinkie/pull/837) |
| K6 界面搬进源码 | 蓝图 #798 + Mac `resume` 迁移前基线 #807 + **Windows `resume` 迁移前行为基线 #830（A5）** 均已合入；`cle-core` 侧 K6-1（`ui/k6-1-chat-resume` @ `3606ee2d`）、K6-2（`ui/k6-2-session-titles` @ `e574dd73`，PR #20 OPEN）源码迁入已启动；K6-4 尚未开分支 | Mac（mac-coord）+ Windows（kx3） | 2026-12-03 | [PR #798](https://github.com/Cle0726/super-pinkie/pull/798) / [PR #807](https://github.com/Cle0726/super-pinkie/pull/807) / [PR #830](https://github.com/Cle0726/super-pinkie/pull/830)；cle-core [PR #20](https://github.com/Cle0726/cle-core/pull/20) |
| K7 DeepSeek Harness 插件兼容 | 已收口（2026-12-21 隔离验收口径）：12-03 用户拍板只建工具类兼容层，拒绝界面、主循环、会话及模型接入类插件。技能与 MCP（含纯 MCP 仓）、原生技能卡、插件市场与接线已合入；[Track K7-D](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-7922501560) 完成全量隔离实证，详见 [K7 最终收口](progress/K7.md#k7-最终收口2026-12-21)。独立审定另记。 | Mac（mac-coord）+ Windows（kx2/kx3）+ 海风（K7-D） | 2026-12-21 | super-pinkie [#789](https://github.com/Cle0726/super-pinkie/pull/789)、[#792](https://github.com/Cle0726/super-pinkie/pull/792)、[#808](https://github.com/Cle0726/super-pinkie/pull/808)、[#829](https://github.com/Cle0726/super-pinkie/pull/829)、[#831](https://github.com/Cle0726/super-pinkie/pull/831)、[#836](https://github.com/Cle0726/super-pinkie/pull/836)、[#844](https://github.com/Cle0726/super-pinkie/pull/844)、[#941](https://github.com/Cle0726/super-pinkie/pull/941)、[#943](https://github.com/Cle0726/super-pinkie/pull/943)、[#1034](https://github.com/Cle0726/super-pinkie/pull/1034)、[#1145](https://github.com/Cle0726/super-pinkie/pull/1145)、[#1174](https://github.com/Cle0726/super-pinkie/pull/1174)、[#1175](https://github.com/Cle0726/super-pinkie/pull/1175)、[#1176](https://github.com/Cle0726/super-pinkie/pull/1176)、[#1177](https://github.com/Cle0726/super-pinkie/pull/1177)；cle-core [#68](https://github.com/Cle0726/cle-core/pull/68)、[#129](https://github.com/Cle0726/cle-core/pull/129)、[#1482](https://github.com/Cle0726/cle-core/pull/1482)、[#1558](https://github.com/Cle0726/cle-core/pull/1558)、[#1559](https://github.com/Cle0726/cle-core/pull/1559)、[#1560](https://github.com/Cle0726/cle-core/pull/1560) |
| K8 Metre 换代 / 新前台 | **A7 Windows 实机核验 #828 已合入**（`1b30608a6`，`progress/K8-win-audit.md`）；Mac 侧 MK22（#809）此前已合。K8-5 新版默认开关仍按计划等 K5 后再议 | Windows（kx1）+ Mac（mac-coord） | 2026-12-03 | [PR #828](https://github.com/Cle0726/super-pinkie/pull/828) / [PR #809](https://github.com/Cle0726/super-pinkie/pull/809) |

## 用户的决定

- 2026-11-20：想要自己的 harness，不想一直挂靠别人的产品；尽量沿用 OpenClaw 的现有结构，不推倒重来。
- 2026-11-20：内核开新仓库，因为现在的碧琪还有用户在用。
- 2026-11-20：用户原话「还有新开仓库哦不要在碧琪做因为碧琪可能还需要不停更新给用户使用但是Cle框架也要同步的」。K1 新建私有仓库 `cle-core` 已获同意；碧琪照常更新，C.le. 跟着同步。
- 2026-11-20：用户原话「他们做完不会自己合吗？难道每次都问你？」。自查通过、满足 `briefs/program-1120/CONCURRENCY.md` 4.3 的 PR，由 AI 自己合并，不用再问。
- 2026-11-20：内核对用户显示的名字是「C.le.」（没用 Meter，因为它和 Metre 模式太像）。技术名字由执行者定为 `cle-core`。
- 2026-11-20：最怕换了以后界面不适配；DeepSeek Harness 不做底座，只是以后要能兼容它的插件。
- 2026-11-21：用户询问「建好不用转到新仓库吗？」并明确指示原话：「先主要在Windiws完成所有工作」。K0 的 Mac 源码编译在 `Cle0726/cle-core` 的 GitHub Actions `macos-latest` 完成验证并合并 K0（#41），K1 将 `v2026.7.1-2` 基准源码转入 `Cle0726/cle-core` 并完成三平台编译测试与 `cle-core-v2026.7.1-2-c.1` 发布。
- 2026-11-30：用户原话「可以你把这个在计划里去掉吧」（指 K5 切换后保留 OpenClaw 退路两个正式版）。K5 不再留退路期：切换版发出后直接清理旧路，出问题在 `cle-core` 往前修；K5-5 退路实测取消。依据是 11-27 用户定的「C.le. 直接接替 OpenClaw」。
- 2026-12-01：用户拍板 `Cle0726/cle-core` 转回私有（`PRIVATE`）。转私有后私有仓库下 CI 全绿闭环 `K1-1★`；`#807`–`#817` 的 `C.le. 内核` 与 `windows-build` 均在私有态下 100% 拉取 `cle-core-v2026.7.1-2-c.5` 跑绿（回执见 `Cle0726/cle-core#96#issuecomment-7338840698`、`#805#issuecomment-7338841469`）。
- 2026-12-02：用户指示保持高并发持续推进，直至 C.le. 内核全部落实；**正式切换发版（打 tag / 推用户更新）仍需用户明确点头**。

## 执行者的决定

（计划没有写到、由执行者自己决定的细节，写在这里：日期、决定、理由。）
