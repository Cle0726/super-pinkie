// K7: distinguish the Markdown frontmatter boundary from indented YAML content.
import assert from 'node:assert/strict';
import test from 'node:test';
import {convertSkill} from '../services/mode-architecture/skill-convert.mjs';

for (const [label, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  test(label + ': an indented line inside a description does not end frontmatter', () => {
    const source = [
      '---', 'name: fixture', 'description: |-',
      '  简介', '  ---', '  末尾 🌸',
      'license: MIT', 'metadata:', '  locale: zh', 'unused: yes',
      '---', '', '# 标题', '', '正文 🌸',
    ].join(eol);
    const out = convertSkill(source, 'fallback');
    assert.equal(out.name, 'fixture');
    assert.equal(out.body, '# 标题\n\n正文 🌸');
    assert.match(out.frontmatter, /^license: MIT$/m);
    assert.match(out.frontmatter, /^metadata:\n  locale: zh$/m);
    assert.deepEqual(out.dropped, ['unused']);
  });

  test(label + ': an inner dash line survives within a retained field', () => {
    const metadata = ['metadata:', '  note: |-', '    before', '    ---', '    after'];
    const source = [
      '---', 'name: fixture', 'description: plain', ...metadata,
      'license: MIT', '---  \t', '', 'first', '---', 'second',
    ].join(eol);
    const out = convertSkill(source);
    assert.equal(out.description, 'plain');
    assert.equal(out.frontmatter, ['name: fixture', 'description: plain', ...metadata, 'license: MIT', ''].join('\n'));
    assert.equal(out.body, 'first\n---\nsecond');
  });

  test(label + ': without a top-level close, leave the source in the body', () => {
    const lines = ['---', 'name: fixture', 'description: |-', '  text', '  ---', '  more'];
    const out = convertSkill(lines.join(eol), 'fallback');
    assert.equal(out.name, 'fallback');
    assert.equal(out.body, lines.join('\n'));
  });

  test(label + ': a top-level close with trailing spaces and tabs still works', () => {
    const out = convertSkill([
      '---', 'name: fixture', 'description: plain',
      '--- \t', '', 'before', '---', 'after',
    ].join(eol));
    assert.equal(out.name, 'fixture');
    assert.equal(out.description, 'plain');
    assert.equal(out.body, 'before\n---\nafter');
  });
}

const fixtures = [
  [['  简介', '  ---', '  末尾 🌸'], '简介\n---\n末尾 🌸', '简介 --- 末尾 🌸'],
  [['  ---', '  三个连字符'], '---\n三个连字符', '--- 三个连字符'],
  [['  示例', '', '    ---', '    子段', '  结尾'], '示例\n\n  ---\n  子段\n结尾', '示例\n\n  ---\n  子段\n结尾'],
];
for (const [label, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  for (const mode of ['|-', '>-', '|2-', '|+']) {
    for (const [caseIndex, [lines, literal, folded]] of fixtures.entries()) {
      test(label + ' ' + mode + ' block description #' + (caseIndex + 1), () => {
        const yamlDescription = ['description: ' + mode, ...lines];
        const source = [
          '---', 'name: fixture', ...yamlDescription,
          'license: MIT', 'metadata:', '  locale: zh',
          '---', '', '# 标题', '', '正文 🌸', '',
        ].join(eol);
        const out = convertSkill(source);
        const expected = mode === '>-' ? folded : literal + (mode === '|+' ? '\n' : '');
        assert.equal(out.description, expected);
        assert.equal(out.body, '# 标题\n\n正文 🌸');
        assert.equal(out.frontmatter, [
          'name: fixture', ...yamlDescription, 'license: MIT', 'metadata:', '  locale: zh', '',
        ].join('\n'));
        assert.equal(convertSkill(out.text).description, expected);
      });
    }
  }
}

for (const [mode, lines, expected] of [
  ['|', ['', '  第一行', '  第二行', '', ''], '\n第一行\n第二行\n'],
  ['>+3', ['   top', '   next', '', '     inner', '   bottom', '', ''], 'top next\n\n  inner\nbottom\n\n\n'],
  ['>-2 # folded', ['  first', '  second', '', '  paragraph'], 'first second\nparagraph'],
  ['|2+', ['  one', '   ', '  two', '', ''], 'one\n \ntwo\n\n\n'],
  ['|- # header comment', ['  text', '  # content', '  colon: value'], 'text\n# content\ncolon: value'],
  ['>', ['', '  \tfirst', '  next'], '\n\tfirst\nnext\n'],
  ['|+', ['', ''], '\n\n'],
]) {
  test('decodes exact whitespace for ' + mode + ' at the end of frontmatter', () => {
    const text = ['---', 'metadata:', '  locale: zh', 'description: ' + mode, ...lines, '---', '', 'body'].join('\n');
    const out = convertSkill(text, 'fixture');
    assert.equal(out.description, expected);
    assert.equal(convertSkill(out.text).description, expected);
    assert.equal(out.body, 'body');
  });
}

test('dedented comments stop a block without adding to its kept newlines', () => {
  const source = ['---', 'description: |+', '  kept', '', ' # comment', '   # also comment', 'license: MIT', '---'].join('\n');
  const out = convertSkill(source);
  assert.equal(out.description, 'kept\n\n');
  assert.match(out.frontmatter, /^license: MIT$/m);
});

test('empty blocks use the same first-paragraph fallback as empty plain descriptions', () => {
  const out = convertSkill('---\nname: fixture\ndescription: |-\n\n---\n\n# Overview\n\nfallback\n');
  assert.equal(out.description, 'fallback');
  assert.match(out.frontmatter, /^description: fallback$/m);
});

for (const [header, lines, previousDescription] of [
  ['description: |-0', ['  malformed'], '|-0'],
  ['description: |22', ['  malformed'], '|22'],
  ['description: |-+', ['  malformed'], '|-+'],
  ['description: |#note', ['  malformed'], '|#note'],
  ['description:|-', ['  missing separator'], '|-'],
  ['description:\t|-', ['  outside supported header subset'], '|-'],
  ['description: |- \t', ['  outside supported header subset'], '|-'],
  ['description: |2', [' under-indented'], '|2'],
  ['description: >', ['   ', '  leading blank over-indented'], '>'],
  ['description: >', ['  first', ' second under-indented'], '>'],
  ['description: |- ', ['no indentation'], '|-'],
  ['description: |-', ['\tno space indentation'], '|-'],
  ["description: '|-'", ['  not a block'], '|-'],
  ['description: !!str |-', ['  outside supported header subset'], '!!str |-'],
  ['description: &x |-', ['  outside supported header subset'], '&x |-'],
]) {
  test('does not decode outside-subset header/indentation: ' + JSON.stringify([header, lines]), () => {
    const text = ['---', 'name: fixture', header, ...lines, 'license: MIT', '---', '', 'body'].join('\n');
    const out = convertSkill(text);
    assert.equal(out.description, previousDescription);
    assert.equal(out.body, 'body');
    assert.match(out.frontmatter, /^license: MIT$/m);
  });
}
