import assert from 'node:assert/strict';
import test from 'node:test';
import {convertSkill} from '../services/mode-architecture/skill-convert.mjs';

const document = value => `---\nname: fixture\ndescription: ${value}\nlicense: MIT\n---\n\n正文。\n`;
const quoted = value => {
  const out = convertSkill(document(JSON.stringify(value)));
  const line = out.frontmatter.split('\n')[1];
  assert.ok(line.startsWith('description: "'), line);
  assert.equal(JSON.parse(line.slice('description: '.length)), value);
  assert.equal(out.description, value);
  assert.equal(convertSkill(out.text).description, value);
  assert.match(out.frontmatter, /^license: MIT$/m);
};

test('单行 YAML 描述：冒号、注释、双引号、单引号和反斜杠均无损', () => {
  for (const value of ['整理: 文件', '尾部冒号:', '版本 #2', '他说 "你好"', "don't trim", '路径 C:\\docs', '分隔:\t内容']) {
    quoted(value);
  }
  const out = convertSkill(document("'It''s: 中文'"));
  assert.equal(out.description, "It's: 中文");
  assert.equal(JSON.parse(out.frontmatter.split('\n')[1].slice('description: '.length)), "It's: 中文");
});

test('YAML 保留前导符、空白、控制字符和类型样式均以字符串输出', () => {
  for (const prefix of '-?:,[]{}#&*!|>%@`') quoted(prefix + '标签');
  for (const value of [' 两侧 ', '\t制表\t', '行\u0085间', '行\u2028间', '行\u2029间', 'true', 'null', '007', '0xFF', '1e3', '-1.5', '.inf']) quoted(value);
});

test('普通中文标点与普通纯文本保持简洁；正文回退保留段内换行', () => {
  for (const value of ['说明：中文，保留。', 'A simple description', 'https://example.invalid']) {
    assert.equal(convertSkill(document(JSON.stringify(value))).frontmatter, `name: fixture\ndescription: ${value}\nlicense: MIT\n`);
  }
  const out = convertSkill('# 标题\n\n第一行: 文件\n第二行 #2\n\n不是首段', 'fixture');
  assert.equal(out.description, '第一行: 文件\n第二行 #2');
  assert.equal(JSON.parse(out.frontmatter.split('\n')[1].slice('description: '.length)), out.description);
});

test('有效 YAML 多行块保留 header/chomp、缩进和内容，不改成双引号', () => {
  const block = ['description: >-2 # fold', '  第一行: 文件', '  第二行 #2', '', '  第三行'].join('\n');
  const out = convertSkill(`---\nname: fixture\n${block}\nlicense: MIT\n---\n正文。`);
  assert.equal(out.frontmatter, `name: fixture\n${block}\nlicense: MIT\n`);
  assert.equal(out.description, '第一行: 文件 第二行 #2\n第三行');
});
