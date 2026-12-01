// K7-1b：社区 SKILL.md → 碧琪技能格式的纯函数转换（不读文件、不引依赖）。
// 只认开头 --- 之间的 YAML 头里的 `key: value` 与 `key:` 下的 `- item` / 缩进行。
const KEEP = new Set(['license', 'metadata', 'allowed-tools']);
const VALID_NAME = /^[a-z0-9-]+$/;
const FIELD = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/;

function slug(value) {
  const name = String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return name || 'skill';
}

function unquote(value) {
  const text = value.trim();
  if (text.length >= 2 && ((text[0] === '"' && text.at(-1) === '"') || (text[0] === "'" && text.at(-1) === "'"))) {
    return text.slice(1, -1);
  }
  return text;
}

// 解析：`key: value` 或 `key:` 后跟缩进的子行（含 `- item` 列表）；返回字段原名、值、原始行。
function parseFrontmatter(lines) {
  const fields = [];
  let current = null;
  for (const line of lines) {
    const match = line.match(FIELD);
    if (match) {
      current = {key: match[1], value: unquote(match[2]), raw: [line]};
      fields.push(current);
    } else if (current && /^[ \t]+\S/.test(line)) {
      current.raw.push(line);
    } else {
      current = null;
    }
  }
  return fields;
}

// 正文第一段：跳过开头的空行和标题行，取到下一个空行为止；按 Unicode 码点截 120 个字。
function firstParagraph(bodyLines) {
  const paragraph = [];
  let started = false;
  for (const line of bodyLines) {
    if (!line.trim()) {
      if (started) break;
      continue;
    }
    if (!started && /^#{1,6}[ \t]/.test(line)) continue;
    started = true;
    paragraph.push(line.trim());
  }
  return Array.from(paragraph.join('')).slice(0, 120).join('');
}

/**
 * 把 SKILL.md 文本转成碧琪技能格式。
 * @param {string} text 原 SKILL.md 全文
 * @param {string} dirname 技能目录名（name 不合法时用它生成）
 * @returns {{name: string, description: string, frontmatter: string, body: string, dropped: string[], text: string}}
 */
export function convertSkill(text, dirname = '') {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  let fields = [], bodyLines = lines;
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
    if (end > 0) {
      fields = parseFrontmatter(lines.slice(1, end));
      bodyLines = lines.slice(end + 1);
    }
  }

  const dropped = [];
  const kept = [];
  let name = '';
  let description = '';
  for (const field of fields) {
    if (field.key === 'name') name = field.value;
    else if (field.key === 'description') description = field.value;
    else if (KEEP.has(field.key)) kept.push(field);
    else dropped.push(field.key);
  }
  if (!VALID_NAME.test(name)) name = slug(dirname);

  const body = bodyLines.join('\n').replace(/^\n+/, '').replace(/\s+$/, '');
  if (!description) description = firstParagraph(body.split('\n'));

  const frontmatter = [`name: ${name}`, `description: ${description}`, ...kept.flatMap(field => field.raw)].join('\n') + '\n';
  return {name, description, frontmatter, body, dropped, text: `---\n${frontmatter}---\n\n${body}\n`};
}

export default convertSkill;
