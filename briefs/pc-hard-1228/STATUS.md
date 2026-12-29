# 接力｜feat/pc-hard-ops → feat/pc-duet-1227

按 PLAN.md 开工。勿动 Microsoft/，本机禁前台测试，云端只跑自己的分支，GH_CONFIG_DIR 用用户指定的 .gh-bot。下一步接入拖动。

## 拖动初版｜草稿 #1367

computer 的 window_path_view 与 window_path、独立 C# 执行器、安装清单和云端脚本已接线。本机仅编译；未动鼠标。云端 workflow pc-hard.yml 按分支推送触发，取 proof 验收，未确认不得重试。下一步补回归、检查云端和做 PPT。

首轮云端 52419199709（5fbe32589）：排序、滑块、调大小、时间轴各 10/10（外部回读），分隔条选中页头装饰、画板与签名页动态画面被拒、资源管理器未定位。鼠标和键盘成功打断，F7 对话框影响后续。第二轮调整实际控件与页面稳定等待，保留截图核对。

## PowerPoint 初版与三份成品

Windows 隐藏 COM 16.0，tools/pc-hard/decks.mjs 通过 computer 批量生成，briefs/pc-hard-1228/decks 下 course、revised、motion 的 PPTX、逐页 PNG、回执 JSON 和课程 PDF 已复核。before 是自己在临时目录先制成的输入，改稿后逐字节相同。图表走内嵌工作簿再由 COM 重开读数，未启动 Excel。首次自查命中对齐偏差，已修正重做，三份的最终 warnings 为空。动画测序列与切换存盘，未播放。WPS 未安装，文件后备单独验了创建、写字和替换文本。

第二轮 52420273025：五种模拟打断通过，资源管理器框选 10/10，拖文件首轮通过后测试准备失焦，分隔条 10/10，签名画布 8/10，画图页等待超时。下一步第三轮、技能和回归。
