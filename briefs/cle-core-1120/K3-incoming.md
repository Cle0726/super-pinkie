# K3 待搬入的碧琪补丁（incoming）

K3 把 `patch/` 里改上游的补丁搬进 `cle-core` 源码。新补丁先登记在「待搬入」；搬完后移入历史记录，并补登到 [PATCH-MAP.md](PATCH-MAP.md)。

## 待搬入

**0 条**（2026-12-13 核对）。`cle-core` 的 [补丁清单](https://github.com/Cle0726/cle-core/blob/77b141c49d0966f5e6940a2e97ce159912bb58ca/pinkie-patches.json) 登记了 34 条，均可在 [同步表](https://github.com/Cle0726/cle-core/blob/77b141c49d0966f5e6940a2e97ce159912bb58ca/SYNC.md) 查到「已同步」记录。

## 已迁移：`apply-brand-text.mjs`

- [cle-core #15](https://github.com/Cle0726/cle-core/pull/15) 已将品牌文字改动搬进源码，见[同步记录](https://github.com/Cle0726/cle-core/blob/77b141c49d0966f5e6940a2e97ce159912bb58ca/SYNC.md#L16)和[清单条目](https://github.com/Cle0726/cle-core/blob/77b141c49d0966f5e6940a2e97ce159912bb58ca/pinkie-patches.json#L270-L277)。
- 碧琪侧由 [#803](https://github.com/Cle0726/super-pinkie/pull/803) 补登对照表，[#799](https://github.com/Cle0726/super-pinkie/pull/799) 核验 K3 待同步为 0。[#841](https://github.com/Cle0726/super-pinkie/pull/841) 随后删除了包括这项在内的 34 个已迁移补丁文件。

<details>
<summary>2026-11-24 原始登记（保留当时的落点和迁移计划，不计入待办）</summary>

| 补丁 | 加入时间 / PR | 改什么 | 落点 | 怎么生效 | 搬进 cle-core 时 |
|---|---|---|---|---|---|
| `patch/apply-brand-text.mjs`（标记 `pinkie-brand-text:v1`） | 11-24，`feat/k4-no-openclaw`（用户 07:55：界面上不再出现 OpenClaw） | 控制台里用户看得到的「OpenClaw」换成「C.le.」：品牌位、登录页、面包屑、工具调用报错、斜杠命令说明、助手名默认值、语音提示、设置说明、21 个语言包、`sw.js` 通知标题。不动技术名字和给模型看的内部提示。 | `dist/control-ui/assets/{index,chat-page,config-page}-*.js`；21 个语言包 `{i18n,ar,de,es,fa,fr,hi,id,it,ja-JP,ko,nl,pl,pt-BR,ru,th,tr,uk,vi,zh-CN,zh-TW}-*.js`；`sw.js` 由 `tools/ui-parity/bundle.py` 的 `brand_service_worker` 改 | 已烤进 `ui/runtime`（`bundle.py install` 两个平台都装），安装器不用跑 | 在 cle-core 的控制台界面源码和语言包里直接改文字；同时把后端给用户的约 30 条报错和提示也改掉（见 `progress/K4.md`「被 #54 / #67 / #74 占着」）。之后删掉本补丁和 ui/runtime 里复制来的语言包 |

</details>

## 2026-12-13 主线 CI 核对

- `super-pinkie` 的 [主线 CI](https://github.com/Cle0726/super-pinkie/actions/runs/49091570766) 通过，提交为 `2f64b8a8fe5d1ab6d97a8a6067550728207f7488`。
- `cle-core` 的 [C7 反向测试](https://github.com/Cle0726/cle-core/actions/runs/49046719208/job/151038087150) 通过，提交为 `77b141c49d0966f5e6940a2e97ce159912bb58ca`。该任务检出的是碧琪当时的 `main`，不能仅凭两次运行的结果认定以上两个提交已配对验证。
