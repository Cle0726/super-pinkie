// K7-1b：社区 SKILL.md → 碧琪技能格式的纯函数转换（不读文件、不引依赖）。
// 只认开头 --- 之间的 YAML 头里的 `key: value` 与 `key:` 下的 `- item` / 缩进行。
const KEEP = new Set(['license', 'metadata', 'allowed-tools']);
const VALID_NAME = /^[a-z0-9-]+$/;
const FIELD = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*([^\n]*)$/;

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

// 服务端按 YAML 读取；仅在 description 的单行值需要时加双引号。
const DESCRIPTION_INDICATORS = '-?:,[]{}#&*!|>%@`';
const YAML_TYPED_DESCRIPTION = /^(?:~|null|true|false|[+-]?\.(?:inf|nan)|[+-]?(?:0x[0-9a-f]+|0o[0-7]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?))$/i;
const YAML_CONTROL = /[\x00-\x1f\x7f-\x9f\u2028\u2029\ufffe\uffff]/;

function unquoteDescription(value) {
  const text = value.trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    try { return JSON.parse(text); } catch { /* Keep the converter's fallback for non-JSON quoting. */ }
  }
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replace(/''/g, "'");
  }
  return unquote(value);
}

function quoteDescription(value) {
  if (!value || value !== value.trim() || DESCRIPTION_INDICATORS.includes(value[0]) ||
      /:(?:\s|$)|\s#|["'\\]/.test(value) || YAML_CONTROL.test(value) || YAML_TYPED_DESCRIPTION.test(value)) {
    return JSON.stringify(value).replace(/[\x7f-\x9f\u2028\u2029\ufffe\uffff]/g,
      char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  }
  return value;
}

// 只读取顶层 description 的 YAML 字面/折叠块，不解析标签、锚点或其他 YAML 结构。
const BLOCK_HEADER = /^description: +([|>])(?:([1-9])([+-])?|([+-])([1-9])?)?(?: +#[^\n]*)? *$/;
const indentOf = line => /^ */.exec(line)[0].length;

function foldDescription(lines, last) {
  const parts = [];
  let prev = -1;
  for (let i = 0; i <= last; i++) {
    if (!lines[i]) continue;
    if (prev < 0) parts.push('\n'.repeat(i));
    else {
      const extraIndent = /^[ \t]/.test(lines[prev]) || /^[ \t]/.test(lines[i]);
      const breaks = i - prev;
      parts.push(extraIndent ? '\n'.repeat(breaks) : breaks === 1 ? ' ' : '\n'.repeat(breaks - 1));
    }
    parts.push(lines[i]);
    prev = i;
  }
  return parts.join('');
}

function readDescriptionBlock(lines, start, header) {
  const indicator = header.match(BLOCK_HEADER);
  if (!indicator) return null;
  const [, style, firstIndent, lastChomp, firstChomp, lastIndent] = indicator;
  const chomp = lastChomp ?? firstChomp;
  let indent = Number(firstIndent ?? lastIndent ?? 0);
  if (!indent) {
    let leading = 0;
    for (let i = start; i < lines.length; i++) {
      const spaces = indentOf(lines[i]);
      if (spaces === lines[i].length) leading = Math.max(leading, spaces);
      else {
        if (spaces && spaces < leading) return null;
        indent = spaces;
        break;
      }
    }
    indent ||= leading || 1;
  }

  const content = [];
  let end = start;
  for (; end < lines.length; end++) {
    const line = lines[end];
    const spaces = indentOf(line);
    if (spaces < indent && spaces < line.length) {
      // 顶层键或浅缩进的注释结束该块；不猜测格式错误的缩进正文。
      if (line[spaces] !== '#' && (spaces || !FIELD.test(line))) return null;
      break;
    }
    content.push(line.slice(indent));
  }
  const last = content.findLastIndex(line => line.length > 0);
  const value = style === '|' ? content.slice(0, last + 1).join('\n') : foldDescription(content, last);
  const breaks = chomp === '+' ? content.length - Math.max(last, 0) : chomp !== '-' && last >= 0 ? 1 : 0;
  return {end, value: value + '\n'.repeat(breaks)};
}

// 解析：`key: value` 或 `key:` 后跟缩进的子行（含 `- item` 列表）；返回字段原名、值、原始行。
function parseFrontmatter(lines) {
  const fields = [];
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(FIELD);
    if (match) {
      const block = match[1] === 'description' && readDescriptionBlock(lines, i + 1, line);
      if (block) {
        fields.push({key: 'description', value: block.value, raw: lines.slice(i, block.end), block: true});
        current = null;
        i = block.end - 1;
        continue;
      }
      current = {key: match[1], value: match[1] === 'description' ? unquoteDescription(match[2]) : unquote(match[2]), raw: [line]};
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
  return Array.from(paragraph.join('\n')).slice(0, 120).join('');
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
    // 缩进的 --- 可能属于 YAML 块内容；只有顶格的标记算结束。
    const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === '---');
    if (end > 0) {
      fields = parseFrontmatter(lines.slice(1, end));
      bodyLines = lines.slice(end + 1);
    }
  }

  const dropped = [];
  const kept = [];
  let name = '';
  let descriptionField;
  for (const field of fields) {
    if (field.key === 'name') name = field.value;
    else if (field.key === 'description') descriptionField = field;
    else if (KEEP.has(field.key)) kept.push(field);
    else dropped.push(field.key);
  }
  if (!VALID_NAME.test(name)) name = slug(dirname);

  const body = bodyLines.join('\n').replace(/^\n+/, '').replace(/\s+$/, '');
  const description = descriptionField?.value || firstParagraph(body.split('\n'));
  // 原样输出有效块，避免向 YAML 顶层插入未缩进的描述正文。
  const descriptionLines = descriptionField?.block && descriptionField.value
    ? descriptionField.raw : [`description: ${quoteDescription(description)}`];
  const frontmatter = [`name: ${name}`, ...descriptionLines, ...kept.flatMap(field => field.raw)].join('\n') + '\n';
  return {name, description, frontmatter, body, dropped, text: `---\n${frontmatter}---\n\n${body}\n`};
}

export default convertSkill;
