# K7-1b：SKILL.md 字段转换规则

纯函数 `services/mode-architecture/skill-convert.mjs` 的 `convertSkill(text, dirname)`，把社区 SKILL.md 转成碧琪技能格式：输出 `{name, description, frontmatter, body, dropped, text}`。`text` 是改写后的完整 SKILL.md（头 + 正文）。

| 原字段 | 碧琪字段 | 规则 |
|---|---|---|
| `name` | `name` | 只许小写字母、数字、短横线；有大写、空格、中文或缺失时，从目录名生成（小写、非字母数字转短横线、去首尾短横线；空则 `skill`） |
| `description` | `description` | 普通纯文本单行不加引号；遇 YAML 特殊字符、首尾空白、控制字符或易被识别为非字符串的值，用双引号与 JSON 兼容的转义。已有有效字面/折叠块原样输出；缺失时取正文第一段（跳过开头空行和标题、保留段内换行）的前 120 个 Unicode 码点 |
| `license` | `license` | 原样保留（含值里的引号） |
| `metadata` | `metadata` | 原样保留，含下面缩进的子行 |
| `allowed-tools` | `allowed-tools` | 原样保留，含 `- item` 列表和缩进子行 |
| 其他任意字段 | 无 | 从头里去掉，不报错；原字段名按出现顺序记进 `dropped` |
| `---` 头 | `frontmatter` | 只解析开头的 `---` 到下一个 `---`；支持 `key: value` 和 `key:` 下的缩进行，不引 YAML 依赖；无头时视为空头 |
| 正文 | `body` / `text` | 去掉首尾空行，原样保留；`text` 重新拼成 `---\n头---\n\n正文\n` |
| `\r\n` 换行 | 全文 | 统一转成 `\n`，输出中不留 `\r` |
