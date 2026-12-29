# 接力｜feat/pc-hard-ops → feat/pc-duet-1227

草稿 [#1367](https://github.com/Cle0726/super-pinkie/pull/1367)，基于 fa04d89c7。沿用 PINKIE_PC_DUET，默认关闭。不合并、不发布、不打标签。保留未跟踪 Microsoft/。GH_CONFIG_DIR 用 C:\Users\34786\.gh-bot。

## 当前状态

本次四项收尾完成，保留草稿，未合并。三份 PPTX、11 张逐页图、验收总表和未验清单见 [REPORT.md](REPORT.md)。当前无待收云测。下方「续测记录」保留各轮当时状态。

云端 files 两轮 50/50。52440052201（b257d44d4）复用第十三轮原 28 行文件，产品 View 连拍复现首行选区末端闪烁的 1×18 像素。测试先把插入符滚出可见范围，8 次同图；旧图仍在 step 0 拦截。未改产品。mouse、key、switch、close、dialog 各 5/5，见 [逐次记录](drag/r15/files.json) 和 [对照帧](drag/r15/frames.json)。52439329536（75b91f6cb）的 64 行样本也各 5/5，见 [第十四轮](drag/r14/files.json)。均已核新选区、按住、step 2、松手、未抢回、文件相同及模态框保持。

已逐项复核 52432712661（181ea1841）的 drag/r11-transform.json。两扇记事本，后台交替移动 5/5、缩放 5/5，每次 requested 与 actual 四边相等，stable、confirmed 均为真。UIA 负责能力和回读，交付走 SetWindowPos。52431225627 的三个网页组及失败的第一版整窗测试均归档到 drag/r10-*。本机补测见 final-regression.txt。

### 与 Duet 产品批 #1363 的冲突解法（只预演，未合并）

用 `git merge-tree --write-tree --name-only HEAD origin/rel/v2.5.61-duet` 核对本分支 75b91f6cb 与 #1363 的 2a0b6af0f。冲突限于以下两处安装清单。#1367 的 base 仍为 feat/pc-duet-1227，不在这里改 #1363 或合 main。

1. `installer/macos/apply-theme.sh` 的 `for service_file in …` 用本分支清单为底，在 `turn-checkpoints.mjs` 后加 `task-copies.mjs`，在 `official-service.mjs` 后加 `about-you.mjs about-you-sync.mjs`。保留两侧原有复制逻辑。
2. `services/mode-architecture/setup.py` 的同名文件列表按上述位置加同样三项，保留 Python 字符串引号和逗号。若从 #1363 一侧解，两个文件都在 `desk-win.mjs` 与 `config-floor.mjs` 之间保留下面 12 项，注意大小写。

```text
pc-duet.mjs parallel-control.mjs relay-checkpoints.mjs office-bridge.mjs office-sheet.ps1
path-drag.mjs PathDrag.cs path-drag.ps1 presentation.mjs presentation.ps1 pptx-file.ps1 presentation-chart.ps1
```

实际集成时重新对比最新两端，检查上述 15 项在两份清单中各一次、源文件齐全，跑 `git diff --check`、安装清单检查与 pc-duet-release、pc-hard 测试。不能整段取一边，否则另一批在安装后会缺文件。

### 续测记录（新到旧）

52433696830 的原始回执在 drag/r13-files.json。mouse、key、switch 在三处不同的校验点拦下，均为 step 0、sent=false，close 和 dialog 通过。下一轮仅改托管 Windows 的 files 测试，采集同参数 PrintWindow 连续帧，滚出插入符所在行，旧画面必须仍被拦下。每类 5 次，按下后用 EM_GETSEL 查选区，保留逐次记录。产品全图哈希和三处检查均未改。

52432712661 后台整窗移动和缩放交替 10/10，外框误差 0，另一个前台窗口和指针保持。52433310710 记事本 1/5，三次在按下前图变拦截，弹窗识别后未保持打开。见 drag/r12-files.json。取消时排除模态窗口，不再向被禁用的所有者发 Esc，未完成的拖动不恢复光标。测试开始前先选首行九个字，避开插入符闪烁，继续只跑 files。

52431225627 的 Shift 高亮投放、Alt 自动滚动和右键画布各 10/10。新增 files 单组，只在托管 Windows 的记事本里打断文本框选，对比磁盘文件和松手回执。下一步收 files 与 52432712661 的 transform 结果。

52431225627 的 transform 首次移动外框误差 0，但焦点变化、窗口身份校验未过，后九次未满足前置条件。整窗改用 UIA 查能力和回读，SetWindowPos 显式 NOACTIVATE/NOZORDER 交付。仅增跑 transform 组，其他组继续等原任务。

文件后备已支持简单页插入、复制、删除，基础造型、旋转、层级和逐步回读。file-edits/result.pptx 为强制文件路径的 11 步新样本，隐藏 PowerPoint 重开逐个比对两页的文字、位置、尺寸、角度和层级，见 readback.json 及 reopened.pages/。没有 WPS 注册，未验 WPS。

隐藏 PowerPoint 导出动画发现实际缺陷，第二页重复入场让太阳在平滑切换时消失。新增 duplicate.main_effects=false，仅重做 motion。前后逐页 PNG 完全相同，但 motion-first.mp4 失败，motion-render.mp4 通过；motion-check.json 为逐帧测量。脚本 render-motion.ps1、verify-motion.py。未打开前台放映窗口。云端补验 52431225627 等回执。

隐藏 PowerPoint 新增 ppt 的 drag 步骤。按图选择落点写入 handles/review.json，移动中心、斜角缩放、旋转、调层级各 10/10。见 handles/result.json 与 before、after 两份文稿、逐页图、stale.json，工具脚本 handles.mjs 分 prepare/edit/stale 三段。使用当前会话看图决策，未通过碧琪正式网关调用模型。按图操作走 COM，未使用物理鼠标。新增云测运行 52431225627。

52430411189 的 feedback 与 right 均完成第一次动作并回读，控制台 cp1252 打印中文回执失败，取消未完成的组。第十轮改 UTF-8 并用 ASCII 转义输出日志，判据不变。见 drag/round-9-first.json。

续做先补云端缺项。新增显式 control.window 变换、宽屏负坐标往返测试和 desktop-pipe.mjs。pc-hard.yml 本次只跑新增组，原用例保留手动 original 选项。所有前台仍限本分支 GitHub 托管 Windows。下一步收回执，补 PPT 预览坐标操作。

- Windows 拖动用 computer 的 window_path_view 和 window_path，见 skills/pinkie-desktop/SKILL.md。借前台前后核对新图，防用户接管，结果图取原生回执同一帧。只在分支托管 Windows 跑前台，禁本机和个人账号。
- 第七轮 52426290697 系统滑块 RangeValue 和窗口消息各 10/10，画图 10/10 含 9 次撤销。签名首帧变动停一次，Explorer 卡在检出超 16 分钟，取消旧任务，保留 drag/round-7.jsonl 与 r7-signature 图。第八轮 52427371021 用软件光栅、校准后重新定位。九项真实前台拖动各 10/10，两种后台滑块各 10/10，模拟打断 5/5。见 drag/round-8.jsonl 和 r8-*.png。前台 70 次由外部复核，工具单独只报图变。
- PPT 用 computer 的 ppt 批量改副本。decks/ 有三份成品、课程 PDF、原稿、逐页 PNG 和回读。geometry.json 是四类各 10 次 COM 变更。smartart、interactive 的同名 PPTX、PNG、JSON 验证简单可编辑图示、指定对象触发和视频。previews.json 六页逐字节匹配，theme.json 验证 THMX。见 REPORT.md。
- 本机隔离回归 222 通过，4 跳过。云端补跑 52425789402 首次未就绪，52426721035 先编译离屏探针后 4/4，见 cloud-regression.txt。最新本机复测 120/120，见 retest.txt，无头 Chrome，未改视觉基线。
- 本机仅可在没有运行实例时用临时文件和自建隐藏 PowerPoint，运行 tools/pc-hard/com-check.mjs 单项 geometry、features、smartart、interactive、previews、theme 或 failure。严禁抢前台。云端没有 PowerPoint，不能把 COM 回读当鼠标验证。未测真模型、真人接管、物理多屏、WPS、放映和全部软件兼容性。

收尾仅供接力。后续有独立装好 Office 的闲置桌面时补鼠标控制柄、放映和真人接管，勿在用户桌面测试。真模型需隔离环境。未合并、未打包、未发布。

## 前六轮开发记录

### 拖动初版｜草稿 #1367

computer 的 window_path_view 与 window_path、独立 C# 执行器、安装清单和云端脚本已接线。本机仅编译；未动鼠标。云端 workflow pc-hard.yml 按分支推送触发，取 proof 验收，未确认不得重试。下一步补回归、检查云端和做 PPT。

首轮云端 52419199709（5fbe32589）：排序、滑块、调大小、时间轴各 10/10（外部回读），分隔条选中页头装饰、画板与签名页动态画面被拒、资源管理器未定位。鼠标和键盘成功打断，F7 对话框影响后续。第二轮调整实际控件与页面稳定等待，保留截图核对。

## PowerPoint 初版与三份成品

Windows 隐藏 COM 16.0，tools/pc-hard/decks.mjs 通过 computer 批量生成，briefs/pc-hard-1228/decks 下 course、revised、motion 的 PPTX、逐页 PNG、回执 JSON 和课程 PDF 已复核。before 是自己在临时目录先制成的输入，改稿后逐字节相同。图表走内嵌工作簿再由 COM 重开读数，未启动 Excel。首次自查命中对齐偏差，已修正重做，三份的最终 warnings 为空。动画测序列与切换存盘，未播放。WPS 未安装，文件后备单独验了创建、写字和替换文本。

第二轮 52420273025：五种模拟打断通过，资源管理器框选 10/10，拖文件首轮通过后测试准备失焦，分隔条 10/10，签名画布 8/10，画图页等待超时。下一步第三轮、技能和回归。

## 短技能与保护回归

已接通 pinkie-desktop 的开关路由和暂停后双窗重读。tests/pc-hard.test.mjs 本机 6/6，未执行本机前台。第三轮 52421037149：画图 10/10，签名画布 8/10（首帧变化和末端平滑），文件复制 1/10，发现资源管理器异步处理释放，误移动触发同名冲突。已改为释放鼠标后短暂保持修饰键和落点，用独立文件双端验收。下一步核对第四轮、补 COM 几何压力和总回归。

## 本机 COM 压力与失败回执

tools/pc-hard/com-check.mjs 在临时副本上跑完，geometry.json 的移动、大小、角度、层级各十次，误差全零。features.json 是含母版、版式、组合、合并、图片替换裁剪、连接线、超链接、图表改数的 24 步回读。failure.json 验证第 3 步失败没有第 4 步或输出。smartart.json 单列新建失败，隐藏实例不提供布局，已支持按 id 编辑已有图。未做前台 PowerPoint 鼠标测试。

第四轮 52421898028 资源管理器框选 10/10、复制 5/10，截图显示源文件名列被水平自动滚出。下一轮用系统图标视图并按真实项目中心定位，增加 UIA Drag 能力探测、目标接收焦点后归还、借用后再次确认截图。

## 文件兼容性与回归

已补最小主题、母版、版式和关联。文件后备新稿经过本机隐藏 PowerPoint 打开、重存、逐对象检查（file-roundtrip.json）。后备仅能追加空白页、文本、单文本替换、排序和检查，其他步骤明确失败。features.json 扩展至 25 步，加入静音 WAV 嵌入。隔离回归详见 regression.txt，225 项中通过 221，0 失败，4 跳过（驱动复查一项、离屏 HUD 三项）。本机未打包。下一步收第五轮 52422636922 的真机回执，写分项报告。

## 第五轮 52422636922

86/90，资源管理器复制十轮双端核验通过。两次初始图变停止，签名画布两次误差 4 px。五项打断全部松手。第五轮原始判据和截图不变，第六轮只调整云测的初始画面稳定等待，签名按先前观测落后量将指针沿笔画多走 (2,1)，仍以原目标和原门槛计分，另存清理前的投递截图。下一步保存 round-6 与更新总表。

## 预览与占用保护

拖动在画面哈希吻合时回传结果图，PPT 默认回传最后操作页。修正新增的同排检查抓到的课件第 5 页 2 磅错位，重跑课程成品，六页无警告。busy.json 证明第二个任务在第 0 步拒绝，既有隐藏文档的未保存文字及磁盘内容都不变。regression.txt 更新为 222 通过、4 跳过。
