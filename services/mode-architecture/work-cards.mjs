// 活儿卡：按这条消息是哪种活，把这种活最要紧的几步直接放到消息旁边。
//
// 为什么要有：常驻手册里写了「先读对应的打法」，小模型经常不读就动手（11-01、11-11 的隔离实测
// 都看到了）；让它多花一轮去读一份 8 千字的文件，它读了也记不全。卡片只有几百字、只讲这一种活、
// 不用它自己决定要不要看。大模型照卡片最后一行去读完整打法，做得更深。
//
// 纯函数，不依赖 OpenClaw，可单测。卡片的文字和 personas/*/playbooks 里的打法是同一套做法的
// 短版；改打法时一起改。证据门禁和档位不在这里，这里只提醒、不拦。
import path from 'node:path';
import {isDeckScript, isSlides, simpleVideoEdit} from './work-kinds.mjs';

// 写代码这一种活再分六种情况：做法差别大，混成一张卡小模型分不清该照哪条做。
const CODE_SITUATIONS = Object.freeze([
  ['review', /(?:帮我|给我)?(?:看看|看一下|检查|审查|review|评审|讲讲|讲一下|解释|读一下|读懂).{0,12}(?:代码|程序|脚本|函数|项目|仓库|实现|写得|pr\b)|(?:代码|程序|脚本|函数).{0,10}(?:有没有问题|有什么问题|对不对|怎么样|什么意思|是干嘛的|在干什么)|code\s*review/i],
  ['test', /(?:写|补|加|添加|完善).{0,8}(?:测试|单测|单元测试|用例)|测试覆盖|\b(?:unit\s*tests?|pytest|jest|vitest)\b/i],
  ['refactor', /重构|整理.{0,6}(?:代码|结构)|拆分|拆成|抽出来|抽成|简化.{0,6}(?:代码|逻辑)|优化.{0,6}(?:代码|结构|写法)|去重|refactor|clean\s*up/i],
  ['bug', /报错|出错|错误|bug|崩溃|闪退|跑不起来|运行不了|打不开|没反应|不生效|不工作|不对|失败|异常|修一?下|修复|修好|报\s*\d{3}|为什么|怎么回事|只.{0,4}一次|冲突|卡住|死循环|traceback|exception|error|undefined|\bnull\b|\bfix\b|\bfail/i],
  ['new', /(?:写|做|开发|搭|创建|生成|新建|弄|搞|整)(?:一个|个|一套|一份)?.{0,14}(?:脚本|程序|工具|小工具|命令行|爬虫|插件|服务|接口|项目|机器人|bot|cli|api)|实现(?:一个|个)|从零|从头|\bimplement an?\b/i],
  ['change', /./],
]);

export function codeSituation(prompt = '') {
  const text = String(prompt || '');
  return CODE_SITUATIONS.find(([, re]) => re.test(text))?.[0] || 'change';
}

// 办公活也要再分：PPT 和 Word 交的东西、验法都不一样；做图里只有海报这类带字的图、写作里只有文案邮件这类才有卡。
// 只是让碧琪看、总结、合并现成文件的，不给「怎么做」的卡。返回空就是不给，和以前一样。
const READ_ONLY = /看看|看一下|看下|读一下|读下|讲讲|讲一下|解释|总结一?下|概括|提取|讲了什么|说了什么|什么意思|识别|合并|拆分|拆开|压缩|解密|转成?(?:图片?|jpg|png)/i;
const MAKES = /做(?!什么)|写(?![得的])|改|排版|排一?下|拟|起草|生成|美化|调整|弄|重新|加(?!密)|换|润色|\b(?:make|write|create|build|design|draft|edit|fix|redo)\b/i;
const POSTER = /海报|封面|宣传[图单页]|传单|折页|首图|头图|横幅|易拉宝|展板|背景板|邀请函|请柬|请帖|喜帖|贺卡|明信片|广告图|活动图|[张幅].{0,12}(?:活动|优惠|宣传|促销|开业|招聘|打折|新品).{0,6}图|\b(?:poster|flyer|banner|cover)\b/i;
const COPY = /文案|配文|小红书|朋友圈|公众号|微博|推文|帖子|文章|邮件|消息|短信|微信|私信|留言|回复|话术|评语|评论|[写封].{0,8}信(?!息)|请假|检讨|启事|通知|祝福|贺词|标语|口号|广告[语词]|宣传语|slogan|简介|(?:自我|产品|商品|店铺|房源)(?:介绍|描述)|演讲稿|讲稿|发言稿|口播稿|逐字稿|台词|致辞|主持词|[周日月]报|总结(?!一?下)|写.{0,4}[段句].{0,2}话|\b(?:copy(?:writing)?|caption|email|article|post|tweet|speech|letter)\b/i;
const NOT_COPY = /翻译|翻成|译成|译为|校对|作文|论文|小说|故事|剧本|歌词|诗|[\d一二两三四五六七八九十几]\s*道.{0,10}题|\b(?:translate|proofread|poem|story|essay)\b/i;

// 「写个合同管理系统」「写个消息队列」说的是软件，不是文件也不是文字。
const SOFTWARE = /(?:管理|审批|办公)系统|软件|小程序|网页(?!版)|网站|代码|脚本|程序|功能|接口|组件|插件|队列|解析|数据库/;

const justReads = text => READ_ONLY.test(text) && !MAKES.test(text);
// 「顺便想想海报怎么设计」「PPT 怎么做好看」是在问思路，不是让她动手做；明说了「帮我写一封」的照给。
const HOW_TO = /怎么(?:设计|做|写|排|弄)|如何(?:设计|做|写|排|制作)/;
const HANDS_ON = /(?:帮我|给我|替我|请)[^，。,想]{0,4}(?:做|写|设计|画|排|弄|改|出)|(?:做|写|画|出|改|设计)(?:一[个份张篇封段套]|[个份张篇封段套])/;
const justAsks = text => HOW_TO.test(text) && !HANDS_ON.test(text);
const OFFICE = Object.freeze({
  document: text => SOFTWARE.test(text) || justReads(text) || justAsks(text) ? '' : isDeckScript(text) ? 'writing.copy' : isSlides(text) ? 'document.slides' : 'document.word',
  image_print: text => POSTER.test(text) && !justAsks(text) ? 'image_print.poster' : '',
  writing: text => COPY.test(text) && !NOT_COPY.test(text) && !justReads(text) && !justAsks(text) ? 'writing.copy' : '',
});

const CARDS = Object.freeze({
  'document.slides': {
    title: '做 PPT', book: 'documents-and-slides.md', again: '标题写结论、分几次生成、转成图片逐页看过再交',
    steps: [
      '先写故事线再做页面：一句话结论 → 3 到 5 个论点 → 每个论点的证据 → 最后一页写要大家做什么。学校、单位给了模板就在模板里做。',
      '一页只讲一个意思。标题写结论（「三季度销量涨了 23%」），不写「工作概述」。正文每页不超过 6 行、每行不超过 20 字，要讲的话放进演讲者备注。',
      '16:9，标题 28pt 以上，正文不小于 18pt。配色、标题位置、页边距整套一样。字体用微软雅黑、等线这类别人电脑上一定有的；标题用了特别的字体，备用 PDF 就一定要交。',
      '分几次生成：先做公共样式、封面和一页内容，跑出 .pptx 打得开，再每次加两三页、加一次跑一次。一口气写完整份容易中途断掉，什么都没留下。',
      '有数据就画图，要说的那一组上色，其他变灰。用户没给的名字、数字用【】括起来，不当成事实写。',
      '把要交的那个 .pptx 转成 PDF 再转成图片，用 read 一页一页看：有没有字出框、变方框，每页重点清不清楚。再用 pinkie_critique 挑最难看的几页，改完再比，最多三轮；转不了图就照实说没看过排版。',
      '交 .pptx 和一份备用 PDF（用户点名要网页版的按他说的交），说清【】里哪些要换成真的。有页数要求就数一遍。',
    ],
  },
  'document.word': {
    title: '做 Word、公文、表格文件', book: 'documents-and-slides.md', again: '用样式排版、没给的事实用【】标出、转成图片看过再交',
    steps: [
      '先定交什么：还要改的交 .docx，要打印、要投递的交 PDF，拿不准两样都给；只是发到群里的一段话，直接给文字。单位、学校有模板就在模板里填；论文、标书没给格式要求就问用户要。',
      '正文小四或五号、1.5 倍行距、首行缩进 2 字符，A4 带页码。标题用「标题 1/2/3」样式，不一处处手调字号。',
      '字体只用宋体、黑体、仿宋、微软雅黑、等线。python-docx 写中文要同时设 w:eastAsia，只设 font.name 中文会变样。',
      '公文（通知、请示、报告）：页边距上 37、下 35、左 28、右 26 毫米；标题二号小标宋，没有就宋体加粗并说一声；正文三号仿宋；依次写标题、主送机关、正文、落款、日期。不加配色和装饰。',
      '排班、签到、报名这类表：表头加粗、浅灰底，一页放得下，要手写的格子留够高；用户要 Excel 就交 .xlsx。',
      '没给的人名、日期、金额、经历不编，用【】标出来，交付时列给用户补。合同提醒一句重要的请专业人士看。',
      '把要交的那个文件转成图片，用 read 看：字体有没有被换、标题有没有孤零零掉在页底、表格有没有冲出页面。转不了图就照实说没看过排版。',
    ],
  },
  'writing.copy': {
    title: '写文案、邮件、讲稿', book: 'writing.md', again: '写具体、去掉空话、没给的用【】标出、读一遍再交',
    steps: [
      '先定四件事：给谁看、发在哪、看完要他做什么、多长。开场和语气已经选过的照着写，不再问第二遍；给了以前写的东西就学他的口吻。',
      '第一句就说事。文案从最有画面的那句开始；邮件主题一句话说清（「请周五前确认 11 月排班」），第一段就是请求或结论，最后写下一步和时间。',
      '写具体的：「第一口是焦糖，咽下去才是咖啡的苦」，不写「味道很好」。一篇只要一个目的。',
      '长短照地方来：小红书标题 20 字内、分短段、3 到 5 个标签；朋友圈一两句；讲稿按每分钟 200 到 250 字。广告不用「最」「第一」「100%」。',
      '没给的价格、地址、日期、优惠、原因不编，用【】标出来，交付时提醒换成真的。',
      '写完删一遍：「在当今」「赋能」「打造」「总之」、硬凑的三个并列、每段一个 emoji、不影响意思的形容词。',
      '从头读一遍，拗口的改掉；有字数、条数要求就真的数。直接给能复制的正文，发不发由用户定。',
    ],
  },
  'image_print.poster': {
    title: '做海报、封面、宣传图', book: 'images-and-print.md', again: '底图不带字、中文用代码排、原尺寸和小图都看过再交',
    steps: [
      '先定尺寸和唯一的主角。小红书、朋友圈竖图 1080×1440，抖音封面 1080×1920，公众号封面 900×383；要印的按毫米做，四边各加 3 毫米出血，300dpi。风格已经选过的照着做，不再问第二遍。',
      '底图和文字分开做。先用 image_generate 出底图：写清主体、风格、色调、哪一块留空，再写上「不要任何文字」。不让它写中文，会写错字。',
      '打开底图看手指、脸、产品形状和假文字，有毛病就重新生成。',
      '中文用 HTML 排在底图上，按目标尺寸截图。字分三级：大标题、一行卖点、一小行日期地址价格，相邻两级至少差一倍；字体最多两种。',
      '字放在干净的地方，四边留出 5%。颜色和字体照定好的方向走，全图一套。',
      '店名、日期、价格、地址照用户给的一个字一个字核对；没给的不编，用【】标出来并告诉用户。',
      '用 read 看原尺寸，再缩到 300 像素宽看一次：主角和标题还认得出吗？用 pinkie_critique 挑最难看的几处，改完再比，最多三轮。交 PNG，要印的交 PDF，说一句字体能不能商用。',
    ],
  },
  audio: {
    title:'音轨提取与转换', book:'motion-and-video.md',
    steps:[
      '只交付声音。先用 ffprobe 看原文件的音轨、语言和时长。没有音轨就说明原因，不合成假音轨。',
      '用 FFmpeg -map 选定音轨、-vn 去掉画面，另存新文件。容器兼容时直接复制音轨，否则转成用户指定的格式。',
      '对输出文件运行 ffprobe -v error -show_streams -show_format -of json "输出路径"，核对音轨、声道、时长和截断情况。',
    ],
  },
  video_motion: {
    title: '代码视频与剪辑', book:'motion-and-video.md',
    steps: [
      '先定画幅、平台、时长、目标观众和唯一记忆点。运行同目录 video-studio.mjs check，只选能跑通的小样路线。剪现有素材用 FFmpeg，不为裁切或转码重做整片。',
      '原创先写有因果转折的脚本和三栏分镜（画面/声音/帧）。逐镜设计主体动作、景别、运镜起止、焦点、遮挡与下一镜的衔接。去掉字幕还要看得懂；不拿标题轮播、线条和静图缩放当成片。',
      '用 node video-studio.mjs init 新目录，按题重写 shots.json 和 model.py。先量旁白与配乐，beatTimes 写真实拍点，hitBeat 对齐动作峰值和音效，cutBeat 对齐切镜。plan 新目录/shots.json 后按 timeline.json 驱动 Blender 建模与连续帧或真实运动素材，再在 Remotion 合成。',
      '做两种有实质差异的短样：换构图、镜头运动、叙事节奏，不只换色。同一时间点并排看；3D 另看正面、侧面、俯角和材质高光。选更清楚的方向，先修最差一镜再渲全片。',
      '样片、母带各运行 node video-studio.mjs qc 成片.mp4 [对比版.mp4] [timeline.json]。read 打开每张总览图，查开头两秒、切点前后、尾帧；缩小看字幕遮挡，静音看叙事，单听人声和节拍。报告不是看过：按时间点修复再复测。',
    ],
  },
  'code.change': {
    title: '在已有项目里改代码',
    book: 'coding.md',
    steps: [
      '先看现场：列顶层目录，读包清单里的脚本段和 README，找到真实的启动、测试命令；读不到就说没找到，不编命令。有 git 先 git status。',
      '改之前先用 run_tests 把现有测试跑一遍：它会记下基线（原来过几条、失败几条），改完再跑时直接告诉你哪些是这次弄坏的。',
      '用 code_search 从用户看得见的字（界面文字、报错原文、接口地址）搜到要改的地方；大文件先用它的 outline 看大纲。把那个函数完整读完，再读一个调用它的地方。',
      '找一个项目里已有的同类写法照着写：命名、目录、报错方式、用的库都跟它一样。库的用法先查装的版本，不凭记忆。',
      '一次改一件事，改完就跑。改已有文件用 code_edit：先读到要改的那段，照原文给 old_text；对不上时它会给出文件里最像的一段，照那段重来，不整份重写别人的大文件。',
      '改函数的参数、返回值或名字之前，先用 code_refs 查出它的定义和每个调用处，一处不漏地改掉；同类问题有几处就找出几处。',
      '改完先用 code_check 查到没有错误；最后一次改动之后必须再用 run_tests 跑一次（没有测试就真运行一次）并读完结果，照真实条数汇报。只做到哪一步就只说到哪一步，不说「应该可以」。',
    ],
  },
  'code.new': {
    title: '从零写一个程序',
    book: 'coding.md',
    steps: [
      '技术我来选：用户电脑上最容易跑起来的那个（双击能开的网页，或 Python 脚本）；交付时一句话说为什么。不问用户用什么语言。',
      '一个项目一个文件夹，代码、测试、数据分开；git init；密钥和依赖目录写进 .gitignore。',
      '先跑通最短的一条路（能输入、能看到结果、关掉再开数据还在），验证过再一样一样加功能，每加一样跑一次。',
      '依赖能不加就不加；要加就写进依赖清单并装进项目自己的环境，不往系统里装。',
      '有计算和数据处理就写测试：正常的、空的、边界上的、格式不对的；故意改错一处确认测试会失败。',
      '路径用库来拼，读写文件写明 utf-8，Mac 和 Windows 都要能跑。',
      '配一个双击就能启动的文件和十行以内的 README，自己照着从头启动一遍再交。',
    ],
  },
  'code.bug': {
    title: '修 bug',
    book: 'debugging.md',
    steps: [
      '先复现：自己把出错的那一步跑一遍，亲眼看到错误。复现不了先别改。',
      '读完整的报错原文：Python 看最后一行和最后一个指向自己代码的位置；Node 看第一个 Error。',
      '只想一个最可能的原因，用最小的动作验证它（打印那个变量、单跑那一行、查装的版本），验证对了再改。',
      '改根因，只改这一处。不用 try/catch 或默认值把错误盖住，不为了变绿去改测试或跳过测试。',
      '重跑出错的那一步看到成功，再用 run_tests 跑全部测试，确认没有新弄坏的；能加一条防止它再坏的测试就加。',
      '用 code_search 搜一下项目里有没有同样写法的地方，一起改或者告诉用户在哪。',
      '同一个办法失败两次就换思路：查官方文档、读库的源码、缩成最小的例子。',
    ],
  },
  'code.test': {
    title: '写测试、补测试',
    book: 'coding.md',
    steps: [
      '先看项目里已有的测试怎么写、放在哪，照它的样子写；先用 run_tests 把现有测试跑一遍。',
      '先读懂被测的代码真正的行为，再写；测的是「应该怎样」，不是把现在的输出抄下来当答案。',
      '每个函数至少覆盖：正常的、空的、边界上的（0、负数、超长、重复）、格式不对的、出错的那条路。',
      '每条测试只验一件事，名字写清在验什么；不依赖网络、当前时间和别的测试留下的数据。',
      '写完故意把被测代码改错一处，确认测试真的会失败，再改回来。',
      '测试暴露出代码的真问题时，告诉用户并修代码，不把测试改成迁就错误的样子。',
      '最后用 run_tests 跑全部测试，报出通过和失败的真实条数。',
    ],
  },
  'code.refactor': {
    title: '整理、重构代码',
    book: 'coding.md',
    steps: [
      '行为一点不能变。先用 run_tests 跑测试，全绿才开始；没有测试就先给要动的部分补几条，或者记下一组真实的输入输出当对照。',
      '先说清这次整理的范围和不动什么；不借机加功能、升级依赖、改格式。',
      '一小步一小步来（改一个名字、抽一个函数、挪一个文件），每一步之后都用 run_tests 跑一次，出现「这次弄坏的」就先修回来。',
      '改名和挪文件之前用 code_refs 查出每个引用它的地方，改完再查一次旧名字确认没有剩下的；再用 code_check 查一遍。',
      '删代码之前用 code_refs 确认确实没人用；拿不准就留着并告诉用户。',
      '做完对比整理前后的输出是一样的，再读一遍全部改动。',
    ],
  },
  'code.review': {
    title: '看代码、讲代码',
    book: 'code-review.md',
    steps: [
      '能跑就先跑一遍（run_tests，或者一组普通输入），跑出来的错比读出来的猜测可靠。',
      '按顺序看：对不对 → 边界（空的、超大的、重复的、格式不对的）→ 会不会弄坏别的 → 安全 → 错误处理 → 可读性。',
      '只报有把握的问题：每个都要说得出「什么输入下、会出什么错」，最好写两三行例子真的跑出来。',
      '看着怪但没错的、只是写法不同的，不报成错。认真看过没发现问题就说没发现，不凑数。',
      '每个问题给三样：在哪（文件和行）、怎么会出错、怎么改（给出改好的那几行）。按严重程度排。',
      '用户只让看、没让改：只指出，不动他的文件。',
    ],
  },
  debugging: {
    title: '排错',
    book: 'debugging.md',
    steps: [
      '先复现，亲眼看到错误；读完整的报错原文，记下关键的一两行。',
      '只想一个最可能的原因，用最小的动作验证它，对了再改；错了换下一个。',
      '「找不到命令」「没有这个属性」「不是函数」这类先查装没装、装的是哪个版本，不猜。',
      '改根因，只改这一处；不把错误盖住。',
      '重跑出错的那一步看到成功才算好了。',
      '同一个办法失败两次就换思路，不原地重试第三次。',
      '跟用户说的时候用大白话：是什么原因、我怎么修的、现在好了没有。',
    ],
  },
  web_ui: {
    title: '做网页、界面、小工具',
    book: 'web-and-ui.md',
    steps: [
      '做成双击就能打开的页面，不依赖外网（库下到本地）；已有风格就在那套风格里做。',
      '用真内容做，不用「标题一」「示例文字」占位。',
      '先做出能点的最小一版，跑通主要的那个操作，再加别的。',
      '做完用截图工具截桌面和手机两种宽度，把截图打开亲眼看；同时看浏览器控制台有没有红字。',
      '把主要的操作真的点一遍：输入、保存、刷新后数据还在、输错时有提示。',
      '新做或大改的，用 pinkie_critique 挑最难看的几处，改完再比，最多三轮；小改看一眼就行。看法照 playbooks/design-review.md。',
      '交付时说怎么打开、数据存在哪，附上截图。',
    ],
  },
  data_charts: {
    title: '处理数据、做图表',
    book: 'data-and-charts.md',
    steps: [
      '先看数据本身：读前几行，数一数行数，看每一列是什么、有没有空的、重复的、格式不统一的。',
      '原文件不动，结果另存一份新文件。',
      '清洗的每一步都说得出规则；删掉或改掉了多少行要数出来告诉用户。',
      '算出来的总数拿另一种算法或手算几行对一遍；数字不凭感觉写。',
      '图表的标题写结论（「三月支出比二月多两成」），不写题目；坐标轴有单位；一张图只讲一件事。',
      '生成的表格和图打开亲眼看：中文有没有变方框、数字对不对得上。',
    ],
  },
  automation: {
    title: '自动化、批量处理',
    book: 'automation.md',
    steps: [
      '先在一份复制出来的小样上跑，不直接动用户的真文件。',
      '会删除、移动、覆盖的操作，先只打印「打算怎么动」的清单，看过没问题再真做。',
      '批量处理要能重复跑：跑到一半断了，再跑一次不会重复处理、不会弄乱。',
      '每个文件单独处理、单独记成败；一个出错不影响其他的，最后报出成功几个、失败几个、失败的是哪些。',
      '说了「自动」就要真的自动：关掉界面后还在跑的才算，要验证这一点。',
      '常驻后台、开机自启这类要先问用户，并给一键停止和卸载的办法。',
    ],
  },
});

export const CARD_IDS = Object.freeze(Object.keys(CARDS));

// 活儿分类器（work-kinds.mjs）是给档位和证据门禁用的，认得保守：「实现一个 LRU 缓存」「加个暗色模式」
// 「add pagination to the users endpoint」都会落到「简单问答」（11-11 试了 19 条常见的编程请求，10 条如此）。
// 门禁那边宁可漏认；卡片只是提醒，认错一次的代价是多几百字，所以项目模式里这里认得宽一些。
const STRONG_CODE = /代码|函数|接口|组件|仓库|源码|单测|单元测试|重构|编译|构建|依赖|报\s*\d{3}|合并冲突|\b(?:repo|endpoint|api|bug|refactor|implement|function|class|component|commit|merge|branch|unit\s*tests?)\b|\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|kt|swift|c|h|cpp|cs|rb|php|vue|svelte|sql|sh|ps1|json|ya?ml|toml|css|scss|html)\b/i;
const LOOSE_CODE = /脚本|程序|项目|功能|实现|模式|页面|按钮|循环|变量|数组|字段|数据库|命令行|README|跑起来|升级到|迁移|\b(?:add|fix|update|remove|rename|write|create|build|run|test|tests|script|page|button|feature|loop|error)\b/i;
const CHANGE_VERB = /加个|加一个|加上|添加|新增|改一?下|改成|改为|换成|去掉|删掉|实现|写个|写一个|做个|做一个|升级|迁移|优化|修|解决|怎么跑|为什么|怎么回事|\b(?:add|fix|update|remove|rename|write|create|build|implement|make|why|how)\b/i;
const CODE_ADJACENT = new Set(['code', 'debugging', 'automation', 'web_ui', 'app_game_ai']);

// 这条消息该给哪张卡。没有卡的种类返回空。
export function pickCard(kinds = [], prompt = '', {mode = ''} = {}) {
  const text = String(prompt || '');
  if (kinds[0] === 'video_motion' || kinds[0] === 'audio') return kinds[0];
  if (mode === 'project' && text.trim().length >= 4) {
    const unsure = !kinds.length || kinds.every(kind => kind === 'simple' || kind === 'pending');
    // 没认出种类：说法像在要改代码的，按写代码给卡。
    if (unsure && (STRONG_CODE.test(text) || (LOOSE_CODE.test(text) && CHANGE_VERB.test(text)))) return `code.${codeSituation(text)}`;
    // 认成了别的活（「给这个项目加一个导出 CSV 的功能」被认成做表格），但明说了是在代码里动手。
    if (!unsure && !kinds.some(kind => CODE_ADJACENT.has(kind)) && STRONG_CODE.test(text) && CHANGE_VERB.test(text)) return `code.${codeSituation(text)}`;
  }
  for (const kind of kinds) {
    if (kind === 'code') return `code.${codeSituation(text)}`;
    const id = OFFICE[kind] ? OFFICE[kind](text) : kind;
    if (kind !== 'video_motion' && CARDS[id]) return id;
  }
  return '';
}

// 日常办公活的另一批说法：「做个班级值日排班表」「写个放假通知」「写封辞职信」，分类器（给门禁用，认得保守）
// 会落到「简单问答」或「其他动手的活」。和项目模式的写代码一样，只在给卡和配技能时认得宽一些，门禁不变。
const ASKS_ABOUT = /怎么|如何|什么是|是什么|什么意思|有什么|区别|为什么|哪[个种里些]|^(?:你|您)?(?:会|能|可以|能不能|可不可以)(?!.{0,3}(?:帮|给|替)).*(?:吗|么|不)[?？。\s]*$/;
const EVERYDAY = Object.freeze([
  ['image_print', /(?:做|弄|设计|画|出|整).{0,12}(?:请柬|请帖|喜帖|背景板|展板)|(?:做|弄|设计|画|出|整).{0,4}[张幅].{0,12}(?:活动|优惠|宣传|促销|开业|招聘|打折|新品).{0,6}图/],
  ['document', /(?:做|弄|排|画|整|出|设计|生成).{0,12}(?:值日|排班|值班|课程|作息|座位|签到|登记|报名|申请|考勤|日程|行程|安排|计划)表|(?:做|写|弄|排|出).{0,10}(?:节目单|报价单)/],
  ['document', /(?:写|拟|起草|出|做|弄).{0,12}(?:公文|通知(?![栏我他她你]|中心|权限|推送|大家|一[声下])|请示|批复|公函|会议纪要|合同|协议|规章|制度|申请书)|(?:写|出|做|开).{0,8}(?:在职|离职|收入|工作|实习|居住|在读|学籍)证明|(?:排|调|改).{0,8}论文.{0,4}(?:格式|排版)|(?:写|做|出|排).{0,16}(?:\bword\b|docx)/i],
  ['writing', /(?:写|拟|起草|发|回|编|改).{0,12}(?:(?<![微通自相迷])信(?![息用号])|启事|消息|短信|私信|留言|话术|评语|(?:产品|商品|店铺|房源)(?:介绍|描述))|(?:发|回).{0,6}微信|写.{0,4}[段句].{0,2}话/],
]);
function everydayKind(kinds, prompt) {
  const text = String(prompt || '');
  // 「开个在职证明」会因为「证明」两个字被当成数学题。
  const proof = kinds.length === 1 && kinds[0] === 'standard_answer' && /开.{0,8}证明/.test(text);
  if (!proof && !(kinds.length && kinds.every(kind => kind === 'simple' || kind === 'craft'))) return '';
  if (text.length > 400 || ASKS_ABOUT.test(text) || SOFTWARE.test(text)) return '';
  return EVERYDAY.find(([, re]) => re.test(text))?.[0] || '';
}

const seenBySession = new Map();
const MAX_SESSIONS = 400;

// 压缩之后卡片正文已经不在上下文里了，下一条消息重新给完整版。
export function forgetCards(sessionKey = '') {
  if (sessionKey) seenBySession.delete(sessionKey);
  else seenBySession.clear();
}

export function workCardBlock(kinds = [], prompt = '', {mode = '', sessionKey = '', playbookRoot = ''} = {}) {
  if (mode === 'none') return '';
  const id = pickCard(kinds, prompt, {mode});
  if (id === 'video_motion' && !/动画|视频|成片|短片|片头|片尾|转场|分镜|宣传片|转台|渲染|manim|remotion|blender|mp4|video/i.test(prompt)
      && /只做|音频|配乐|配音|旁白|字幕|声音|音乐|音效|bgm/i.test(prompt)) return '';
  const card = CARDS[id];
  if (!card) return '';
  const book = playbookRoot ? path.join(playbookRoot, 'playbooks', card.book) : `playbooks/${card.book}`;
  let seen = null;
  if (sessionKey) {
    seen = seenBySession.get(sessionKey);
    if (!seen) {
      if (seenBySession.size >= MAX_SESSIONS) seenBySession.delete(seenBySession.keys().next().value);
      seenBySession.set(sessionKey, seen = new Set());
    }
  }
  // 同一个会话里同一张卡只给一次完整版，之后只提一行，省下每轮重复的字数。
  if (seen?.has(id) && id !== 'video_motion') return `【这件活：${card.title}】照这个会话前面给过的那张要点卡做（${card.again || '先看现场、小步改、改完真的跑过再说完成'}）。完整做法：${book}`;
  seen?.add(id);
  const lines = [`【这件活：${card.title}】系统按这条消息认出的种类给的要点，照着做；这是做法，不用念给用户听。`];
  const trim = id === 'video_motion' && simpleVideoEdit(prompt);
  const steps = trim ? [
    '只做指定的编辑。先用 ffprobe 查原文件，用 FFmpeg 输出新文件，不覆盖原片；能无损封装就不重编码，精确剪切要核对首尾。',
    '用 node video-studio.mjs qc 成片.mp4 检查时长、画幅、音轨和切点，用 read 打开总览图。与用户要求和原片对照，确认同步、没有误裁。',
  ] : card.steps;
  steps.forEach((step, index) => lines.push(`${index + 1}. ${step}`));
  if (id === 'video_motion' && !trim) {
    const routes = ['代码合成首选已有 Remotion/React 时间线；已有 HTML 工程可沿用 HyperFrames，别两套都装。'];
    if (/3d|三维|建模|产品|实拍|渲染|blender/i.test(prompt)) routes.push('写实主镜：Blender 参数建模、倒角与三点光，重复物用几何节点；试单帧再定 GPU/CPU。');
    if (/粒子|科幻|风格化|光效|星空|转场|3d|三维|three/i.test(prompt)) routes.push('轻量 3D 用 Three.js；GLSL 做背景，时间只取 frame/fps。');
    if (/公式|原理|科普|数学|manim/i.test(prompt)) routes.push('原理用 Manim 分段出图，核对符号。');
    if (/数据|统计|曲线|图表|d3/i.test(prompt)) routes.push('D3 映射真实数据、标单位来源。');
    if (/配音|字幕|旁白|配乐|节奏|卡点|音效|口播/i.test(prompt)) routes.push('TTS 实测时长，faster-whisper 校字幕；MIDI、音效按节拍表，混音压低伴奏。');
    lines.push(routes.join(''));
  }
  lines.push(`要做深、或者碰到上面没写的情况，读完整做法：${book}`);
  return lines.join('\n');
}

// 技能路由用的种类：分类器（给门禁用，认得保守）把编程请求留成「简单问答」时，项目模式里按写代码来路由，
// 这样技能、等待清单、打法指路都跟得上；日常办公活的另一批说法（everydayKind）同理，各模式都算。只用在路由上；档位和证据门禁仍然用分类器原来的结果，不受影响。
export function routingKinds(routed = {}, prompt = '', {mode = ''} = {}) {
  const kinds = routed.kinds || [];
  const card = mode === 'project' && !kinds.some(kind => CODE_ADJACENT.has(kind)) ? pickCard(kinds, prompt, {mode}) : '';
  if (!card.startsWith('code.')) {
    const everyday = everydayKind(kinds, prompt);
    return everyday ? {...routed, kind: everyday, kinds: [everyday], everyday: true} : routed;
  }
  // 一律按 code 路由：修 bug 的情况由 code.bug 那张卡（指向 debugging.md）接住，比通用的排错卡更贴写代码。
  const rest = kinds.filter(kind => kind !== 'simple' && kind !== 'pending');
  return {...routed, kind: 'code', kinds: ['code', ...rest]};
}
