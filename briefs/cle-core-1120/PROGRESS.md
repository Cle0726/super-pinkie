# C.le. 内核接管 · 接力记录

先读 `briefs/program-1120/CONCURRENCY.md`，再读 `PLAN.md` 第九节「接手规矩」和第四节「和维护计划的关系」。

- 本文件只放总表和全局的决定。每一批的详细记录写在 `progress/<批号>.md`，最上面放接力卡（格式见 `CONCURRENCY.md` 第〇节），边做边更新、边推送。
- 总表只改自己那一行，并且只在自己这一批的 PR 里改。

| 批 | 状态 | 谁在做 | 更新日期 | 分支 / PR |
|---|---|---|---|---|
| K0 摸底 | 已合并 | Gemini-Win-9c2a（接手 Codex-Win-4d8c） | 2026-12-02 | [PR #41](https://github.com/Cle0726/super-pinkie/pull/41) |
| K1 建内核仓库 | 已合并；`K1-1★` 闭环：`cle-core` 已转私有（`PRIVATE`），私有态下 `#807`–`#817` 的 `C.le. 内核` / `windows-build` 均按清单拉取 c.5 跑绿 | Gemini-Win-9c2a | 2026-12-02 | [PR #50](https://github.com/Cle0726/super-pinkie/pull/50) |
| K2 换成自己编译的内核 | 已合并（#54 支持两种内核）；C7★ 在 c.5 下闭环（`cle-core` run `46780360971` 含 `Super Pinkie Reverse Test (C7)` 全绿）；默认内核已切 c.5（#795）。K2-5★ Windows 冒烟仍待 Windows 复跑（见 `review/K2.md`） | Quick-Win-n1k2（Win）+ Gemini-Mac-k2m6（Mac） | 2026-12-02 | [PR #54](https://github.com/Cle0726/super-pinkie/pull/54) / [PR #795](https://github.com/Cle0726/super-pinkie/pull/795) |
| K3 补丁搬进源码 | 已收口：`patch/` 共 37 个文件 = 36 个 `apply`（含 `apply-all` 调度器）+ 1 个 `reapply`；具体 `apply-*` 入口 35 个中 **34 条已搬进源码**（`pinkie-patches.json` 34 条、sha256 逐字匹配）、`apply-computer-v2`(#34) 不进内核，另有 `reapply-unrestricted-patch`(#21) 按设计不进内核；待同步 0，随 c.5 同步 | | 2026-12-02 | [PR #795](https://github.com/Cle0726/super-pinkie/pull/795) / [PR #799](https://github.com/Cle0726/super-pinkie/pull/799) / [PR #803](https://github.com/Cle0726/super-pinkie/pull/803) |
| K4 显示名字改为 C.le. | 已收口（#77 合并；12-01 #775 全仓最终逐条核对收口；cle-core 仓库 `UPSTREAM.md` 不在本仓库，仍待协调者分配，见 progress/K4.md） | ui4（P199-A 核对收口） | 2026-12-02 | [PR #77](https://github.com/Cle0726/super-pinkie/pull/77) / [PR #775](https://github.com/Cle0726/super-pinkie/pull/775) |
| K5 正式切换 | Mac：K5-1 c.5 隔离升级/回退证据 #806 已合并；K5-2 Mac 隔离试用两轮前端深验完成，Wave 1–6（#811–#817）7/7 CI 绿合入。Windows：K5-1 #791 仍 DRAFT（head `2e7b7d51`）。**正式切换发版待用户拍板** | Mac（mac-coord）；Windows 侧待 #791 | 2026-12-02 | [PR #806](https://github.com/Cle0726/super-pinkie/pull/806) / [PR #811](https://github.com/Cle0726/super-pinkie/pull/811)–[PR #817](https://github.com/Cle0726/super-pinkie/pull/817)；Windows [PR #791](https://github.com/Cle0726/super-pinkie/pull/791) |
| K6 界面搬进源码 | 蓝图 #798 + Mac `resume` 迁移前基线 #807 已合入；`cle-core` 侧 K6-1（`ui/k6-1-chat-resume` @ `3606ee2d`）、K6-2（`ui/k6-2-session-titles` @ `e574dd73`，PR #20 OPEN）源码迁入已启动；K6-4 尚未开分支 | Mac（mac-coord） | 2026-12-02 | [PR #798](https://github.com/Cle0726/super-pinkie/pull/798) / [PR #807](https://github.com/Cle0726/super-pinkie/pull/807)；cle-core [PR #20](https://github.com/Cle0726/cle-core/pull/20) |
| K7 DeepSeek Harness 插件兼容 | Mac 侧证据 #808 已合入；Windows #789 / #792 在途；K7-3 兼容层抽样 0/10 < 6/10 门槛，不做，待用户拍板 | Mac（mac-coord）+ Windows | 2026-12-02 | [PR #808](https://github.com/Cle0726/super-pinkie/pull/808) / [PR #789](https://github.com/Cle0726/super-pinkie/pull/789) / [PR #792](https://github.com/Cle0726/super-pinkie/pull/792) |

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
