# K8-0：T3 Code 官方发布包许可清单核验

## 接力卡（最后更新：2026-12-13 15:33 PST，Codex-Win-t3a7 @ Windows）

- 状态：进行中；只认领官方发布包许可信息的静态核验，不代表 K8-0 整体通过。
- 分支和 PR：`codex/k8-0-t3-release-license`，[草稿 PR #952](https://github.com/Cle0726/super-pinkie/pull/952)。认领：[共用待办 #805](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7682601860)。
- 已完成：确认本批从 `super-pinkie/main@2f64b8a8fe5d1ab6d97a8a6067550728207f7488` 建立独立工作区；检查 39 个开放 PR 的文件清单及 #805 最新留言，#865 的 178 个文件另按 REST 分页核对。未发现该证据文件的其他认领；#870 正修改 `T3-MAP.md`，本批不碰该文件。`services/mode-architecture/engines.mjs:19,27-30` 当前选用 `v0.1.11` 的平台专属 CLI 资产，后续必须区分 CLI 包和桌面 App 包。
- 正在做：草稿 PR 已创建；重查 40 个开放 PR 与 #805 留言未见重复认领。尚未下载或检查发布包。
- 下一步：草稿认领无冲突后，获取 T3 Code 官方 `v0.1.11` 与 `v0.1.13` 的发布元数据和对应 `SHA256SUMS`；按实际资产大小与空间选择下载，先验证官方校验值，再只列目录并只读与许可相关的文件。若目标文件不在所下载的资产中，不推断其存在或补写为通过。
- 没推送的东西：无（以本提交为准）。
- 环境：工作区 `C:\Users\34786\.codex\worktrees\k8-0-t3-release-license\super-pinkie`；计划使用同一任务目录下的独立临时目录 `C:\Users\34786\.codex\worktrees\k8-0-t3-release-license\pinkie-k8-0-exec-t3a7`；不用测试端口；当前无本批后台进程。工作区附件工具当前不可用。
- 正在跑的长操作：无。开始预计超过 5 分钟的下载前，先更新本卡、推送并记录命令和结果路径。
- 踩过的坑：`gh pr view --json files` 对 #865 只返回 100 条，不能当作全量；已用 `gh api repos/Cle0726/super-pinkie/pulls/865/files?per_page=100 --paginate` 核到 178 条。尝试创建 `C:\tmp\pinkie-k8-0-license-t3a7` 被拒绝访问，未创建文件；不提权，改用本任务专属目录。
- 待用户决定：无。本批不执行或安装第三方程序、不登录账户、不访问正式数据和网关、不发布，不替法律审查作裁定。

## 范围与未完成项

- 依据：[`T3-LICENSES.md` §1.1](../T3-LICENSES.md) 和 [`T3-PORT-PLAN.md`](../T3-PORT-PLAN.md) 将两个官方版本的发布包许可清单列为尚未实际读取的事项。
- 拟核：两个版本分别对应的官方发布资产、发布方公布的 SHA-256、归档实际包含的许可清单和适用范围；保留无法核对的部分。
- 明确不覆盖：三家真实外部智能体的运行、认证与事件流；本批结果不能单独证明 K8-0 实跑或 K8-2 真实引擎验收通过。
