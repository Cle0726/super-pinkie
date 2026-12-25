<p align="center">
  <img src="docs/screenshots/app-icon.png" width="144" alt="Super Pinkie 图标">
</p>

<h1 align="center">Super Pinkie</h1>

<p align="center">
  <strong>基于 C.le. 内核构建的原生桌面 AI 工作室</strong><br>
  多模式隔离工作区 · 聊天内文档与媒体预览 · 后台多标签浏览 · Ed25519 签名自更新
</p>

<p align="center">
  <a href="https://github.com/Cle0726/super-pinkie/releases/latest"><strong>下载最新版（Windows）</strong></a> ·
  <a href="#核心能力">核心能力</a> ·
  <a href="#多模式工作区">多模式工作区</a> ·
  <a href="#安装与使用">安装与使用</a> ·
  <a href="#安全与隐私">安全与隐私</a> ·
  <a href="#开发与架构">开发与架构</a>
</p>

---

**Super Pinkie** 是一款面向日常对话、软件工程、方案推演与学习辅导的原生桌面 AI 应用。应用以自研 **C.le.** 内核驱动，封装为独立的 Windows（WebView2）与 macOS（WKWebView）无边框桌面客户端——开箱内置完整运行时与本机服务，无需单独配置 Node.js 或 Python，双击即可使用。

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/mode-chat-day.jpg" alt="Super Pinkie 日间界面">
      <p align="center"><sub>日间主题 · 通透毛玻璃工作区、侧栏作品库与模型控制栏</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/mode-thinking-night.jpg" alt="Super Pinkie 夜间界面">
      <p align="center"><sub>夜间主题 · 低眩光深色界面、多档思考与灵感白板</sub></p>
    </td>
  </tr>
</table>

---

## 核心能力

### 1. 聊天内富媒体预览与「作品」库
- **所见即所得**：支持在对话中直接查看高清大图；PDF、Word（`.docx`）与演示文稿（`.pptx`）自动呈现首屏预览并可点击展开翻页。
- **多格式原生查阅**：电子表格（`.xlsx` / `.csv`）支持切换工作表，Markdown、音频与视频文件可直接在聊天内阅读或播放。
- **集中作品归档**：AI 生成并交付的文件会自动收录至左侧「作品」库，支持按文件类型筛选与版本回看，无需反复翻找本地目录。

### 2. 后台多标签网页查阅与人工接管
- **并行检索不打扰**：内置独立的后台浏览器引擎，单次最多同时查阅 4 个网页，不占用鼠标与键盘。
- **一键接管与交还**：当目标网页需要登录、验证或人工确认时，可随时点击「接管」亲自操作，完成后点击「交还」继续自动流程。
- **应用内独立网络节点**：Windows 悬浮浏览器顶部内置「节点」入口，支持粘贴链接导入与按需切换，不修改系统全局代理设置。

### 3. 透明的思考过程与工作流呈现
- **实时思考过程（「思考了」）**：支持主流推理模型的实时思考流展示，思考完成后自动收起为单行摘要，点击随时展开复盘。
- **C.le. 笔画动效与过程卡**：工具读取、检索、代码编辑、命令执行与测试验收均以结构化过程卡呈现，执行状态一目了然。
- **断线自动续接**：内置进程与会话双层看门狗，遇到网络波动或流式中断时自动恢复，避免重复执行已完成的写入步骤。

### 4. 图形化多模型服务配置
- 内置 **「设置 → 模型服务」** 向导，无需手动编辑配置文件即可接入：
  - **国内常用服务**：DeepSeek、阿里云百炼（通义千问）、月之暗面 Kimi、智谱 GLM、火山方舟（豆包）、硅基流动
  - **国际与通用接口**：OpenAI、Google Gemini、OpenRouter，以及任意兼容 OpenAI 协议的自定义端点
- 支持按模型独立配置看图能力、思考支持、上下文窗口与回复长度上限，密钥仅保存在本机用户目录。

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/mode-project-day.jpg" alt="项目模式工作区">
      <p align="center"><sub>项目模式 · 本地目录绑定、工作程度切换与代码工程交付</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/settings-day.jpg" alt="常用设置页面">
      <p align="center"><sub>图形化设置 · 默认模式、回答风格、通知提醒与模型服务配置</sub></p>
    </td>
  </tr>
</table>

---

## 多模式工作区

每个工作模式拥有**独立的会话列表、长期记忆隔离、专属工作手册与日夜主题配色**，切换任务时上下文互不干扰：

| 模式 | 适用场景 | 主要特性 |
| :--- | :--- | :--- |
| **唠嗑模式** (`Chat`) | 日常问答、生活记录、快速检索与语音交互 | 自然轻快的交流节奏，支持语音听写与朗读 |
| **项目模式** (`Project`) | 软件开发、数据分析、文档编写与文件交付 | 绑定本地项目目录，内置代码工作台、Git 差异对比、Notebook 执行与成品预览 |
| **想法模式** (`Thinking`) | 架构设计、方案推演、创意构思与长文撰稿 | 配备灵感白板与多档思考深度，适合结构化拆解复杂问题 |
| **学习模式** (`Learning`) | 知识点讲解、交互式练习与复习巩固 | 循序渐进的辅导节奏，记录薄弱项与复习进度 |
| **无限制模式** (`Unrestricted`) | 高阶自定义测试与纯净提示词环境 | 不注入默认工作区人格文件，按需自由配置模型与提示词 |

> **说明**：专业多角色协作模式 **Metre**（支持子会话派发、总谱看板与审稿校验）面向高阶开发工作流提供；扩展模块 **学习台**、**派对空间** 与 **灵感圆桌** 目前仍在持续开发中，当前正式版已做保护处理，误触不会中断正在进行的对话。

---

## 安装与使用

### Windows 10 / 11（推荐）

前往 [GitHub Releases](https://github.com/Cle0726/super-pinkie/releases/latest) 下载最新版本：

1. **便携版（推荐，启动更快）**：下载 `super-pinkie-windows-<版本>-portable.zip`，解压后双击 `超級碧琪\超級碧琪.exe` 运行。
2. **单文件版（便于分发）**：下载 `super-pinkie-windows-<版本>.exe` 直接双击运行。

> **首次使用**：打开应用后进入左侧 **「设置 → 模型服务」**，选择你的模型服务商并粘贴 API Key，测试连接通过即可开始对话。  
> **数据与升级**：个人配置、API Key、历史会话与长期记忆保存在 `%USERPROFILE%\.openclaw` 与 `%LOCALAPPDATA%\SuperPinkie`。应用支持后台预备更新与校验回滚，升级不会覆盖个人数据。如系统提示缺少 WebView2 Runtime（Windows 11 默认已预装），安装微软官方 WebView2 Runtime 后重新启动即可。

详细部署、看门狗配置与排障说明请参阅 [docs/WINDOWS.md](docs/WINDOWS.md)。

### macOS

- 支持 Apple Silicon（macOS 14+）原生 `WKWebView` 无边框桌面客户端。
- 当前最新公开发布优先提供 Windows 正式包；macOS 用户可从历史 [Releases](https://github.com/Cle0726/super-pinkie/releases) 下载对应版本的 `super-pinkie-macos-<版本>.zip`，或在本地通过源码安装与构建：

```bash
git clone https://github.com/Cle0726/super-pinkie.git
cd super-pinkie
./install-full.sh
```

更多说明请参阅 [docs/FULL_APP.md](docs/FULL_APP.md)。

---

## 安全与隐私

- **纯本地凭据与数据**：仓库不包含任何 API Key、Cookie、聊天记录或个人记忆；用户凭据与对话数据仅存储在本地目录，本地服务默认仅监听 `127.0.0.1`。
- **更新包签名校验**：所有正式发布包均经过隔离环境实测验收，发布索引 `latest.json` 及包内资源清单采用 **Ed25519** 签名校验，防止中途篡改；若更新后启动异常会自动回滚到上一版本。
- **可选反馈默认关闭**：正式版中「帮碧琪变好」反馈开关默认关闭，仅在用户主动同意后以脱敏摘要形式本地加密上报，不含聊天原文、文件内容或密钥。

完整安全策略请参阅 [docs/SECURITY.md](docs/SECURITY.md)。

---

## 开发与架构

### 仓库目录

```text
super-pinkie/
├── app/                  # Windows 原生 WebView2 桌面壳、更新器、内置浏览器与控制中心
├── desktop/
│   ├── macos/            # macOS 原生 Swift / WKWebView 应用壳与打包脚本
│   └── windows/          # Windows 正式版更新说明与运行时清单
├── ui/
│   ├── assets/           # 应用图标、模式插画、壁纸与开屏资源
│   └── injections/       # 前端界面增强层（区域责任制管理，内容哈希自动注入）
├── services/
│   ├── mode-architecture/# 多模式核心插件、模型配置、作品库、浏览器与协作服务
│   ├── party/            # 派对空间服务（开发中）
│   ├── roundtable/       # 灵感圆桌服务（开发中）
│   └── tts/              # 本机语音朗读服务
├── personas/             # 各模式独立工作手册与默认人格文件
├── skills/               # 内置技能与社区技能登记清单
├── installer/            # 安装脚本、Ed25519 校验守护（guard）与双端主题应用
├── tools/                # 发布门禁、代码健康度棘轮、资源哈希与端到端验收工具
├── tests/                # Node / Python 单元测试、视觉基线与热点回归套件
├── core-manifest.json    # C.le. 内核版本与校验清单
└── build-win.ps1         # Windows 便携版与单文件版构建脚本
```

### 本地验证命令

以下测试均在隔离临时环境中运行，不会触碰本机正式应用、`~/.openclaw` 或正式网关端口：

```bash
# 全量 Node 测试门禁
node tools/release-gate/run-tests.mjs

# Python 单元测试
python -m unittest discover -s tests -p '*_test.py'

# 代码健康度棘轮与 UI 区域责任校验
node --test tests/code-health-ratchet.test.mjs tests/ui-region-ownership.test.mjs
```

### 延伸文档

- 系统五层架构与模块索引：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Windows 部署与排障手册：[docs/WINDOWS.md](docs/WINDOWS.md)
- macOS 应用构建与运行：[docs/FULL_APP.md](docs/FULL_APP.md)
- 全部文档导航：[docs/README.md](docs/README.md)

---

## License

[MIT](LICENSE)
