# Windows 多段拖动与演示文稿验收

草稿 #1367，默认关闭。云端直接调用随产品交付的 path-drag.ps1 和 PathDrag.cs，独立读真实页面或文件系统。模型入口、会话隔离和暂停后重新取图另有单测。没有把浏览器驱动的页面操作算成桌面拖动。

## 云端 Windows 2025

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
- [失败停步](failure.json) 在第 3 步找不到对象，没有执行第 4 步，没有成品。[文件后备](file-roundtrip.json) 经过真实 PowerPoint 重开验证，仅可做基础文字与页面操作。WPS 未安装，接口未测。
- [SmartArt 副本](smartart.pptx) · [导出图](smartart.png) · [逐步回读](smartart.json)。初测隐藏实例无布局库，直接写节点报 E_FAIL。现由副本内的 DrawingML 提供横排列表，经 PowerPoint 重开确认为原生类型 24，按名称改写三个节点后再次重开，文字和导出图一致。无布局库仅支持 layout 1 新建，改字仅保证能逐一对应的简单节点。
- [点击触发和视频](interactive.pptx) · [导出图](interactive.png) · [交互序列](interactive.json)。独立验证点击 2 触发 3 的淡入，以及自制静音 MP4 的 4 触发 4，未播放。测试用 OpenCV（Apache-2.0）和 NumPy（BSD-3-Clause） 绘制圆点，无新增运行时依赖。

## 范围与依赖

[本机回归](regression.txt) 共 226 项，222 通过，0 失败，4 跳过。跳过项在[独立云测](https://github.com/Cle0726/super-pinkie/actions/runs/52426721035)全部通过，见[日志](cloud-regression.txt)。首次补跑 52425789402 未等到 HUD 就绪，改在测试计时前编译离屏探针后通过，包括驻留 300079 ms、暂停 60093 ms。后续[本机复测](retest.txt) 120/120，与原套件有交集，不累加。首次环境缺 Playwright 和默认浏览器，改用隔离依赖与无头 Chrome，未更新视觉基线。

未跑全量打包、真模型、物理双屏或真人打断。右键、Alt/Shift、真实投放目标的高亮、自动滚动、UIA Transform 未逐项跑真机。拖动冒烟仅证明所列软件和场景，副本文件模式不渲染。COM 取消在调用之间检查，单次外部 COM 调用卡死时无法保证即时退出。

产品使用 Windows、Office 自带接口和 .NET，未捆绑新第三方库。云端脚本依赖 [Playwright](https://pypi.org/project/playwright/)（Apache-2.0）、[Pillow](https://pypi.org/project/pillow/)（MIT-CMU）、[pywin32](https://pypi.org/project/pywin32/)（PSF）、[pywinauto](https://pypi.org/project/pywinauto/)（BSD-3-Clause）。测试站点为 [jQuery UI](https://jqueryui.com/)、[Split.js](https://split.js.org/)、[vis-timeline](https://visjs.github.io/vis-timeline/examples/timeline/editing/editingItems.html)、[Signature Pad](https://szimek.github.io/signature_pad/) 和 [JS Paint](https://jspaint.app/)，未分发其源代码。
