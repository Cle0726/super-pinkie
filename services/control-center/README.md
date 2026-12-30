# Super Pinkie 中控台：页面和后端的约定

地址 `https://api.cle0726.cv/console/`，只给管理员用。代码在 super-pinkie 的 `services/control-center/`：
- 页面（设计会话）：`public/**`，纯静态 HTML / CSS / ES 模块，不用打包工具，不引外网资源。资源路径用相对路径。
- 后端（协调者）：其余全部文件。

接口都在相对路径 `api/` 下，JSON。失败时状态码 ≥ 400，返回 `{"error":{"code","message"}}`，message 是能直接显示的中文。401 = 没登录，回登录页。写操作带请求头 `X-Pinkie-Console: 1`。时间都是毫秒时间戳，null = 没有。

## 登录
- `GET api/session` → `{user:{name}}` 或 401
- `POST api/session` `{username,password}` → 同上
- `DELETE api/session`

## 总览
- `GET api/overview` →
  `{members:{total,active7d,byPlan:{free,plus,pro,max}}, today:{requests,tokens,cost}, week:[{day:"12-24",requests,tokens,cost}], models:[{model,requests,cost}], alerts:[{level:"warn"|"bad",text,page}]}`
  `cost` 是美元数。alerts 例：「GPT 号池额度用完」「AWS 登录失效」，page 是要跳去的页面 id。

## 会员（最重要）
- 档位五档：free 免费 / plus Plus / pro Pro / max Max / dev 开发者。每周一重置，周额度 1 / 8 / 30 / 100 / 500 美元（开发者档默认勾选于新建的非自用线路；中转站未建 `pinkie-dev` 套餐时不影响前四档）。
- `GET api/plans` → `[{id,name,weekly,models:[…]}]`
- `GET api/members` → `[{id,username,displayName,plan,usedPercent,used,weekly,resetsAt,expiresAt,enabled,lastSeenAt,requests}]`，plan 可能是 null（还没开通）
- `GET api/members/:id` → 同上再加 `usage:[{day,requests,cost}]`、`models:[{model,requests,cost}]`、`devices:[{name,kind:"phone"|"desktop",addedAt}]`
- `POST api/members` `{username,displayName,plan,term}` → `{member, password}`，初始密码只在这一次返回
- `PATCH api/members/:id` `{plan?, term?:"month"|"forever", enabled?, displayName?}` → 新的 member。term 默认一个月，forever = 长期；member.expiresAt 为 null 就是长期（免费档一直是 null）。带 term 时同档同期也会重开一期（用于「续一个月」）。没有任意日期
- `POST api/members/:id/reset` → 本周用量清零
- 停用 = 暂停使用，档位和用量都留着；停用期间也能改档位
- 没有「重设密码」：中转站要求管理员当场验证身份，中控台做不了，页面上不放这个按钮

## 兑换码
- `GET api/codes`（可选 `?kind=membership|weekly_reset`）→ `[{id,kind,plan,createdAt,usedAt,usedBy,note,pending}]`，不含码本身
- `POST api/codes` `{kind,plan,count,note}`（默认会员卡 membership；weekly_reset 不绑定档位；1～200 张） → `{codes:["PINKIE-XXXX-XXXX-XXXX-XXXX"]}`，只显示这一次
- `DELETE api/codes/:id`，只能删没用过的

## 注册（邮箱 + 邀请码）
- `GET api/signup` → `{open, mailReady, mail:{host,port,account,from}}`；`PATCH api/signup` `{open}`。没填发信设置时开不了（409 NO_MAIL）
- `PUT api/signup/mail` `{host,port:465|587,account,password,from?,testTo}` → 同上。会先真的发一封测试邮件到 testTo，发成了才保存；失败返回的 message 直接显示。密码只写不读，每次改都要重填
- `GET api/invites` → `[{id,tail,room,used,note,enabled,createdAt}]`，tail 是码的后 4 位；`POST` `{room:1-1000,note}` → `{code}`，只显示这一次；`PATCH api/invites/:id` `{enabled}`；`GET api/invites/:id/people` → `[{username,at}]`

## 模型线路
- `GET api/channels` → `[{id,name,plans:["free",…],models:[…],enabled,latencyMs,testedAt,used}]`
- `POST api/channels/plans` `{tier, enabled, ids?}` → `{channels, updated:[id], skipped:[{id,name,reason}]}`，按列一键全选/清空某档位的线路（自动跳过仅自用线路）
- `PATCH api/channels/:id` `{enabled?, plans?, models?}` → 改后的线路。plans 是 `["free","plus","pro","max","dev"]` 的子集（可空），models 至少一个
- `POST api/channels/:id/test` `{model}` → `{ok,latencyMs,message}`

## 号池（来自 C.le.控制台 的能力）
- `GET api/pools` → `[{id:"gpt"|"workbuddy"|"aws",name,canLogin,canToggle,message?,accounts:[{id,name,plan,enabled,state:"ready"|"cooling"|"expired"|"off",quota:[{name:"5 小时"|"每周"|"积分",usedPercent,resetsAt}],resumesAt,checkedAt,message}]}]`
- WorkBuddy 号池的面板口令由中控台自己读、自己登录（见下面「WorkBuddy 号池」），页面上不问
- `PATCH api/pools/:pool/accounts/:id` `{enabled}`
- `POST api/pools/:pool/accounts/:id/refresh`
- `POST api/pools/:pool/login` → `{url,userCode?,loginId}`；`GET api/pools/:pool/login/:loginId` → `{state:"waiting"|"done"|"failed",message}`。不支持的号池返回 501

## 平台（新，替代「号池」；旧 `pools` 接口在新页面上线后删）
平台分两种：`kind: "account"` 里面是账号；`kind: "custom"` 里面是钥匙和模型：自定义兼容平台，或带 `maker`（`claude` / `gemini` / `codex` / `xai` / `vertex`）的官方钥匙，官方的没有地址，`models` 空就是全部。按钮照 `can` 和 `flow` 显示，没有的能力不显示。
- `GET api/platforms` → `{message, platforms:[…]}`。`message` 不空 = 平台内核没回应（老平台照样有）。
  账号平台：`{id,name,kind:"account",flow:"web"|"device"|null,can:{toggle,refresh,remove,edit,models,checkin?},message,checkinFailed?,ready,cooling,expired,off,total,windows:[{name,usedPercent,resetsAt}]}`。windows = 整个平台每个额度窗口的平均用量
  自定义平台：同上再加 `{baseUrl,enabled,keys:数量,models:[{name,alias}]}`
- `GET api/platforms/:id/accounts` → `{accounts:[{id,name,plan,enabled,state:"ready"|"cooling"|"expired"|"off",quota:[{name,usedPercent,resetsAt}],resumesAt,checkedAt,checking,message,priority,note,group,tags:[],success,failed,addedAt}]}`。额度在后面慢慢补，`checking` 为 true 时隔几秒再取一次；success / failed 可能是 null
- `PATCH api/platforms/:id/accounts` `{ids:[…], enabled?, group?, tags?, priority?, note?, proxyUrl?}` → `{done:[id], failed:[{id,message}]}`。一次最多 500 个；`can.edit` 为 false 的平台只能改 enabled / group / tags；代理只写不读
- `POST api/platforms/:id/accounts/refresh` `{ids}`、`POST api/platforms/:id/accounts/remove` `{ids}` → 同上
- `GET api/platforms/:id/models` → `{models:[…]}`
- `GET api/platforms/:id/aliases` → `[{name,alias,keep}]`；`PUT` `{aliases:[…]}` 整组替换，keep = 原名也保留
- 签到（目前只有 workbuddy）：`POST api/platforms/:id/accounts/checkin` `{ids}` → `{done,failed}`；账号带 `checkin:{auto:bool|null,at,ok:bool|null,message}`，`PATCH …/accounts` `{ids,autoCheckin}` 开关。auto = null 表示号池还没打补丁
- 加账号：`POST api/platforms/:id/login` `{realm?, proxyUrl?}` → `{loginId,url,userCode,flow}`；`GET api/platforms/:id/login/:loginId` → `{state:"waiting"|"done"|"failed",message}`，3 秒一问；`DELETE api/platforms/:id/login/:loginId` 取消未完成的会话。
  flow = device：显示 userCode，打开 url 填它。flow = web：打开 url 登录，最后浏览器会停在打不开的 localhost 页面，把整条地址（或 Claude `code#state` / xAI `code`）贴回来 → `POST api/platforms/:id/login/:loginId/callback` `{url}`（workbuddy 不用贴，返回 501）。支持 Kimi 国内版 (`cn`) / 国际版 (`intl`)、Google AI Ultra、以及可选登录代理（经 v8 `POST /oauth/auth-url`）
- 导入（`transfer.mjs` + `transfer-formats.mjs`）：`files:[{name,content}]` 最多 300 个文件、合计 4 MB、500 个账号。自动识别社区主流格式：桌面 C.le.控制台迁移包、CLIProxyAPI / CPAMC、Sub2API（含无 `type` 的 `{proxies,accounts}`）、`~/.codex/auth.json`、`~/.claude/.credentials.json`、CC-Switch、`~/.grok/auth.json`、Kimi CLI、Meta DCA、Devin、Copilot `hosts.json`/`apps.json`、谷歌 Vertex 服务账号、`kiro.rs` / `kiro-go`、Cursor `state.vscdb` / `WorkosCursorSessionToken`、Any2API `admin.json`、CSV/TSV、JSONL/NDJSON、Base64 JSON、以及分隔符/纯令牌行（自动去除密码字段并校验官方域名）。
  - `POST api/platforms/import/preview` `{files, platform?}` → `{items:[{platform,platformName,format,name,file,state:"new"|"exists"|"bad",message}]}`，什么都不写
  - `POST api/platforms/import` `{files, overwrite?, platform?}` → `{added:[{id,platform,name,updated?,message?}], skipped:[{platform,name}], failed:[{name,file,message}]}`。已有的默认跳过；覆盖时保留原来的优先级、备注、代理、停用状态
- 导出：`GET api/platforms/export-formats` → `{formats:[{id,name,ext,mime,desc}]}`；`POST api/platforms/export` `{platform?, ids?, format?}` → `{name,format,mime,count,failed,data?,text?}`。支持 7 种导出格式：`portable`（默认，桌面迁移包/数组）、`cpa`（CLIProxyAPI）、`sub2api`（Sub2API v1）、`client`（本机客户端）、`jsonl`、`csv`、`tokens`（纯令牌文本）。文件里有登录信息（代理地址不带），服务器上不落文件，记一条操作记录
- 扩展插件商店（GitHub 官方 CLIProxyAPI-Plugins-Store）：`GET api/plugins?refresh=1&target=main|extra` → `{plugins:[...], message}`；`POST api/plugins/install` `{id, target?}`；`DELETE api/plugins/:id?target=...`
- 自定义平台：`POST api/platforms/custom` `{name,baseUrl,keys:[…],models:["m"|{name,alias}]}`；`PATCH api/platforms/:id` 同字段可选，加 enabled；`DELETE api/platforms/:id`。钥匙只写不读
- 调度：`GET` / `PATCH api/platforms/settings` `{strategy:"turns"|"first"}`（轮流 / 用完一个再换）
- 从平台建线路：`POST api/channels` `{platform,name,models:[…],plans:[…]}` → `{channel, unpriced:[…]}`。unpriced 里的模型还没定价，会员用不了，要显示出来

## 记录
- `GET api/logs?before=<id>&member=<id>&kind=request|admin` → `{items:[{id,at,member,model,tokensIn,tokensOut,cost,seconds,ok,message}],next}`。kind=admin 是管理操作：`{id,at,who,what}`。每页 50 条

## 服务
- `GET api/services` → `[{id,name,ok,since,detail}]`、`{disk,memory}` 合在 `{services:[…],host:{diskPercent,memoryPercent},backupAt}`

字段要改先在这里改，再告诉对方。

## 参数（`#/params` 页）
保存后后端回读一遍，读到的和写的一样才算生效；不一样返回 502 `NOT_APPLIED`。
- `GET api/settings` → `{groups:[{id,name,error,items:[{id,label,type:"bool"|"int"|"num"|"text"|"choice",value,def,min,max,unit,choices,nullable,tier,pending}]}]}`；`PATCH api/settings` `{id,value}`（`nullable` 的给 null = 跟全局）
- `GET api/tiers`；`PATCH api/tiers/:id` `{weekly?, models?}`（null = 默认）；`POST api/tiers/:id/apply`：长期和免费会员重开一期换新额度 → `{done,skipped}`
- `GET api/prices` → 每百万 token 美元价；`PATCH` `{model,input,output}` 或 `{model,restore:true}`。分时价、按次价只读
- `GET` / `PUT api/prompt` `{enabled,text}`：总预设提示词，写进会员线路
- `GET` / `PUT api/payment` `{enabled,methods:[{name,account,note,qr}]}`
- 线路多了 `priority, weight, mapping:[{from,to}], maxOutput, prompt`，`PATCH api/channels/:id` 都能改

提示词和回复长度上限写在中转站线路的 `setting.system_prompt` 和 `param_override.operations`（`description` 是 `pinkie:prompt` / `pinkie:cap`），别人写的不动。
`pending` 不空 = 这一项要连接服务（cloud-link）认得才起作用，它的 `/health` 里要有 `features:["console-settings"]`。

## 插件内核（第二个内核，可共用）
主内核没有的平台装成 CLIProxyAPI 插件，放在另起的 `cpa-extra` 容器里。编译、固定提交、起停和配置见 `services/relay-platforms/`（`Dockerfile`、`config.example.yaml`、`README.md`）。

加一个插件改这几处：
1. `services/relay-platforms/Dockerfile`：加一段按提交拉取、测试、`-buildmode=c-shared` 编成 `<插件id>.so`，许可证拷进 `/out/licenses/`。
2. `config.example.yaml` 的 `plugins.configs.<插件id>`；来源和许可记进那里的 `README.md`。
3. `relay-platforms.mjs` 的 `EXTRA` 加 `{id, name, login: '<provider>-auth-url', flow}`。账号列表、启停、登录、建线路自动可用。
4. 导入导出要在 `relay-platforms.mjs` 里认字段（`classify`、`SECTIONS`、导出分支）；只收官方域名、代理一律丢掉，并写拒收测试。

中控台靠环境变量 `EXTRA_CORE_PASSWORD`（和插件内核的 secret-key 一样）、`EXTRA_CORE_BASE`（默认 `http://10.88.0.1:8318`）连它；不设就当没有。

和服务器上的 `wb-hub` 分工：`wb-hub` 照旧管它现有的号。插件内核是另一套登录，**同一批 WorkBuddy 号不要两边都放**（刷新令牌可能互相顶掉，没验过）。
停用：`podman rm -f cpa-extra`，去掉环境变量。内存上限 256 MB；硬盘约为主内核镜像加两个动态库，没量过。

## 仅自用的平台（Cursor、Qoder）
平台行带 `selfUse: true`：线路不能挂会员档位。后端在写线路的最底层拦（`self-use.mjs`：`cursor/` 模型、路由到它的、地址是 Qoder 容器的），返回 400「这个平台只能自己用，不能给会员。」；新线路放在中转站的 `default` 分组。
- 导入导出认 `{type:"cursor", access_token, refresh_token, email?}`；带非官方接口地址的不收。
- Qoder 的 `flow` 是 `token`：打开官网令牌页，把访问令牌从 `POST api/platforms/qoder/login/:loginId/callback` `{url: 令牌}` 交回来，只写不读。没有账号文件，不能导入导出。中控台配了 `QODER_PROXY_KEY` 才出现。

## WorkBuddy 号池

面板口令放在服务器上：环境变量 `HUB_PASSWORD`，或文件 `HUB_PASSWORD_FILE`（默认数据目录下的 `hub-password`）。
每次登录时读，掉线（401）自动重登一次；口令不对 5 分钟内不再试同一个。上线步骤见 `services/wb-hub/README.md`。

导入导出走 `workbuddy-transfer.mjs`（要号池打过补丁）：在 WorkBuddy 页面里导入时什么都按 WorkBuddy 认；总导入框只挑走迁移包的 `workbuddy` 分区和 WorkBuddy 备份。导出是桌面控制台的 `cle-workbuddy-accounts` 格式。同一批号不要同时放进 CodeBuddy。

## 1 + 2 免费模型聚合网关（`services/free-router/`）
把 **Tier 1 官方免费 Key 池**（OpenRouter `:free` / Groq / Cerebras / NVIDIA NIM / Gemini / GitHub Models / SiliconFlow 免费模型 / 智谱免费模型 / SambaNova / Mistral / Cohere / Vaaya / Requesty）与 **Tier 2 免 Key 通道**（Kilo Gateway / OVHcloud AI / Pollinations / LLM7）聚合成一条统一 OpenAI `/v1` 线路；强锁免费不扣费，429 自动换 Key、换源并降级免 Key 兜底。
- 中控台配置 `FREE_ROUTER_KEY`（默认地址 `FREE_ROUTER_BASE=http://10.88.0.1:8322`）即启用：`GET api/free-router`、`PATCH api/free-router/settings`、`PATCH api/free-router/providers/:id`、`POST api/free-router/providers/:id/keys`、`DELETE api/free-router/providers/:id/keys/:keyId`、`POST api/free-router/discover`、`POST api/free-router/probe`、`POST api/free-router/sync-channel`（一键创建/更新中转站里的单条「免费聚合」线路）。

## 豆包（小豆）原生协议池（`doubao.mjs`）
移植自桌面 C.le.控制台 `protocol_xiaodou.rs`，纯 HTTPS 免浏览器：
- 支持 3 种原生登录（`realms`：`qr` 手机扫码、`sms` 手机验证码、`cookie` Cookie 导入）；Cookie 经 AES-256-GCM 加密存库不回传。
- 支持实时查询套餐/赠送额度；配置 `DOUBAO_PROXY_KEY` 后开放 `/doubao/v1/models`、`/doubao/v1/chat/completions`（流式/非流式）、`/doubao/v1/images/generations`（生图）与 `/doubao/v1/videos/generations`（兼容 `/video/generations` 生视频），提供 `doubao-xiaodou`、`doubao-xiaodou-think`、`doubao-image`、`doubao-video` 四个模型，支持异步出图/出视频自动轮询 `recent_conv` 与高清原图/主视频流提取。

## Muse · Meta 与 ChatGPT · Dot 原生池（`muse-dot.mjs`）
移植自「叠号」（`multi-agent-account-manager`）的 `protocol_muse.rs` 与 `protocol_dot.rs`：
- **Muse · Meta (`muse`)**：Cookie 导入校验（`muse.ai/api/auth/check`）+ Next-Action 实时额度（自动发现最新 `fetchSubscriptionAction`），Cookie 经 AES-256-GCM 加密存库；如配 `MUSE_PROXY_BASE` + `MUSE_PROXY_KEY`（如 `muse2api` 边车）可直建线路。
- **ChatGPT · Dot (`dot`)**：OpenAI OAuth PKCE 网页登录 / Access Token / `auth.json` / ChatGPT Cookie 导入 + `/backend-api/wham/usage` 实时额度（5 小时/每周）+ 自动续期；配置 `DOT_PROXY_KEY` 后在 `/dot/v1/*` 提供原生 `/tbo` 房间 OpenAI 对话桥（`dot-agent`）。

## Cue · Manus 与 Hark 原生池（`cue-hark.mjs`）
移植自「叠号」的 `protocol_cue.rs` 与 `protocol_hark.rs`：
- **Cue · Manus (`cue`)**：支持桌面回调（`cuedev://` / `cue://`，带 nonce 校验）、Session Token 与 Cookie 导入；通过 Connect-RPC 验活与查询每日/额外积分额度（`UserInfo` / `GetAvailableCredits` / `GetFreeQuota`）；配置 `CUE_PROXY_KEY` 后在 `/cue/v1/*` 提供 Socket.IO v4 原生 OpenAI 对话桥（`cue-manus`、`cue-agent`）。
- **Hark (`hark`)**：Cookie 导入校验（`app.hark.com/api/auth/get-session`）+ `/api/billing/summary` 每日/每月额度；配置 `HARK_PROXY_KEY` 后在 `/hark/v1/*` 提供 `/api/messages/send` + `/api/sync/poll` 原生 OpenAI 对话桥（`hark-agent`）。

## Google Flow 原生池（`flow.mjs` + `flow-transfer.mjs`）
参考社区 `flow2api` 协议实现 Google Labs Flow（`labs.google` / `aisandbox-pa.googleapis.com`）全能力接入：
- **网页登录与导入导出**：支持打开 `labs.google/fx/tools/flow` 后粘贴浏览器 Cookie / `__Secure-next-auth.session-token` (ST) / `flow2api` JSON / Access Token (`ya29...`)，自动经 `/fx/api/auth/session` 换取与刷新 AT；支持按平台或全局导入导出（兼容 `flow2api` JSON、Cookie、桌面迁移包、CSV/JSONL/纯令牌）。
- **实时积分与档位**：直连 `/v1/credits` 查询剩余积分、`topUpCredits` 与 `userPaygateTier`（Free / AI Pro / AI Ultra），余额为 0 自动冷却轮换。
- **可选图片与视频模型**：配置 `FLOW_PROXY_KEY` 后在 `/flow/v1/*` 提供 `models`、`chat/completions`（流式/非流式）、`images/generations`、`videos/generations`（兼容 `/video/generations`），内置 7 个可选模型：`flow-imagen-4`、`flow-nano-banana`、`flow-nano-banana-pro`、`flow-veo-3.1-lite`、`flow-veo-3.1-fast`、`flow-veo-3.1-quality`、`flow-omni-1.2-flash`（可选配 `FLOW_UPSTREAM_BASE` 指向自建 `flow2api` 边车）。
