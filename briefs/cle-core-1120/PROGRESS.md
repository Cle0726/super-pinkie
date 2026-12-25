# C.le. 内核接管 · 接力记录

先读 `briefs/program-1120/CONCURRENCY.md`，再读 `PLAN.md` 第九节「接手规矩」和第四节「和维护计划的关系」。

- 本文件只放总表和全局的决定。每一批的详细记录写在 `progress/<批号>.md`，最上面放接力卡（格式见 `CONCURRENCY.md` 第〇节），边做边更新、边推送。
- 总表只改自己那一行，并且只在自己这一批的 PR 里改。

| 批 | 状态 | 谁在做 | 更新日期 | 分支 / PR |
|---|---|---|---|---|
| K0 摸底 | 已合并 | Gemini-Win-9c2a（接手 Codex-Win-4d8c） | 2026-12-02 | [PR #41](https://github.com/Cle0726/super-pinkie/pull/41) |
| K1 建内核仓库 | 已合并；历史 `K1-1★` 私有态闭环：`#807`–`#817` 的 `C.le. 内核` / `windows-build` 均按清单拉取 c.5 跑绿；当前 Core 尚未切回 `PRIVATE`，待用户批准后复核（2026-12-25） | Gemini-Win-9c2a | 2026-12-02 | [PR #50](https://github.com/Cle0726/super-pinkie/pull/50) |
| K2 换成自己编译的内核 | 已合并（#54 支持两种内核）；C7★ 在 c.5 下闭环（`cle-core` run `46780360971` 含 `Super Pinkie Reverse Test (C7)` 全绿）；默认内核已切 c.5（#795）。**K2-5★ Windows 冒烟已由 #827（A3b）补齐**：CI 成功产物解包 → 隔离启动 → 六模式 6/6、聊天一轮、学习台、Metre 派活 + 打包 WebView2 截图（见 `review/K2.md` 的 W3 节） | Quick-Win-n1k2（Win）+ Gemini-Mac-k2m6（Mac）+ kx2（Win 补测） | 2026-12-03 | [PR #54](https://github.com/Cle0726/super-pinkie/pull/54) / [PR #795](https://github.com/Cle0726/super-pinkie/pull/795) / [PR #827](https://github.com/Cle0726/super-pinkie/pull/827) |
| K3 补丁搬进源码 | 已收口：`patch/` 共 37 个文件 = 36 个 `apply`（含 `apply-all` 调度器）+ 1 个 `reapply`；具体 `apply-*` 入口 35 个中 **34 条已搬进源码**（`pinkie-patches.json` 34 条、sha256 逐字匹配）、`apply-computer-v2`(#34) 不进内核，另有 `reapply-unrestricted-patch`(#21) 按设计不进内核；待同步 0，随 c.5 同步 | | 2026-12-02 | [PR #795](https://github.com/Cle0726/super-pinkie/pull/795) / [PR #799](https://github.com/Cle0726/super-pinkie/pull/799) / [PR #803](https://github.com/Cle0726/super-pinkie/pull/803) |
| K4 显示名字改为 C.le. | 已收口（#77 合并；12-01 #775 全仓最终逐条核对收口；12-04 [cle-core #67](https://github.com/Cle0726/cle-core/pull/67) 更新 `UPSTREAM.md`；12-07 [super-pinkie #874](https://github.com/Cle0726/super-pinkie/pull/874) 在 [K4 接力记录](progress/K4.md) 确认收口，[cle-core #409](https://github.com/Cle0726/cle-core/pull/409) 补记发布包实测） | ui4（P199-A 核对收口） | 2026-12-14 | [PR #77](https://github.com/Cle0726/super-pinkie/pull/77) / [PR #775](https://github.com/Cle0726/super-pinkie/pull/775) |
| K5 正式切换 | 已发切换正式版 `v2.5.55`（2026-12-16）、`v2.5.56`（2026-12-20）与 `v2.5.57`（均基于 `cle-core-v2027.1.1`）；**Windows `K5-1★/K5-2★`（`v2.5.54 ↔ eb663182 / v2027.1.1`）已于 2026-12-22 补齐通过**（6 类数据三阶段真实读出全一致、`openclaw.json` 唯一 diff `/session/reset/mode=idle`、回退 11 文件逐字节还原、C4 未碰、19/19 单测通过，见 `progress/K5-win.md`）；K5-6 残留注释与地图清理已随 `#1194` 收口，`UNIFIED-REVIEW-2.md` 预审总台账已随 `#1195` 入库；Mac `#876` 尚留 `openclaw.json` 逐 key diff 未归档缺口。`K1-1★` 仓库按用户 12-04 决定延后至全计划收尾转私有 | Mac（mac-coord）+ Windows（Codex k5win2 / Win 协调者） | 2026-12-23 | [PR #806](https://github.com/Cle0726/super-pinkie/pull/806) / [PR #811](https://github.com/Cle0726/super-pinkie/pull/811)–[PR #821](https://github.com/Cle0726/super-pinkie/pull/821) / [PR #825](https://github.com/Cle0726/super-pinkie/pull/825) / [PR #791](https://github.com/Cle0726/super-pinkie/pull/791) / [PR #837](https://github.com/Cle0726/super-pinkie/pull/837) / [PR #841](https://github.com/Cle0726/super-pinkie/pull/841) / [PR #876](https://github.com/Cle0726/super-pinkie/pull/876) / [PR #1194](https://github.com/Cle0726/super-pinkie/pull/1194) / [PR #1195](https://github.com/Cle0726/super-pinkie/pull/1195) / Release [v2.5.55](https://github.com/Cle0726/super-pinkie/releases/tag/v2.5.55)・[v2.5.56](https://github.com/Cle0726/super-pinkie/releases/tag/v2.5.56)・[v2.5.57](https://github.com/Cle0726/super-pinkie/releases/tag/v2.5.57) |
| K6 界面搬进源码 | **已验证代码切换和退役批合入、Hosted 全绿**：Core v2027.1.4/v2027.1.5 正式包；Product #1212/#1233/#1254 净删 210，剩余 110（6 保护 + 104 有阻塞保留）。完整逐块删除的 ★ 不给保留项代签；正式 Product 发布、Core 切私有、视觉审批待用户批准。 | Mac / Windows 总协调及并行执行 | 2026-12-25 | [#1212](https://github.com/Cle0726/super-pinkie/pull/1212) / [#1233](https://github.com/Cle0726/super-pinkie/pull/1233) / [#1254](https://github.com/Cle0726/super-pinkie/pull/1254)；[cle-core#1651](https://github.com/Cle0726/cle-core/pull/1651) / [cle-core#1665](https://github.com/Cle0726/cle-core/pull/1665)；[逐文件台账](progress/K6-delete-ledger.md) |
| K7 DeepSeek Harness 插件兼容 | 已收口（2026-12-21 隔离验收口径）：12-03 用户拍板只建工具类兼容层，拒绝界面、主循环、会话及模型接入类插件。技能与 MCP（含纯 MCP 仓）、原生技能卡、插件市场与接线已合入；[Track K7-D](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-7922501560) 完成全量隔离实证，详见 [K7 最终收口](progress/K7.md#k7-最终收口2026-12-21)。独立审定另记。 | Mac（mac-coord）+ Windows（kx2/kx3）+ 海风（K7-D） | 2026-12-21 | super-pinkie [#789](https://github.com/Cle0726/super-pinkie/pull/789)、[#792](https://github.com/Cle0726/super-pinkie/pull/792)、[#808](https://github.com/Cle0726/super-pinkie/pull/808)、[#829](https://github.com/Cle0726/super-pinkie/pull/829)、[#831](https://github.com/Cle0726/super-pinkie/pull/831)、[#836](https://github.com/Cle0726/super-pinkie/pull/836)、[#844](https://github.com/Cle0726/super-pinkie/pull/844)、[#941](https://github.com/Cle0726/super-pinkie/pull/941)、[#943](https://github.com/Cle0726/super-pinkie/pull/943)、[#1034](https://github.com/Cle0726/super-pinkie/pull/1034)、[#1145](https://github.com/Cle0726/super-pinkie/pull/1145)、[#1174](https://github.com/Cle0726/super-pinkie/pull/1174)、[#1175](https://github.com/Cle0726/super-pinkie/pull/1175)、[#1176](https://github.com/Cle0726/super-pinkie/pull/1176)、[#1177](https://github.com/Cle0726/super-pinkie/pull/1177)；cle-core [#68](https://github.com/Cle0726/cle-core/pull/68)、[#129](https://github.com/Cle0726/cle-core/pull/129)、[#1482](https://github.com/Cle0726/cle-core/pull/1482)、[#1558](https://github.com/Cle0726/cle-core/pull/1558)、[#1559](https://github.com/Cle0726/cle-core/pull/1559)、[#1560](https://github.com/Cle0726/cle-core/pull/1560) |
| K8 Metre 换代 / 新前台 | **代码完成；真机复测按用户 2026-12-24 决定免测（不记为通过）**。此前状态：**代码 / 契约 / 脱敏校验器 / 隔离真浏览器 T1 与生产三源跨层联测 + 深度真虫修复已全部闭环，整批待 `K8-2★` 用户真机复测**（2026-12-23）：Wave 1–3b + 真页跨层联测 `#1575` + 跨层真虫三连修 `#1576`（总谱根父动作 + Codex 0.172 协议兼容）、`#1577`（三家思考流 `agent_thinking` + ACP 文本块 + 终端/Claude `result.usage` 投影）、`#1578`（外部引擎 `failure.class` 中文报错 + Codex 嵌套计划 + ACP 审批详情）全绿含 C7 合入 `cle-core/main`（`62dab513`）；`super-pinkie/main` 已合入 `#1182`–`#1186`。两位独立非作者复核人（山茶 `#1019#7952417107` + 子代理 `13543db4`）完成第二轮只读复审，详见 `review/K8.md`。剩余硬门禁：`K8-2★` 三家真实登录态 CLI 同头复测（尤其 Claude Code）与伴随 `K8-6` 真录包校验 | Windows（kx1 / Win 协调者 / Dot）+ Mac（mac-coord）；独立复核：山茶 + 子代理 `13543db4` | 2026-12-24 | super-pinkie [#809](https://github.com/Cle0726/super-pinkie/pull/809) / [#828](https://github.com/Cle0726/super-pinkie/pull/828) / [#1182](https://github.com/Cle0726/super-pinkie/pull/1182)–[#1186](https://github.com/Cle0726/super-pinkie/pull/1186)；cle-core [#1564](https://github.com/Cle0726/cle-core/pull/1564)–[#1578](https://github.com/Cle0726/cle-core/pull/1578) |

## 2026-12-25 · K6 当前收口回执（双仓已合入，不等于所有旧文件已删）

- 冻结证据：Product [`main@faa6241246`](https://github.com/Cle0726/super-pinkie/commit/faa6241246330f0939de1379ebb2cb421e2efedf)；Core 官方 `v2027.1.5` 对应 [`9942981d8efca65f61396488fc00cd23c7ba39fe`](https://github.com/Cle0726/cle-core/commit/9942981d8efca65f61396488fc00cd23c7ba39fe)。Product `core-manifest.json` 默认 `cle`，锁 `2027.1.5`，SHA-256 `0386ddb10ea12a951c451f74ff14478a860b50ee1b57da0b7ebb15d07fd99d51`。
- 核心代码切换与已验证退役范围已合入、上述同头 Hosted 门禁绿色，净删 **210 = 180 + 9 + 21** 个非 vendor 顶层 JS/CSS；仍有 **110 = 6 保护 + 104 保留**，不把保留、仅摘 head、Draft 候选或未测记为删除。每个文件的真实状态及来源见 [K6-delete-ledger](progress/K6-delete-ledger.md)（旧历史数不再用于当前判定）。
- **用户侧正式推送仍待批准**：本轮不打 Product `v*` tag、不推用户更新；`K1-1★` Core 尚未切回 `PRIVATE`，待批准后复测私有拉包；对比度/UX 视觉基线审批 [#891](https://github.com/Cle0726/super-pinkie/pull/891)、[#1025](https://github.com/Cle0726/super-pinkie/pull/1025)、[cle-core#755](https://github.com/Cle0726/cle-core/pull/755)、[cle-core#1457](https://github.com/Cle0726/cle-core/pull/1457) 仍待明确批准，未改基线。其他批次历史验收与免测记录不被本回执代签。

历史启动回执（2026-12-03）：

| 批 | 当时状态 | 谁在做 | 更新日期 | 分支 / PR |
|---|---|---|---|---|
| K6 界面搬进源码 | 蓝图 #798 + Mac `resume` 迁移前基线 #807 + **Windows `resume` 迁移前行为基线 #830（A5）** 均已合入；`cle-core` 侧 K6-1（`ui/k6-1-chat-resume` @ `3606ee2d`）、K6-2（`ui/k6-2-session-titles` @ `e574dd73`，PR #20 OPEN）源码迁入已启动；K6-4 尚未开分支 | Mac（mac-coord）+ Windows（kx3） | 2026-12-03 | [PR #798](https://github.com/Cle0726/super-pinkie/pull/798) / [PR #807](https://github.com/Cle0726/super-pinkie/pull/807) / [PR #830](https://github.com/Cle0726/super-pinkie/pull/830)；cle-core [PR #20](https://github.com/Cle0726/cle-core/pull/20) |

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
- 2026-12-24：用户决定 K8 不做真机测试（原话「不用真机测试」），`K8-2★` 和随它的真录包校验记为免测，不记为通过（见 `review/K8.md`）。

## 执行者的决定

（计划没有写到、由执行者自己决定的细节，写在这里：日期、决定、理由。）
