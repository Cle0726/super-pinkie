// K7-1b：社区 SKILL.md 转碧琪技能格式的纯函数测试。
import assert from 'node:assert/strict';
import test from 'node:test';
import {convertSkill} from '../services/mode-architecture/skill-convert.mjs';

test('正常头：保留 name/description/license/metadata，丢掉其余字段并记录', () => {
  const input = [
    '---',
    'name: archify',
    'description: "画架构图的一整套做法"',
    'license: Apache-2.0',
    'metadata:',
    '  version: "3.2"',
    '  author: tt-a1i',
    'disable-model-invocation: true',
    '---',
    '# Archify',
    '',
    '照着正文做。',
  ].join('\n');
  const out = convertSkill(input, 'archify');
  assert.equal(out.name, 'archify');
  assert.equal(out.description, '画架构图的一整套做法');
  assert.deepEqual(out.dropped, ['disable-model-invocation']);
  assert.match(out.frontmatter, /^name: archify\ndescription: 画架构图的一整套做法\n/);
  assert.match(out.frontmatter, /license: Apache-2\.0/);
  assert.match(out.frontmatter, /metadata:\n  version: "3\.2"\n  author: tt-a1i/);
  assert.doesNotMatch(out.frontmatter, /disable-model-invocation/);
  assert.match(out.body, /^# Archify/);
  assert.equal(out.text, `---\n${out.frontmatter}---\n\n${out.body}\n`);
});

test('没有头：整篇当正文，名字从目录名生成，描述取正文第一段', () => {
  const input = '# 画图\n\n这是第一段，讲清楚做什么。\n\n## 步骤\n\n第二步。\n';
  const out = convertSkill(input, 'My Cool Skill');
  assert.equal(out.name, 'my-cool-skill');
  assert.equal(out.description, '这是第一段，讲清楚做什么。');
  assert.deepEqual(out.dropped, []);
  assert.equal(out.body, '# 画图\n\n这是第一段，讲清楚做什么。\n\n## 步骤\n\n第二步。');
  assert.match(out.text, /^---\nname: my-cool-skill\n/);
});

test('name 有大写/空格/中文时不许用，改从目录名生成', () => {
  const input = '---\nname: My Skill 名字\ndescription: 用法\n---\n\n正文。\n';
  assert.equal(convertSkill(input, 'my_skill.dir').name, 'my-skill-dir');
  assert.equal(convertSkill(input, '!!!').name, 'skill');
  assert.equal(convertSkill('---\nname: valid-name2\n---\n正文', 'other').name, 'valid-name2');
});

test('缺 description：取正文第一段前 120 个字，跳过空行和标题', () => {
  const long = '一二三四五六七八九十'.repeat(15);
  const out = convertSkill(`---\nname: demo\n---\n\n# 标题\n\n${long}\n\n后面的段落。\n`, 'demo');
  assert.equal(out.description, Array.from(long).slice(0, 120).join(''));
  assert.equal(Array.from(out.description).length, 120);
  assert.doesNotMatch(out.frontmatter, /后面的段落/);
  assert.equal(convertSkill('---\nname: demo\n---\n', 'demo').description, '');
});

test('列表字段：allowed-tools 原样保留，未知列表字段记进 dropped', () => {
  const input = [
    '---',
    'name: demo',
    'description: 用法',
    'allowed-tools:',
    '  - Read',
    '  - Bash(git:*)',
    'tags:',
    '  - one',
    '  - two',
    '---',
    '正文。',
  ].join('\n');
  const out = convertSkill(input, 'demo');
  assert.match(out.frontmatter, /allowed-tools:\n  - Read\n  - Bash\(git:\*\)/);
  assert.deepEqual(out.dropped, ['tags']);
  assert.doesNotMatch(out.frontmatter, /tags:|  - one/);
});

test('Windows 换行 \\r\\n：解析正常，输出不残留 \\r', () => {
  const input = [
    '---',
    'name: demo',
    'description: 用法说明',
    'license: MIT',
    'unknown: 123',
    '---',
    '# 标题',
    '',
    '正文。',
  ].join('\r\n');
  const out = convertSkill(input, 'demo');
  assert.equal(out.name, 'demo');
  assert.equal(out.description, '用法说明');
  assert.match(out.frontmatter, /license: MIT/);
  assert.deepEqual(out.dropped, ['unknown']);
  assert.doesNotMatch(out.text, /\r/);
  assert.doesNotMatch(out.body, /\r/);
});

test('未知字段：全部去掉、名字进 dropped 且不报错，顺序保持稳定', () => {
  const input = '---\nname: demo\ndescription: 用法\nargument-hint: "[file]"\nallowed-tools: Read\nmodel: claude\ndisable-model-invocation: true\n---\n正文。';
  const out = convertSkill(input, 'demo');
  assert.deepEqual(out.dropped, ['argument-hint', 'model', 'disable-model-invocation']);
  assert.match(out.frontmatter, /allowed-tools: Read/);
  assert.doesNotMatch(out.text, /argument-hint|model:|disable-model-invocation/);
});
