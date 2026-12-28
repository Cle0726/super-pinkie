# 手机版发版

电脑版发版时顺带发手机包。电脑版的 `latest.json` 和更新逻辑完全不变，手机看自己的清单 `phone-latest.json`。

## 发布里多出的文件

| 文件 | 说明 |
|---|---|
| `super-pinkie-android-<版本>.apk` | 固定签名钥匙签的安卓包；钥匙没配就没有 |
| `super-pinkie-ios-<版本>.ipa` | 未签名，用户自己签名安装 |
| `*.sha256` | 各自的校验和 |
| `phone-latest.json` | 版本号、更新说明、每个包的大小 / SHA-256，安卓另有 versionCode 和签名证书指纹 |

清单里不写下载地址：手机按版本号和固定文件名自己拼，所以清单被人改了也指不到别处。

## 版本号

版本号和电脑版一致（`VERSION`）。安卓 versionCode = 2030000000 + 主×1000000 + 次×1000 + 修订，只增不减，
且高于发版前装在手机上的测试包（2026070101）。

## 更新说明

默认取电脑版这一版的摘要和细节（前 6 行）。手机要写不一样的话，建 `tools/release/phone-release-notes.md`，
格式同 `desktop/windows/release-notes.md`。

## 流水线

1. `release-candidate.yml` 的 `phone-*` 任务从 cle-core（`PINKIE_PHONE_REF`，默认 `main`）打包。它们不是发版必过项：
   失败时电脑版照常发，只是少了手机包。
2. `publish_ready.py` 会说明这次带不带安卓、苹果包。
3. `release.yml` 只取同一次候选包里的手机文件，核对哈希和签名指纹后和电脑包一起上传，不重新打包。

## 安卓签名钥匙

仓库密钥 `PINKIE_ANDROID_KEYSTORE_B64`、`PINKIE_ANDROID_KEYSTORE_PASSWORD`、`PINKIE_ANDROID_KEY_ALIAS`、
`PINKIE_ANDROID_KEY_PASSWORD`，仓库变量 `PINKIE_ANDROID_CERT_SHA256`（公开指纹）。

- 缺钥匙：跳过安卓包并给出警告，绝不用临时钥匙顶替。
- 指纹对不上：安卓任务失败，发布阶段也会拒绝。
- 钥匙必须在仓库之外另有备份。**丢了就再也不能覆盖更新已装的手机**，用户只能卸载重装（本机数据清空）。

## 从测试版换到正式版

以前装的测试版用的是临时签名，第一次换正式包必须先卸载旧版，本机数据会清掉。第一版带安卓包的更新说明要写明。
