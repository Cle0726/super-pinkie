# K1-4★ 补证：三平台上游基线分片计数

**2026-12-14 勘误：macOS 的 120 是最后一个分片的通过数，5 片共计 197 次通过。** Windows 的 14 个测试文件均通过，但其中有 17 次用例跳过。三项基线作业的成功结论不变。

原记录：[产品 `17fe08c0` 的 K1.md](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/briefs/cle-core-1120/progress/K1.md)，Git blob `dd681083ceb39265a5c2cfa344a60020680cd389`（UTF-16LE BOM、CRLF）。按原文行号定位 §4 第 70、74–76 行及「自查结果汇总」第 100 行，未改写原件。

## 2026-11-21 的同一次主线推送

内核 `main` 的 [`b1840d3e206ba561c2bfc82c882c7e9fa4d596b6`](https://github.com/Cle0726/cle-core/commit/b1840d3e206ba561c2bfc82c882c7e9fa4d596b6)，[`push` 运行 44911043306，第 1 次尝试](https://github.com/Cle0726/cle-core/actions/runs/44911043306/attempts/1)。下表只统计各作业第 10 步 `Run upstream baseline tests`。每个 Vitest `RUN` 对应一组 `Test Files` 和 `Tests` 汇总，按日志顺序列出，不含第 9 步的产物冒烟测试。

| 作业 | 分片数 | 通过文件数合计 | 各片用例通过数 | 通过合计 | 跳过合计 |
|---|---:|---:|---|---:|---:|
| [macOS](https://github.com/Cle0726/cle-core/actions/runs/44911043306/job/136866717241) | 5 | 11 | 6 + 3 + 61 + 7 + 120 | 197 | 0 |
| [Linux](https://github.com/Cle0726/cle-core/actions/runs/44911043306/job/136866717467) | 5 | 9 | 9 + 12 + 56 + 4 + 6 | 87 | 0 |
| [Windows](https://github.com/Cle0726/cle-core/actions/runs/44911043306/job/136866717442) | 8 | 14 | 13 + 4 + 41 + 13 + 59 + 21 + 6 + 26 | 183 | 17 |

Windows 第 2 片是 4 过、2 跳过，第 3 片是 41 过、15 跳过；其余 6 片无跳过。表中是各分片日志的合计值，未按文件或用例标识跨分片、跨平台去重，不能当成独立覆盖数。

本次只复核历史作业元数据和日志计数，未重跑测试、下载或核验工件。保留 [K1 首次验收](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/briefs/cle-core-1120/review/K1.md#L9) 的「返工」结论及未测项，不据此判断当前主线、C7 或发布条件。
