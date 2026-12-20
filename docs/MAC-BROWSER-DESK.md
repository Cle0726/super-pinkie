# Mac 上的碧琪后台网页

让碧琪“用内置浏览器打开学习通”。网页默认在独立的 WebKit 标签页加载。聊天窗口右上方的「网页」显示打开的页数。也可以按 ⌥⌘B 查看。网页需要本人登录时，先核对网站，再点「接管」。完成后点「交还」。

- 鼠标靠近预览顶部会显示操作栏，移开后淡出。点标题切换网页，拖动预览可移动小窗。双击标题旁空白处放大或还原。向上箭头收起成一条，关闭按钮只隐藏窗口。
- 暂停会阻止后续操作。继续后请碧琪重新看页面。接管中关闭窗口会保持暂停。已经送到网站的操作无法撤回。
- 「更多」可以取消置顶、查看最近 60 步记录，或停止并关闭当前页。步骤回放只显示操作名称、时间和网站，不会再次点击。让碧琪重新执行记住的步骤时，工具会重新定位目标，并再次应用接管检查。
- 需要另一种内核时，说“新建 Chromium 标签页打开这个网址”。两个内核的登录状态独立。WebKit 沿用 App 的网站数据，Chromium 使用本机的 SuperPinkie 专用资料目录，不接管外部浏览器窗口。
- 标签按会话限制工具访问。同一个内核的不同标签共享该内核的网站登录信息。退出 App 会关闭后台网页。请勿用标签隔离不同人的账号。

## 维护说明

Launcher 在私有浏览器端点就绪后向自己的网关注入 PINKIE_BROWSER_DESK。网关从会话上下文派生标签所有者，不接受模型提供的所有者、前台焦点或接管事件。网页工作进程只使用标准输入输出与 Launcher 通信。仅在请求 Chromium 时启动，使用随 App 提供的 Playwright 和专用无头浏览器。没有匹配的无头内核时会返回安装提示，WebKit 仍然可用。

开发机安装与 App 匹配的 Chromium，并运行独立测试：

~~~sh
runtime="/Applications/超級碧琪.app/Contents/Resources/SuperPinkie/runtime"
"$runtime/bin/node" "$runtime/openclaw/node_modules/playwright-core/cli.js" install chromium --only-shell
PINKIE_TEST_MAC_RUNTIME="$runtime" node --test tests/mac-browser-{desk,recovery}.test.mjs
~~~

独立测试使用临时 Chromium 资料和本地测试页。Mac 测试涵盖输入法组合文本、选区、会话隔离、批量操作、敏感按钮拦截、站点步骤记忆、取消和页面恢复。手动验收还需在聊天中让碧琪自己操作，核对工具返回和网页显示，并在操作过程中连续检查实际聊天框。不要把收到网关请求当成页面已成功加载。
