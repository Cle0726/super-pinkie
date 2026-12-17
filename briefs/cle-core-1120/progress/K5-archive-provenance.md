# K5 · #791 Windows 历史归档追溯

[2026-12-14 · A8 核对](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7690579896)｜[原隔离实测](https://github.com/Cle0726/super-pinkie/blob/5131bcab96ba3e7c8d63a636c75da656107ac92e/briefs/cle-core-1120/progress/K5-win.md)

**#791 用 c.5 做了隔离升级与回退。c.4 只是预演。** 两次构建的产品版本都为 `2.5.54`，Actions 归档也都叫 `super-pinkie-windows`。核对时要区分以下三种文件，不能用名称或版本号代替摘要。

## 1. Windows 正式旧包：升级起点和回退目标

[产品 Release v2.5.54](https://api.github.com/repos/Cle0726/super-pinkie/releases/tags/v2.5.54) 对应提交 `ca183547e6ba8b223cf89b6df1b8bc28289e1f8b`。资产 `778625217` 是 `super-pinkie-windows-2.5.54-portable.zip`，SHA-256 为 `89f68cd9eadbf1cd8674e3759df74a42435f74e7645e63906fcd43004ec779c9`。这是 portable ZIP 本身的摘要，不是同名校验文本的摘要。

## 2. Windows CI 外层 ZIP：按来源运行辨认

| 用途 | 产品 main 提交与 CI | 归档 ID · SHA-256 | GitHub 标注到期时间（UTC） |
|---|---|---|---|
| c.4 预演 | `258ca088afa024c760f29c377453cc3b62bc78a4` · [46768598713](https://github.com/Cle0726/super-pinkie/actions/runs/46768598713) 取消 | [15551973822](https://api.github.com/repos/Cle0726/super-pinkie/actions/runs/46768598713/artifacts) · `9c703c45cc6a670a8ea04aabea1ab4a8c497e5a75e218ed635eb5c54c7db297c` | `2027-03-01T23:19:13Z` |
| c.5 隔离实测 | `e3dcbbf31e031b2b059beffae5c4cb48c3644ba6` · [47130592668](https://github.com/Cle0726/super-pinkie/actions/runs/47130592668) 5/5 通过 | [15739122867](https://api.github.com/repos/Cle0726/super-pinkie/actions/runs/47130592668/artifacts) · `5d036c83457f03ade8f633b688430f6a28a5d0e4cf4e8e3fbc3c5d9688a137a3` | `2027-03-03T14:46:42Z` |

c.4 的 [Windows 构建](https://github.com/Cle0726/super-pinkie/actions/runs/46768598713/job/143089407796) 成功，但 [C.le. 内核作业](https://github.com/Cle0726/super-pinkie/actions/runs/46768598713/job/143078099187) 取消。原实测只从运行时清单读到 c.4，不能补作 `build-info.json` 的内核字段。c.5 的来源提交已包含 [#825](https://github.com/Cle0726/super-pinkie/pull/825)，原实测记录了 `core=cle`、`coreVersion` 和 `coreSha256`。

## 3. 内核输入：产品清单与 cle-core Release 的 tgz

以下是对应产品提交为 Windows 构建指定的内核输入，不是 Windows 安装包。两份清单的 `cle.sha256` 分别与对应 Release 资产的 `digest` 一致。

| 产品清单 | 内核标签对应提交 | 内核资产 ID · 文件名 | SHA-256 |
|---|---|---|---|
| [c.4](https://github.com/Cle0726/super-pinkie/blob/258ca088afa024c760f29c377453cc3b62bc78a4/core-manifest.json) | `409538592954029782ed15a7748bbf8a015e8385` | [818615776](https://api.github.com/repos/Cle0726/cle-core/releases/tags/cle-core-v2026.7.1-2-c.4) · `cle-core-v2026.7.1-2-c.4.tgz` | `638814fedd23b4bbabf4210a4cd2cf62c61dc692aeae0e26627b3f17a43c57a8` |
| [c.5](https://github.com/Cle0726/super-pinkie/blob/e3dcbbf31e031b2b059beffae5c4cb48c3644ba6/core-manifest.json) | `5d2115a0950a1b2ec1487a726de548bca86c8a33` | [820015141](https://api.github.com/repos/Cle0726/cle-core/releases/tags/cle-core-v2026.7.1-2-c.5) · `cle-core-v2026.7.1-2-c.5.tgz` | `5b628a1604e870202e01b3e3383ad976c0c5b39afe40656bfaf584b42f1f9b79` |

## 证据边界

- [#791](https://github.com/Cle0726/super-pinkie/pull/791) 的 PR 头 `229664f8de0398bd3907bd87d3c33201bde6a1c9` 上 [CI](https://github.com/Cle0726/super-pinkie/actions/runs/47144989495) 和 [Code health](https://github.com/Cle0726/super-pinkie/actions/runs/47144989649) 共 6 项通过。合入提交 `5131bcab96ba3e7c8d63a636c75da656107ac92e` 上的 [CI](https://github.com/Cle0726/super-pinkie/actions/runs/47151897160) 和 [Code health](https://github.com/Cle0726/super-pinkie/actions/runs/47151897142) 均取消。两者都不是取包运行。
- 本次只核对 GitHub 元数据、固定提交清单和原实测记录，未下载、安装或重新计算包摘要。两份 Actions 归档核对时均为 `expired=false`。表中时间是当时的 `expires_at`，不保证持续可取；过期或删除后，只凭本表不能重验原包。重建包不能沿用旧包实测结论。
- 以上只追溯 Windows 历史样本，不代签 Mac、真实安装器或当前 C7，不替代 [#939](https://github.com/Cle0726/super-pinkie/pull/939) 或后续候选的同包验收，不授权分发、打标签或发布。
