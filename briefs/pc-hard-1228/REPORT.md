# Windows 多段拖动与演示文稿验收

| 成品 | PPTX | 逐页 PNG（按页码） |
|---|---|---|
| 课程汇报 | [decks/course.pptx](decks/course.pptx) | [1](decks/course.pages/slide-1.png) · [2](decks/course.pages/slide-2.png) · [3](decks/course.pages/slide-3.png) · [4](decks/course.pages/slide-4.png) · [5](decks/course.pages/slide-5.png) · [6](decks/course.pages/slide-6.png) |
| 换主题、调页序、修重叠 | [decks/revised.pptx](decks/revised.pptx) | [1](decks/revised.pages/slide-1.png) · [2](decks/revised.pages/slide-2.png) · [3](decks/revised.pages/slide-3.png) |
| 动画与平滑切换 | [decks/motion.pptx](decks/motion.pptx) | [1](decks/motion.pages/slide-1.png) · [2](decks/motion.pages/slide-2.png) · [渲染视频](motion-render.mp4) |

路径相对 `briefs/pc-hard-1228/`。[草稿 #1367](https://github.com/Cle0726/super-pinkie/pull/1367) 沿用默认关闭的 PINKIE_PC_DUET。第八轮直接调用 path-drag.ps1 和 PathDrag.cs，后续补测通过 computer.execute 调用同一执行器。网页驱动负责准备和观察，桌面拖动由产品执行。

## 验收总表

| 环境与项目 | 结果 | 核验依据 |
|---|---:|---|
| 云端前台 · 第八轮九项 | 90/90 | [逐次回执](drag/round-8.jsonl)，各项误差见下表 |
| 云端前台 · Shift 高亮投放、Alt 自动滚动、右键画布 | 各 10/10 | [投放](drag/r10-feedback.json) · [滚动](drag/r10-edge.json) · [右键](drag/r10-right.json) |
| 云端后台 · 系统滑块 | 两种各 10/10 | RangeValue 与窗口消息，值偏差 0 |
| 云端后台 · 记事本整窗 | 移动 5/5、缩放 5/5 | [交替十次](drag/r11-transform.json)，四边最大误差 0 px |
| 云端模拟打断 · 第八轮网页 | 五类各 1/1 | [回执](drag/round-8.jsonl)，无文档 |
| 云端模拟打断 · 记事本真实文本选区 | 两轮各 25/25，五类各 10/10 | [原 28 行](drag/r15/files.json) · [64 行](drag/r14/files.json)，全部在第 2 步打断，磁盘内容未变 |
| 本机隐藏 PowerPoint · 成品 | 3 份共 11 页 | 逐页看图、重开回读，动画另查 [193 帧](motion-check.json) |
| 本机隐藏 PowerPoint · 移动、缩放、旋转、层级 | 两组各四项，每项 10/10 | [直接设值](geometry.json) · [预览图坐标](handles/result.json)，均用 COM |
| 本机文件后备 | 11 步，重开 2 页 | [副本](file-edits/result.pptx) · [逐对象回读](file-edits/readback.json) |
| 本机收尾回归 | 71/71 | [默认关闭、并行控制、拖动、PPT、健康度](final-regression.txt)，与之前批次不累加 |

## 云端 Windows 2025

### 记事本框选中途打断

[第十二轮](drag/r12-files.json) 只过 1/5，且模态框未保持打开。修正取消处理后，[第十三轮 52433696830](https://github.com/Cle0726/super-pinkie/actions/runs/52433696830) 关窗和弹窗通过。其余三项的[原始回执](drag/r13-files.json)均为 stale_source、sent=false、step=0，没有注入打断。mouse 首次验图即停，key 在后台探测后停，switch 在借用前台后停。预选首行 9 个字符仍未解决。

**原因是测试准备时把闪烁的插入符留在了截图内。** [第十五轮 52440052201](https://github.com/Cle0726/super-pinkie/actions/runs/52440052201) 用与第十三轮 SHA-256 相同的 28 行文件和产品 View 连拍 8 次。[第一种画面](drag/r15/visible-0.png)出现 5 次，与[第十三轮原图](drag/r13-mouse-document.png)逐像素相同，哈希与 key、switch 的 before 一致。[第二种画面](drag/r15/visible-1.png)出现 3 次，仅首行选区末端 x=76、y=0–17 的 18 个像素变化。旧轮没有保存拦截瞬间的帧，以上为同样本复现。

只改托管测试。把首行滚出视口后重新定位和取图，产品三处全图哈希检查原样保留，无像素豁免、无重试。[滚动后](drag/r15/scrolled-0.png) 8 帧与全部 25 次按下前的哈希一致。故意用滚动前的截图提交，仍返回 stale_source、step=0、sent=false，见[采样及反例](drag/r15/frames.json)。[第十四轮 52439329536](https://github.com/Cle0726/super-pinkie/actions/runs/52439329536) 另用 64 行样本验证，[旧图也被拦截](drag/r14/frames.json)。真实软件可见的动态内容仍可能导致安全停手。

| 打断 | [第十五轮](drag/r15/files.json) | [第十四轮](drag/r14/files.json) | 工具原因 | 两轮从触发到观察到松手 |
|---|---:|---:|---|---|
| 鼠标移动 | 5/5 | 5/5 | user_input | 0–32 ms |
| F8 键 | 5/5 | 5/5 | user_input | 0–16 ms |
| 切至另一记事本 | 5/5 | 5/5 | focus_changed | 31–360 ms，含进程启动 |
| 关闭原窗口 | 5/5 | 5/5 | window_changed | 0–312 ms |
| 记事本“关于”对话框 | 5/5 | 5/5 | dialog | 0–32 ms，所有者仍禁用 |

左键按住约 360 ms 后，用 EM_GETSEL 读到新选区（第十五轮 [414, 415)，第十四轮 [906, 907)），再从独立线程触发打断。50 次均有 sent、step=2、released，未执行第 3 步、未抢回焦点，系统左键已抬起，文件前后 SHA-256 相同。外层 ok 表示打断验收通过，工具回执 ok=false 表示拖动没有完成。0 ms 受计时分辨率影响。核对的是磁盘文件，未覆盖未保存的编辑内容。

### 后台整窗与网页补测

[第十轮 52431225627](https://github.com/Cle0726/super-pinkie/actions/runs/52431225627) 的三个网页组均为连续十次，指针误差均为 0 px。Shift 拖入 jQuery UI 目标，松开前等高亮，松开后读到目标色和 Dropped!。Alt 拖到边缘，Chrome 强制 1.5 倍设备比例，页面纵向滚动 1280–1360 CSS px，工具仅报图变。JS Paint 右键擦过黑线，画布采样均为白色。各组均有按住期间的页面事件，首尾图见 [drag/](drag/) 的 r10-*-result-*。

同轮[直接 UIA Transform](drag/r10-transform.json) 首次移动后前台保持检查失败，回执为 window_changed，余九次前置条件不成立。改为 UIA 查询能力与回读，SetWindowPos 以 NOACTIVATE、NOZORDER 执行。[第十一轮 52432712661](https://github.com/Cle0726/super-pinkie/actions/runs/52432712661) 对应 181ea1841，另一扇记事本保持前台。逐次对照 GetWindowRect 的四边与 requested，十次完全相等，stable 和 confirmed 均为真，指针位置未变。[首次](drag/r11-transform-0.png) · [末次](drag/r11-transform-9.png)。十次为交替移动和缩放。

### 第八轮通用拖动与早期记录

[第八轮 52427371021](https://github.com/Cle0726/super-pinkie/actions/runs/52427371021) 对应 a496f82c7。**前台九项 90/90，系统滑块后台两种方式 20/20，另测打断 5/5。** [逐次回执](drag/round-8.jsonl) 与 [r8- 首尾图](drag/) 已归档。每项十次连续尝试。网页位置误差取落点与操作后控件中心较大轴差，画布取最近墨迹到终点的距离。工具报告 errorPx 是鼠标坐标误差，不能代替软件内的结果。999 表示没找到墨迹，不纳入平均。changed_unconfirmed 仅表示图变了，表内成功数以外部复核为准。

| 场景 | 成功 | 误差和失败原因 |
|---|---:|---|
| Explorer 框选四项 | 10/10 | 选中数偏差 0 |
| Explorer 跨窗 Ctrl 拖文件 | 10/10 | 双端文件名与内容均符合，文件数偏差 0。delivered-0 和 delivered-9 为清理前双端画面 |
| JS Paint 铅笔画线 | 10/10 | 终点 0 px，两段间停留 120 ms |
| jQuery UI 控制柄缩放 | 10/10 | 最大 0 px |
| jQuery UI 滑块 | 10/10 | 每次 0.91 px，容差 3 px |
| Split.js 分隔条 | 10/10 | 最大 0 px |
| jQuery UI 拖拽排序 | 10/10 | 第一项移到第四位，偏差 0 位 |
| Signature Pad 画布 | 10/10 | 松手前采到黑色笔迹，终点偏差 0–2 px，阈值 3 px |
| vis-timeline 片段 | 10/10 | 吸附后每次偏差 12.26 px，验收上限 15 px |
| Windows 鼠标属性滑块 · UIA RangeValue | 10/10 | 独立读回位置差 0，焦点与鼠标不动 |
| 同一滑块 · TBM_SETPOS 消息 | 10/10 | 独立读回位置差 0，焦点与鼠标不动 |

90 次前台操作的指针落点最大误差 0 px，均收到释放和归还回执。两种画布共 20 次有目标色确认，另 70 次工具只报 changed_unconfirmed，由控件位置、页面顺序、资源管理器选中数或文件内容独立核对。产品不会把图变直接报成成功。画图第 2–10 轮前用产品撤销上一笔，九次均有画面变化且新笔画起测前目标为空白。未核对整张画布逐像素复原。系统滑块的 20 次操作未按鼠标，读回值一致。测试对话框最后取消，未应用设置。

打断另测五次。鼠标和键盘分别返回 user_input，关窗 window_changed，切窗 focus_changed，模态框 dialog。均已释放，未继续执行。用独立线程模拟，页面无用户文档，不能证明不同软件均可无损取消。打断后不争回用户焦点。画面已变、回执丢失或已发动作都不自动补做。

逐轮精简回执与第五、六轮首尾图在 [drag](drag/)。last- 前缀为第六轮，逐次数据在 [round-6.jsonl](drag/round-6.jsonl)。第 1 轮 [52419199709](https://github.com/Cle0726/super-pinkie/actions/runs/52419199709) 资源管理器未启动，F7 拦住后续测试。第 2 轮 [52420273025](https://github.com/Cle0726/super-pinkie/actions/runs/52420273025) 修正分隔条，画图页加载超时。第 3 轮 [52421037149](https://github.com/Cle0726/super-pinkie/actions/runs/52421037149) 发现异步投递造成误移动和文件冲突。第 4 轮 [52421898028](https://github.com/Cle0726/super-pinkie/actions/runs/52421898028) 释放后保持修饰键，文件 5/10，源列表水平滚出。[第五轮](https://github.com/Cle0726/super-pinkie/actions/runs/52422636922) 改用系统图标视图，复制 10/10、框选 9/10、签名 7/10，总共 86/90。[第六轮](https://github.com/Cle0726/super-pinkie/actions/runs/52424116695) 首次操作前增加只读稳定检查，89/90，签名首次 stale_source。[第七轮](https://github.com/Cle0726/super-pinkie/actions/runs/52426290697) 预热 UIA 后签名仍为 9/10。首帧与停下后屏幕的右上角装饰两像素各差一级灰度。Explorer 检出卡住超过 16 分钟后取消旧任务，其余记录见 [round-7.jsonl](drag/round-7.jsonl)。第八轮画布使用软件光栅，签名页在视口校准后重新取图，全图哈希判据未改。签名页按前几轮笔迹落后量把指针目标沿线多走 (2,1) px，仍按原图目标 end 计分，实际指针目标为 aim。这项补偿只用于验收输入，没有按站点改产品。每次跑的页面均为公开项目自己的页面，未装插件或登录。

## 本机隐藏 PowerPoint 16.0

用 tools/pc-hard/decks.mjs 通过 computer 的 ppt 动作生成，临时目录中依次创建和关闭独占隐藏实例。输出重开后逐页导出，已逐页查看三份成品的导出图。三份最终回执均无版面警告。[多页预览](previews.json) 用课程稿临时副本重新执行，6 页工具图片均与导出 PNG 字节相同，原件未变。警告仅为几何与纯色对比度启发式检查，不能覆盖图片上的文字或所有混排。

- [课程汇报](decks/course.pptx) · [六张图](decks/course.pages/) · [PDF](decks/course.pdf) · [回执](decks/course.json)。自制色彩习作，示例数据。页 1、6 首尾呼应，页 2 三组同尺度，页 3 原生图表读回 13、18、15，页 4 表格清楚，页 5 图片与文字分栏。
- [原稿](decks/before.pptx) · [改稿](decks/revised.pptx) · [三张图](decks/revised.pages/) · [回执](decks/revised.json)。先自行制成有重叠的临时原稿，另一次调用才打开副本，换主题色、交换后两页、移开副标题并对齐正文。原件字节不变。没有使用个人文档。
- [动画演示](decks/motion.pptx) · [两张图](decks/motion.pages/) · [回执](decks/motion.json)。单击、前一项之后、与前一项同时依次读出 1、3、2，第二页平滑切换为 3954。太阳与地平线交叠是图意。未在前台放映。
- [几何回读](geometry.json) 记录移动、大小、角度、层级各十次，最大误差分别为 0 磅、0 磅、0 度、0 层。云端没有 PowerPoint，本机禁抢前台，未验 PowerPoint 鼠标控制柄。[25 步批次](features.json) 另测母版、版式、占位文字、组合、合并、裁剪、替换、连接线、链接、静音 WAV、图表数据等。只验证已列出的回读和调用，未播放媒体或点击链接。另测[外部主题](theme.json)，隐藏 PowerPoint 自建 THMX 并另起实例应用，直接从成品读出强调色 33445C。
- [占用保护](busy.json) 用 tools/pc-hard/busy-check.ps1 开一个自建隐藏文档，保存后再改文字但不存盘。第二次调用在第 0 步拒绝，已保存字节和未保存文字都保持，未生成文件。
- [失败停步](failure.json) 在第 3 步找不到对象，没有执行第 4 步，没有成品。[初版文件后备](file-roundtrip.json) 用真实 PowerPoint 重开验证了文字和页面操作，后续增补见下文。
- [SmartArt 副本](smartart.pptx) · [导出图](smartart.png) · [逐步回读](smartart.json)。初测隐藏实例无布局库，直接写节点报 E_FAIL。现由副本内的 DrawingML 提供横排列表，经 PowerPoint 重开确认为原生类型 24，按名称改写三个节点后再次重开，文字和导出图一致。无布局库仅支持 layout 1 新建，改字仅保证能逐一对应的简单节点。
- [点击触发和视频](interactive.pptx) · [导出图](interactive.png) · [交互序列](interactive.json)。独立验证点击 2 触发 3 的淡入，以及自制静音 MP4 的 4 触发 4，未播放。测试用 OpenCV（Apache-2.0）和 NumPy（BSD-3-Clause） 绘制圆点，无新增运行时依赖。

- [按预览图编辑](handles/review.json) 从 [原图](handles/before.pages/) 选定坐标，通过 ppt 的 drag 步骤改[副本](handles/after.pptx)，[重开结果](handles/result.json)显示十页最大偏差分别为移动 0 px、斜角缩放含对角锚点小于 0.000115 px、旋转小于 0.000006°、层级 0 层。[成品图](handles/after.pages/) · [旧预览反例](handles/stale.json)。反例在第 2 步停止，未输出文稿。
- [平滑切换逐帧检查](motion-check.json) 发现复制页带入重复入场效果。[初稿视频](motion-first.mp4) 中太阳入场后消失 89 帧。复制时关闭 main_effects 后，[成品视频](motion-render.mp4) 共 193 帧，标题、地平线、太阳依次出现，太阳入场后缺失 0 帧，有 33 帧中间位置。证据来自隐藏 PowerPoint 导出。
- 文件后备补测了插页、复制、删除、排序、文字、形状、旋转和层级。强制走文件路径后，用隐藏 PowerPoint 重新打开并对照两页对象的文字、位置、尺寸、角度和层级，见[导出图](file-edits/reopened.pages/)。文件后备自身不渲染。

## 回归与没验过的项目

[本机回归](regression.txt) 共 226 项，222 通过，0 失败，4 跳过。跳过项在[独立云测](https://github.com/Cle0726/super-pinkie/actions/runs/52426721035)全部通过，见[日志](cloud-regression.txt)。首次补跑 52425789402 未等到 HUD 就绪，改在测试计时前编译离屏探针后通过，包括驻留 300079 ms、暂停 60093 ms。后续[本机复测](retest.txt) 120/120，与原套件有交集，不累加。首次环境缺 Playwright 和默认浏览器，改用隔离依赖与无头 Chrome，未更新视觉基线。

- **只在云端验过** Windows 前台鼠标、跨窗文件复制、后台滑块和整窗、模拟打断。未在用户电脑抢前台。未验真人接管、物理多屏、跨屏混合 DPI 或触控惯性。负坐标与超宽屏只做坐标往返测试，1.5 倍仅为 Chrome 设备比例。
- **只在本机验过** 隐藏 PowerPoint COM、预览坐标编辑、文件后备和导出视频。云端无 PowerPoint。本机没有 WPS，未验其接口。未用鼠标拖 PowerPoint 控制柄、前台放映、实际单击触发、播放嵌入媒体或打开超链接。
- **未跑真模型端到端**。预览坐标由会话看图后写入脚本，云测经工具入口或原生执行器，未走正式网关。未做完整安装打包。
- **覆盖边界**。整窗成功记录采用 SetWindowPos，未验证其他应用的控件级 Transform 或任意 Drag 提供程序。文件无损仅覆盖列出的样本，不能保证任意程序取消后都能撤销。COM 在调用间检查取消，单次外部调用卡死时无法保证即时退出。

## 依赖

产品使用 Windows、Office 自带接口和 .NET，未捆绑新第三方库。云端脚本依赖 [Playwright](https://pypi.org/project/playwright/)（Apache-2.0）、[Pillow](https://pypi.org/project/pillow/)（MIT-CMU）、[pywin32](https://pypi.org/project/pywin32/)（PSF）、[pywinauto](https://pypi.org/project/pywinauto/)（BSD-3-Clause）。测试站点为 [jQuery UI](https://jqueryui.com/)、[Split.js](https://split.js.org/)、[vis-timeline](https://visjs.github.io/vis-timeline/examples/timeline/editing/editingItems.html)、[Signature Pad](https://szimek.github.io/signature_pad/) 和 [JS Paint](https://jspaint.app/)，未分发其源代码。
