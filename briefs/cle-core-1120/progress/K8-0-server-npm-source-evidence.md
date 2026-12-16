# K8-0 · 服务端 156 项依赖的原始 npm 证据

**156 个来源均已定位，原包核对完成 153 个。** [附录 A](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/briefs/cle-core-1120/T3-LICENSES.md#L148-L182) 的 156 项在固定源码的服务端生产依赖图里都可达，npm 版本元数据的完整性值全部与锁文件相符。其中 92 份归档找到了符合下述文件名规则的独立声明，61 份枚举完成但没找到；另有 3 份超限，只核到元数据。这个结果不改变历史验收结论，也不等于核准分发。

[认领 A7a / S2 / L106](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7690592210) · 2026-12-14 · Dot-CL2-5422 / Astra-Evidence。仅查 [T3 源码 `1cb7c46e` 的锁文件](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/pnpm-lock.yaml)、同提交的补丁与 npm 原包。与 [#952 的 T3 发布包](https://github.com/Cle0726/super-pinkie/pull/952) 和 [#971 的前端依赖](https://github.com/Cle0726/super-pinkie/pull/971) 范围不同。

| 锁中类别 | 规格 | 原包完整性通过 | 找到独立文件 | 已枚举但未见 | 未核原包 |
|---|---:|---:|---:|---:|---:|
| 未设平台约束 | 105 | 105 | 90 | 15 | 0 |
| 指定 os / cpu / libc | 51 | 48 | 2 | 46 | 3 |
| 共计 | 156 | 153 | 92 | 61 | 3 |

## 先核依赖图：317 与旧表 314 的差额

锁文件包含两份 YAML 文档。取包含 [`apps/server`](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/pnpm-lock.yaml#L892-L920) 的那一份，沿 `dependencies` 与 `optionalDependencies` 遍历，不额外加入开发依赖或按本机平台过滤。`link:` 相对发起引用的工作区解析；先用完整快照键追踪子边，再去掉括号内的补丁和 peer 后缀，按实际名称、版本去重。队列遍历与反复扩展到集合不再变化，均得到 25 个工作区（含起点）、317 个外部快照、317 个唯一来源规格。

- [原锁的别名覆盖](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/pnpm-lock.yaml#L367) 把 `micromark-extension-math` 指向 `micromark-extension-llm-math@3.1.0`。从 [`apps/server`](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/pnpm-lock.yaml#L918-L920) 经 [`packages/provider-acp`](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/pnpm-lock.yaml#L1755-L1757)、[`packages/shared`](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/pnpm-lock.yaml#L2251-L2253) 和 [`remark-math`](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/pnpm-lock.yaml#L23029-L23035) 可到这个实际快照，不应把别名另计一个包。
- [该快照](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/pnpm-lock.yaml#L21592-L21600) 还引入 `@types/katex@0.16.8` 与 `katex@0.16.47`，后者又引入 [`commander@8.3.0`](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/pnpm-lock.yaml#L20892-L20894)。**仅作合成对照**：保留别名目标、停止展开它的子边，两种遍历均从 317 变为 314，恰好少这三项。
- 这是一种能重现三项差额的假设，不能倒推 11 月统计必定用了这种算法。三项均不在原附录 A 内。本次只核原附录的 156 项，不将另外 161 项算作已核或未核，也不沿用历史分母计算覆盖率。

## 证据边界与复核方法

1. 输入为 [固定提交的 `pnpm-lock.yaml`](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/pnpm-lock.yaml)，原始 SHA-256 为 `64bd3614f1895f943d6946f7f89eb0d3deb092867de282099825fc68aa8d3ab5`。展开附录 A 的花括号，按上面的别名换成实际来源名；156 项均唯一且有 `packages[名称@版本].resolution.integrity`。
2. 从 `https://registry.npmjs.org/<名称>/<版本>` 读取指定版本元数据（作用域名中的斜线可写成 `%2f`），核对名称、版本及 `dist.integrity`。按 `dist.tarball` 读取对应 npm 原包；以压缩原字节计算 `sha512-` 加 Base64 摘要，对比锁文件和元数据，并校对 `dist.shasum`。只对全部匹配的原包做下表的归档统计。
3. 在内存中流式枚举归档，按唯一顶层目录识别包清单，不假定顶层总叫 `package`。核对清单的名称、版本、`license` 与元数据。按不区分大小写的文件名模式 `(licen[sc]es?|notices?|copying|copyright)(?:[-_.][a-z0-9_-]+)*(?:[.]txt|[.]md|[.]rst|[.]html?)?` 全匹配，排除扩展名 `js/map/ts/json/svg/png/woff/wasm/dll/exe`，区分根目录和内嵌目录。仅记录文件名、字节数及原文哈希，不把 README、网页或元数据字段当成单独许可文件。
4. 默认每个原包限 8 MiB 压缩字节、32 MiB 声明及枚举大小、8,000 个成员；仅对计划点名的 `effect@4.1.6` 单独复核，限 16 / 64 MiB。常规补丁限 2 MiB；`@cursor/sdk` 补丁单独限 18 MiB、只流式计算哈希。没有安装、执行包、应用补丁或运行构建，不接入账号或网关。
5. 表中 SHA-256 的 12 位前缀只作定位，完整校验用锁内 SHA-512。复算汇总指纹：按实际规格进行 ASCII 升序排列，每项一行 `规格<TAB>锁中 SRI<TAB>原包 SHA-256 或 -<TAB>补丁 SHA-256 或 -<TAB>npm license`；紧随其后按完整路径升序为每份命中文件写 `含顶层目录的路径<TAB>十进制字节数<TAB>文件 SHA-256`。SRI 保留锁内原值，SHA-256 用小写十六进制；按 UTF-8 编码，每行用 LF 结尾，包含最后一行。结果：`bd2884ab5aed2de88e08caa95f21b5fbe5cef95cea6d2909ce2484c517b72a4d`。

153 个已核原包合计 108,784,559 个压缩字节，共枚举 14,321 个成员，命中 104 份文件（57 种不同的 SHA-256）。存在文件不说明它涵盖全部代码，未见也不说明没有许可；也没有查验发布标签或最终构建产物。

## 未核原包（仍已核元数据）

| 规格 | npm 声明展开字节数 | 原因 |
|---|---:|---|
| `@transcribe-cpp/linux-arm64-cpu-vulkan@0.4.1` | 54980600 | 声明展开大小超过 32 MiB |
| `@transcribe-cpp/linux-x64-cpu-vulkan@0.4.1` | 66597314 | 声明展开大小超过 32 MiB |
| `@transcribe-cpp/win32-x64-cpu-vulkan@0.4.1` | 56239281 | 声明展开大小超过 32 MiB |

## 补丁和容易混淆的文件

[工作区声明](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/pnpm-workspace.yaml) 给出了补丁路径。以下 11 份补丁的 SHA-256 均与 [锁中的记录](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/pnpm-lock.yaml#L395-L438) 及相应的 `patch_hash` 一致。原包指纹不代表补丁应用后的文件。

| 规格 | 固定提交的补丁 | 原始字节数 | SHA-256 |
|---|---|---:|---|
| `@cursor/sdk@1.5.0` | [原文](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/patches/@cursor__sdk@1.5.0.patch) | 17513976 | `7fe8889d7916196c56006cf15a39abba4099feb2c567b4030b82a09364cee500` |
| `@effect/platform-node-shared@4.1.6` | [原文](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/patches/@effect__platform-node-shared@4.1.6.patch) | 6315 | `f6aef893f2212c4eaa4fe97f84cead4d6ef7ba1651be51dfe28506578eb970ed` |
| `@ff-labs/fff-node@0.11.0` | [原文](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/patches/@ff-labs__fff-node@0.11.0.patch) | 24590 | `93f62a76399b435a76588b2bef237db0a1e85880c1ac0d0759c416e9cc579252` |
| `@generaltranslation/format@0.1.9` | [原文](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/patches/@generaltranslation__format@0.1.9.patch) | 4272 | `5712dc73770a30134376f9ef883e1a2e1814f007f95532725ba5ecc7b7812db3` |
| `@muse-code/sdk@1.4.6` | [原文](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/patches/@muse-code__sdk@1.4.6.patch) | 2634 | `7b495b607fc5d76b444c7c4d58821e839726a30e6f3c53564f0d59f2d5b42101` |
| `effect@4.1.6` | [原文](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/patches/effect@4.1.6.patch) | 164844 | `c13237f64561426c002130285a9832acc5bb6ab42fd81e020b306429757ddda1` |
| `gt-i18n@1.0.40` | [原文](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/patches/gt-i18n@1.0.40.patch) | 4143 | `5126b6d63c869104ca0c002d982627211d0c6d246eb648e1e020227020c2343c` |
| `mdast-util-math@3.0.0` | [原文](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/patches/mdast-util-math@3.0.0.patch) | 527 | `afe6b2c89e1eaddfd3c90cf2723f12c9a17d513e65beff51653781486013251c` |
| `micromark-extension-gfm-table@2.1.1` | [原文](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/patches/micromark-extension-gfm-table@2.1.1.patch) | 4322 | `9ad23a530e45d9f83cba1da8654fe16d5af8b59d5c73d5c7a7c91fd25b9be1d8` |
| `micromark-extension-llm-math@3.1.0` | [原文](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/patches/micromark-extension-llm-math@3.1.0.patch) | 12343 | `6c191d17ea797a4ac6cc88b901041c5e6c5d4c4e508102a033e3f14e95bd2add` |
| `node-pty@1.2.0-beta.15` | [原文](https://github.com/pingdotgg/t3code/blob/1cb7c46eac3a2914d613641f4b98c4669bef36b9/patches/node-pty@1.2.0-beta.15.patch) | 4466 | `ff8117509663fe1d5a07ef2648c324e80a9349b7d90401a00a591702615b8b30` |

- `@anthropic-ai/claude-agent-sdk@0.3.321` 的字段指向 README，另有 147 字节的 `LICENSE.md`；本次仅登记后者，未据此推断 README 中的条款。`@cursor/sdk@1.5.0` 的字段指向 `LICENSE.md`，这个文件有 145 字节。两项均未对外部条款作判断。
- `koffi@3.3.6` 的根文件与 `vendor/` 下的两份文件分别列出；`playwright-core@1.64.1` 的 NOTICE 与 LICENSE 分开计入文件指纹，但每个规格只计一次。
- `@types/node@24.12.4` 的归档顶层是 `node v24.12`，`@types/hast` 和 `@types/ws` 的顶层分别是 `hast`、`ws`。只搜 `package/LICENSE` 会漏掉这些文件。

## 分项索引

以下按锁文件是否指定平台分组。标签照录 npm 元数据，不作许可判断；“未见”指枚举完成但没找到符合规则的独立文件，“未核”才表示没有完成原包核验。

### 未设平台约束（105 项）

| 实际来源规格 | npm 的 license 字段 | 原包 SHA-256 前缀 | 档内相对路径、字节数 / SHA-256 前缀 |
|---|---|---|---|
| `@anthropic-ai/claude-agent-sdk@0.3.321` | `SEE LICENSE IN README.md` | `c8685dc9fbe2` | `LICENSE.md` 147 B / `8ce94b9478bb` |
| `@anthropic-ai/sdk@0.93.0` | `MIT` | `bf747fe9ab59` | `LICENSE` 1056 B / `8bf96984ff8b` |
| `@bufbuild/protobuf@1.10.0` | `(Apache-2.0 AND BSD-3-Clause)` | `2219bc26e399` | 未见 |
| `@connectrpc/connect-web@1.7.0` | `Apache-2.0` | `8c3fe6386c92` | 未见 |
| `@connectrpc/connect@1.7.0` | `Apache-2.0` | `cdcd4386d3f4` | 未见 |
| `@cursor/sdk@1.5.0` | `SEE LICENSE IN LICENSE.md` | `c4e57d8a830d` | `LICENSE.md` 145 B / `8d17330e28e3` |
| `@effect/platform-node-shared@4.1.6` | `MIT` | `5ff401f0a4b7` | `LICENSE` 1083 B / `774c3bc5924a` |
| `@effect/platform-node@4.1.6` | `MIT` | `1abd4afb5acb` | `LICENSE` 1083 B / `774c3bc5924a` |
| `@generaltranslation/api@0.5.6` | `MIT` | `ea09b27e24f8` | `LICENSE.md` 1078 B / `195877773a5f` |
| `@generaltranslation/format@0.1.9` | `MIT` | `d17a53056d9c` | `LICENSE.md` 1078 B / `99d19f51f047` |
| `@generaltranslation/icu@0.1.2` | `MIT` | `d31a5ba43a24` | `LICENSE.md` 1078 B / `99d19f51f047` |
| `@hono/node-server@2.1.6` | `MIT` | `40f12405cff0` | `LICENSE` 1101 B / `6895190430d8` |
| `@modelcontextprotocol/sdk@1.32.2` | `MIT` | `b8d52553a4b7` | `LICENSE` 1071 B / `5e13dbbc1d12` |
| `@muse-code/sdk@1.4.6` | `MIT` | `ce8d6546385a` | `LICENSE` 1088 B / `da6d3703ed11` |
| `@noble/curves@1.9.1` | `MIT` | `182bea650051` | `LICENSE` 1109 B / `4f221aee6e07` |
| `@noble/hashes@1.8.0` | `MIT` | `e8a765d92c04` | `LICENSE` 1109 B / `4f221aee6e07` |
| `@noble/hashes@2.4.0` | `MIT` | `e1946149b780` | `LICENSE` 1109 B / `4f221aee6e07` |
| `@opencode-ai/sdk@1.15.13` | `MIT` | `80d23b778962` | 未见 |
| `@opencode/client@2.0.28` | `MIT` | `6587cabdd6dd` | 未见 |
| `@opencode/protocol@2.0.28` | `MIT` | `b3ecedcb28c1` | 未见 |
| `@opencode/schema@2.0.28` | `MIT` | `481e224a2476` | 未见 |
| `@redis/bloom@6.2.1` | `MIT` | `968a5d344c73` | 未见 |
| `@redis/client@6.2.1` | `MIT` | `7cefb34ec833` | 未见 |
| `@redis/json@6.2.1` | `MIT` | `9c30c4ab68b2` | 未见 |
| `@redis/search@6.2.1` | `MIT` | `3e532d7caa94` | 未见 |
| `@redis/time-series@6.2.1` | `MIT` | `c402c6675f63` | 未见 |
| `@statsig/client-core@3.31.0` | `ISC` | `7b598abbc7b1` | 未见 |
| `@statsig/js-client@3.31.0` | `ISC` | `21d69db8b144` | `LICENSE` 750 B / `27cc00620b2a` |
| `@types/hast@3.0.5` | `MIT` | `a9b9ae07cbef` | `LICENSE` 1141 B / `c2cfccb812fe` |
| `@types/node@24.12.4` | `MIT` | `c8f54afc8675` | `LICENSE` 1141 B / `c2cfccb812fe` |
| `@types/ws@8.18.2` | `MIT` | `9d774304de53` | `LICENSE` 1141 B / `c2cfccb812fe` |
| `@ungap/structured-clone@1.3.1` | `ISC` | `76133d7e0648` | `LICENSE` 765 B / `dc6d4961d8b6` |
| `body-parser@2.4.0` | `MIT` | `3f6e22dc9710` | `LICENSE` 1172 B / `23d466b1b134` |
| `bufferutil@4.1.0` | `MIT` | `19af59780887` | `LICENSE` 1183 B / `2b29dcfe0d64` |
| `cluster-key-slot@1.1.2` | `Apache-2.0` | `da9712482043` | `LICENSE` 595 B / `0ea1dc735df3` |
| `content-type@2.1.0` | `MIT` | `47a08ee5ddf8` | `LICENSE` 1089 B / `257aed989141` |
| `diff@8.0.3` | `BSD-3-Clause` | `0e13ca2ab510` | `LICENSE` 1546 B / `eda81a415869` |
| `effect@4.1.6` | `MIT` | `268a9117ef16` | `LICENSE` 1083 B / `774c3bc5924a` |
| `entities@6.0.1` | `BSD-2-Clause` | `a4de957ab085` | `LICENSE` 1260 B / `cb992345949c` |
| `escape-string-regexp@5.0.0` | `MIT` | `c8b662afe8aa` | `license` 1117 B / `5c932d88256b` |
| `express-rate-limit@8.7.3` | `MIT` | `c5edb30ebda0` | `license` 1077 B / `a752c164b458` |
| `fast-uri@3.1.9` | `BSD-3-Clause` | `4f5a67f7b611` | `LICENSE` 1813 B / `b010b0dfdfdb` |
| `ffi-rs@1.3.2` | `MIT` | `291129e5feed` | `LICENSE` 1067 B / `f5fda1098033` |
| `generaltranslation@9.5.9` | `MIT` | `5a63df2ede29` | `LICENSE.md` 1078 B / `99d19f51f047` |
| `gt-i18n@1.0.40` | `MIT` | `54003fed60af` | `LICENSE.md` 1078 B / `99d19f51f047` |
| `hast-util-from-parse5@8.0.3` | `MIT` | `085c56c1024d` | `license` 1094 B / `dd1081884a92` |
| `hast-util-parse-selector@4.0.0` | `MIT` | `df79b69d2c5a` | `license` 1099 B / `ca4662cb5d1b` |
| `hast-util-raw@9.1.0` | `MIT` | `66ceb7540108` | `license` 1094 B / `dd1081884a92` |
| `hast-util-sanitize@5.0.2` | `MIT` | `517144c05a2f` | `license` 1094 B / `dd1081884a92` |
| `hast-util-to-parse5@8.0.1` | `MIT` | `c1c99f978faf` | `license` 1094 B / `dd1081884a92` |
| `hastscript@9.0.1` | `MIT` | `1712fdcc26cd` | `license` 1094 B / `dd1081884a92` |
| `hono@4.13.17` | `MIT` | `3a3d1ee77935` | `LICENSE` 1101 B / `a6ab98e5c77b` |
| `iconv-lite@0.7.3` | `MIT` | `40789b7733e2` | `LICENSE` 1064 B / `ac779f7314c7` |
| `ip-address@10.7.6` | `MIT` | `d593a65a5ffa` | `LICENSE` 1061 B / `f8d791359a50` |
| `jose@6.2.2` | `MIT` | `aa201ad5952c` | `LICENSE.md` 1079 B / `8078b0829d6c` |
| `koffi@3.3.6` | `MIT` | `8ee0f4bcf3dc` | `LICENSE.txt` 1117 B / `22bcbbbacd73`<br>`vendor/node-addon-api/LICENSE.md` 1150 B / `89024017b88a`<br>`vendor/node-api-headers/LICENSE` 1064 B / `a553508f5160` |
| `markdown-table@3.0.4` | `MIT` | `14e8b7c711b0` | `license` 1094 B / `dd1081884a92` |
| `mdast-util-directive@3.1.0` | `MIT` | `2147c221d825` | `license` 1094 B / `dd1081884a92` |
| `mdast-util-find-and-replace@3.0.2` | `MIT` | `6b7f6538b527` | `license` 1094 B / `dd1081884a92` |
| `mdast-util-gfm-autolink-literal@2.0.1` | `MIT` | `5860bd6db7eb` | `license` 1099 B / `536804b3adbf` |
| `mdast-util-gfm-footnote@2.1.0` | `MIT` | `d4d26b4257e5` | `license` 1094 B / `dd1081884a92` |
| `mdast-util-gfm-strikethrough@2.0.0` | `MIT` | `690ed3ca5349` | `license` 1099 B / `536804b3adbf` |
| `mdast-util-gfm-table@2.0.0` | `MIT` | `c1d7b61db521` | `license` 1099 B / `536804b3adbf` |
| `mdast-util-gfm-task-list-item@2.0.0` | `MIT` | `3ca34f460131` | `license` 1099 B / `536804b3adbf` |
| `mdast-util-gfm@3.1.0` | `MIT` | `96204c6cdf25` | `license` 1094 B / `dd1081884a92` |
| `mdast-util-math@3.0.0` | `MIT` | `4de30d5fa238` | `license` 1099 B / `536804b3adbf` |
| `mdast-util-newline-to-break@2.0.0` | `MIT` | `1b6027e3c8ac` | `license` 1099 B / `d8fc337aaf98` |
| `micromark-extension-directive@4.0.0` | `MIT` | `064cc0625b2e` | `license` 1094 B / `dd1081884a92` |
| `micromark-extension-gfm-autolink-literal@2.1.0` | `MIT` | `c26bf2024d07` | `license` 1099 B / `536804b3adbf` |
| `micromark-extension-gfm-footnote@2.1.0` | `MIT` | `a1b9858641ef` | `license` 1099 B / `807a88522a85` |
| `micromark-extension-gfm-strikethrough@2.1.0` | `MIT` | `e3d9e7b8ee5d` | `license` 1099 B / `536804b3adbf` |
| `micromark-extension-gfm-table@2.1.1` | `MIT` | `61cb7bebe080` | `license` 1094 B / `dd1081884a92` |
| `micromark-extension-gfm-tagfilter@2.0.0` | `MIT` | `576e1be7c054` | `license` 1099 B / `536804b3adbf` |
| `micromark-extension-gfm-task-list-item@2.1.0` | `MIT` | `2af93a84aca7` | `license` 1099 B / `536804b3adbf` |
| `micromark-extension-gfm@3.0.0` | `MIT` | `35f3336120e3` | `license` 1099 B / `536804b3adbf` |
| `micromark-extension-llm-math@3.1.0` | `MIT` | `04ddd712c9e5` | `license` 1099 B / `536804b3adbf` |
| `node-addon-api@7.1.1` | `MIT` | `b10455d15a97` | `LICENSE.md` 1150 B / `89024017b88a` |
| `node-pty@1.2.0-beta.15` | `MIT` | `114ac80c3fe0` | `LICENSE` 3326 B / `a3d60eaf32d2` |
| `parse5@7.3.0` | `MIT` | `9316ca7af41d` | `LICENSE` 1109 B / `8c535800331e` |
| `path-to-regexp@8.4.2` | `MIT` | `e8712a9c53b0` | `LICENSE` 1103 B / `4eeb3271453a` |
| `pend@1.2.0` | `MIT` | `a12f279b25a9` | `LICENSE` 1082 B / `7e64acffcb0d` |
| `playwright-core@1.64.1` | `Apache-2.0` | `3af03703c967` | `LICENSE` 11601 B / `45873d00a0dd`<br>`NOTICE` 254 B / `6d602191187b` |
| `proxy-addr@2.0.8` | `MIT` | `ffcc8055b78b` | `LICENSE` 1094 B / `a7996721249a` |
| `qs@6.17.1` | `BSD-3-Clause` | `b7405805e205` | `LICENSE.md` 1600 B / `e7dc37bf662d` |
| `range-parser@1.2.1` | `MIT` | `905266e26625` | `LICENSE` 1178 B / `f655e6291356` |
| `redis@6.2.1` | `MIT` | `e2fc48c6b18b` | 未见 |
| `rehype-raw@7.0.0` | `MIT` | `59f9d5a4ae98` | `license` 1099 B / `ca4662cb5d1b` |
| `rehype-sanitize@6.0.0` | `MIT` | `09fb2b59a696` | `license` 1099 B / `ca4662cb5d1b` |
| `remark-breaks@4.0.0` | `MIT` | `bccf6161a50e` | `license` 1099 B / `d8fc337aaf98` |
| `remark-gfm@4.0.1` | `MIT` | `a5c7441a02eb` | `license` 1094 B / `dd1081884a92` |
| `remark-math@6.0.0` | `MIT` | `33d1b07c723a` | 未见 |
| `remark-stringify@11.0.0` | `MIT` | `b2190b6baf1b` | `license` 1099 B / `413654b0a78b` |
| `stream-chain@4.2.5` | `BSD-3-Clause` | `c92db896b19c` | `LICENSE` 1465 B / `acef859fc5d5` |
| `stream-json@3.7.0` | `BSD-3-Clause` | `18cd76792ead` | `LICENSE` 1465 B / `acef859fc5d5` |
| `supports-color@8.1.1` | `MIT` | `ea69d9b5801e` | `license` 1117 B / `5c932d88256b` |
| `transcribe-cpp@0.4.1` | `MIT` | `4167ef02c764` | `LICENSE` 1083 B / `86a53633b56f` |
| `undici-types@7.16.0` | `MIT` | `53b5e2fa12a4` | `LICENSE` 1090 B / `a6db8096b270` |
| `undici@8.12.4` | `MIT` | `26058cdb2174` | `LICENSE` 1090 B / `a6db8096b270`<br>`lib/milo/LICENSE.md` 788 B / `ca5cc852fbcb`<br>`lib/web/fetch/LICENSE` 1071 B / `a21d6c8d3fc6` |
| `unist-util-remove-position@5.0.0` | `MIT` | `75c0ac5d1c2f` | `license` 1099 B / `ca4662cb5d1b` |
| `utf-8-validate@6.0.6` | `MIT` | `f65e05feb117` | `LICENSE` 2522 B / `d7ce0f3a5cea`<br>`deps/is_utf8/LICENSE-MIT` 1059 B / `881882520076` |
| `vfile-location@5.0.3` | `MIT` | `8b8cf426e263` | `license` 1099 B / `ca4662cb5d1b` |
| `web-namespaces@2.0.1` | `MIT` | `df250d9dc733` | `license` 1099 B / `ca4662cb5d1b` |
| `ws@8.22.0` | `MIT` | `ca9b3798b2e1` | `LICENSE` 1183 B / `2b29dcfe0d64` |
| `yauzl@3.4.0` | `MIT` | `ec962fa3205d` | `LICENSE` 1077 B / `b303783d5eb7` |
| `zod@4.6.7` | `MIT` | `84efd155bed9` | `LICENSE` 1072 B / `3f1189b28e38` |

### 有平台约束（51 项）

| 实际来源规格 | npm 的 license 字段 | 原包 SHA-256 前缀 | 档内相对路径、字节数 / SHA-256 前缀 |
|---|---|---|---|
| `@cursor/sdk-darwin-arm64@1.5.0` | `SEE LICENSE IN LICENSE.md` | `3677c47e3ab8` | 未见 |
| `@cursor/sdk-darwin-x64@1.5.0` | `SEE LICENSE IN LICENSE.md` | `52029aa28e46` | 未见 |
| `@cursor/sdk-linux-arm64@1.5.0` | `SEE LICENSE IN LICENSE.md` | `52dc54b2d2a1` | 未见 |
| `@cursor/sdk-linux-x64@1.5.0` | `SEE LICENSE IN LICENSE.md` | `b8d8093f9e0e` | 未见 |
| `@cursor/sdk-win32-x64@1.5.0` | `SEE LICENSE IN LICENSE.md` | `aa0cf13df67c` | 未见 |
| `@ff-labs/fff-bin-android-arm64@0.11.0` | `MIT` | `a291a574b4b3` | 未见 |
| `@ff-labs/fff-bin-darwin-arm64@0.11.0` | `MIT` | `05047f3b1504` | 未见 |
| `@ff-labs/fff-bin-darwin-x64@0.11.0` | `MIT` | `4c982e7e7af3` | 未见 |
| `@ff-labs/fff-bin-linux-arm64-gnu@0.11.0` | `MIT` | `702bd8fe5d86` | 未见 |
| `@ff-labs/fff-bin-linux-arm64-musl@0.11.0` | `MIT` | `919a34a3b1f6` | 未见 |
| `@ff-labs/fff-bin-linux-x64-gnu@0.11.0` | `MIT` | `36c5f09b7e31` | 未见 |
| `@ff-labs/fff-bin-linux-x64-musl@0.11.0` | `MIT` | `0a936aece680` | 未见 |
| `@ff-labs/fff-bin-win32-arm64@0.11.0` | `MIT` | `b28736edd00f` | 未见 |
| `@ff-labs/fff-bin-win32-x64@0.11.0` | `MIT` | `1eb66acdd765` | 未见 |
| `@ff-labs/fff-node@0.11.0` | `MIT` | `812fcb15ff12` | 未见 |
| `@koromix/koffi-android-arm64@3.3.6` | `MIT` | `dc7532a34612` | 未见 |
| `@koromix/koffi-android-x64@3.3.6` | `MIT` | `f40404525fac` | 未见 |
| `@koromix/koffi-darwin-arm64@3.3.6` | `MIT` | `71b935cd4344` | 未见 |
| `@koromix/koffi-darwin-x64@3.3.6` | `MIT` | `60b49e002a02` | 未见 |
| `@koromix/koffi-freebsd-arm64@3.3.6` | `MIT` | `48ace9f045ab` | 未见 |
| `@koromix/koffi-freebsd-ia32@3.3.6` | `MIT` | `d8e40a081eec` | 未见 |
| `@koromix/koffi-freebsd-x64@3.3.6` | `MIT` | `7e50d95afcda` | 未见 |
| `@koromix/koffi-linux-arm64@3.3.6` | `MIT` | `36eef7e985b7` | 未见 |
| `@koromix/koffi-linux-arm@3.3.6` | `MIT` | `17382ba5d9b7` | 未见 |
| `@koromix/koffi-linux-ia32@3.3.6` | `MIT` | `56c96a397817` | 未见 |
| `@koromix/koffi-linux-loong64@3.3.6` | `MIT` | `6cceb6109e76` | 未见 |
| `@koromix/koffi-linux-ppc64@3.3.6` | `MIT` | `0c0a925a8485` | 未见 |
| `@koromix/koffi-linux-riscv64@3.3.6` | `MIT` | `3cec74545d5e` | 未见 |
| `@koromix/koffi-linux-x64@3.3.6` | `MIT` | `c13a1dff283a` | 未见 |
| `@koromix/koffi-openbsd-arm64@3.3.6` | `MIT` | `db23c9a529b7` | 未见 |
| `@koromix/koffi-openbsd-ia32@3.3.6` | `MIT` | `fb552d4a9b14` | 未见 |
| `@koromix/koffi-openbsd-x64@3.3.6` | `MIT` | `65fad8a80c21` | 未见 |
| `@koromix/koffi-win32-arm64@3.3.6` | `MIT` | `3874ad6f3b5a` | 未见 |
| `@koromix/koffi-win32-ia32@3.3.6` | `MIT` | `752464018151` | 未见 |
| `@koromix/koffi-win32-x64@3.3.6` | `MIT` | `bf832aa9fe83` | 未见 |
| `@transcribe-cpp/darwin-arm64-metal@0.4.1` | `MIT` | `f2825eb53a28` | `licenses/LICENSE` 1083 B / `86a53633b56f`<br>`licenses/LICENSE.ggml` 1078 B / `94f29bbed6a2`<br>`licenses/LICENSE.miniz` 1162 B / `6f20fa7672b0`<br>`licenses/LICENSE.silero_vad` 1075 B / `2e63e9a38b6e` |
| `@transcribe-cpp/darwin-x64-cpu@0.4.1` | `MIT` | `8f508434941d` | `licenses/LICENSE` 1083 B / `86a53633b56f`<br>`licenses/LICENSE.ggml` 1078 B / `94f29bbed6a2`<br>`licenses/LICENSE.miniz` 1162 B / `6f20fa7672b0`<br>`licenses/LICENSE.silero_vad` 1075 B / `2e63e9a38b6e` |
| `@transcribe-cpp/linux-arm64-cpu-vulkan@0.4.1` | `MIT` | 未核 | 未核 |
| `@transcribe-cpp/linux-x64-cpu-vulkan@0.4.1` | `MIT` | 未核 | 未核 |
| `@transcribe-cpp/win32-x64-cpu-vulkan@0.4.1` | `MIT` | 未核 | 未核 |
| `@yuuang/ffi-rs-android-arm64@1.3.2` | `MIT` | `13d73a03a83a` | 未见 |
| `@yuuang/ffi-rs-darwin-arm64@1.3.2` | `MIT` | `72cff168806a` | 未见 |
| `@yuuang/ffi-rs-darwin-x64@1.3.2` | `MIT` | `8908a01b2412` | 未见 |
| `@yuuang/ffi-rs-linux-arm-gnueabihf@1.3.2` | `MIT` | `365e4400cf27` | 未见 |
| `@yuuang/ffi-rs-linux-arm64-gnu@1.3.2` | `MIT` | `798f328b05a4` | 未见 |
| `@yuuang/ffi-rs-linux-arm64-musl@1.3.2` | `MIT` | `9e4425cce110` | 未见 |
| `@yuuang/ffi-rs-linux-x64-gnu@1.3.2` | `MIT` | `e78e92b0e7c6` | 未见 |
| `@yuuang/ffi-rs-linux-x64-musl@1.3.2` | `MIT` | `09960e66f7a6` | 未见 |
| `@yuuang/ffi-rs-win32-arm64-msvc@1.3.2` | `MIT` | `e20cdf7ce19c` | 未见 |
| `@yuuang/ffi-rs-win32-ia32-msvc@1.3.2` | `MIT` | `38ce22da6825` | 未见 |
| `@yuuang/ffi-rs-win32-x64-msvc@1.3.2` | `MIT` | `1aab00435c8e` | 未见 |
