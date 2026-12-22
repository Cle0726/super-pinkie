# Windows 分发接力卡（Codex-Win，12-20）

用户要求：国内线路自动测速、换源续传；另希望 Windows 有可选盘、快速安装、显示解压进度的正常安装向导。未授权修改已有 2.5.56 产物。

## 更新线路 / codex/windows-update-routes

- 从 b0b2c7b2a 开始。正式包的 update-mirrors.json 在原有三条基础上加 gh-proxy.org、edgeone、hk、cdn 三个 gh-proxy.com 子域和 GitHub 官方直连。它们并非独立的五个服务商；公共节点可用性随网络变化。
- Windows 走国内线路时并发取清单。正式包先验签，选已返回的有效新版本；下载时对同一文件并发取前 128 KiB，优先实测更快的线路，自动切换，按原签名锁定版本、名称、大小和 SHA-256，不信任镜像返回的其他地址。保留官方手选与旧版 404 回退。
- 2.5.55 隔离测试目录 + 2.5.56 线上签名清单：便携 ZIP 与单文件 EXE 均能发现并核对签名。四个新增地址均至少一次返回与正式清单一致的字节，两个包的首 32 KiB、文件总长与其他源相同；未声称长期可用。实测有 TLS 中断，新增一次自动重查。
- 本地运行 python -m unittest discover -s tests -p 'windows_update*test.py'、guard_update_signature_test.py、健康棘轮；最终结果见 PR。隔离目录 F:/tmp/pinkie-setup-256。无正式 App、正式用户资料或网关操作。
- 现有客户端不会自动获得新逻辑，需要随下次版本一起发布。
