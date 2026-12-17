## 接力卡（2026-12-17 UTC，Codex 云端 Linux）

- 状态为本地定向验证通过，等待同头 CI 和 Windows 协调复核。分支 `codex/linux-b82-light-wait`，[认领](https://github.com/Cle0726/super-pinkie/issues/1019#issuecomment-7820471927)。
- [Core #1397](https://github.com/Cle0726/cle-core/actions/runs/50135626123/job/154599273933) 和 [Core #1405](https://github.com/Cle0726/cle-core/actions/runs/50147536435/job/154639759948) 的首次 C7 都在 B82 固定浅色等待超时。两次 trace 末尾均已为 light，夜间标记已清除。日志无法单独证明 CI 停发了动画帧。
- Chromium 空白页暂停动画帧后延迟设置浅色，旧等待在属性已为 light 时仍超时。复用已有主题事件等待后通过，持续深色仍在 5000 毫秒期限内判失败。隔离探针不改真实页面，保留原生控制器、夜间事件和系统切深色后的反例断言。
- 产品基线 `eccfdb19`。运行 `node --test tests/b82-live-theme-switch-real.test.mjs tests/b82-live-theme-switch.test.cjs`，12 项通过，无跳过。Linux 本地 Chromium、WebKit 使用缓存浏览器与独立依赖库，跳过 Playwright 主机依赖预检，两个引擎均实际运行。
- 原 CI 产物下载被拒绝。使用已有隔离测试包 `cle-core-v2027.1.2-c.0-ci.tgz`，SHA-256 为 `826cfe492df7f49a211e062cfbf95b95cf3641ce4deb16a29b3680403755a061`。未验证失败时的原包、完整 C7 或桌面真机。无常驻服务，不改产品、工作流或视觉基线。
