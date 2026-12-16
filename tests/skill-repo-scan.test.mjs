import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {scanRepo, scanSkillsOnly} from '../services/mode-architecture/skill-repo-scan.mjs';

function makeRepo(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-repo-scan-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, content);
  }
  return root;
}

const skillMd = (name, description) => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;

test('单个技能：识别 SKILL.md 与 frontmatter', t => {
  const root = makeRepo(t, {
    'SKILL.md': skillMd('demo-skill', '演示技能'),
    'README.md': '# readme',
  });
  const result = scanRepo(root);
  assert.equal(result.skills.length, 1);
  assert.deepEqual(result.skills[0], {dir: '.', skillMdPath: 'SKILL.md', name: 'demo-skill', description: '演示技能'});
  assert.deepEqual(result.files.map(f => f.path).sort(), ['README.md', 'SKILL.md']);
  assert.deepEqual(result.warnings, []);
});

test('多个技能：子目录各有 SKILL.md，路径用正斜杠', t => {
  const root = makeRepo(t, {
    'skills/alpha/SKILL.md': skillMd('alpha', '甲技能'),
    'skills/alpha/run.sh': '#!/bin/sh\necho hi\n',
    'skills/beta/SKILL.md': '---\nname: "beta"\ndescription: \'乙技能\'\n---\n',
    'skills/beta/docs/guide.md': '# guide',
  });
  const result = scanRepo(root);
  assert.deepEqual(result.skills.map(s => [s.dir, s.skillMdPath, s.name, s.description]), [
    ['skills/alpha', 'skills/alpha/SKILL.md', 'alpha', '甲技能'],
    ['skills/beta', 'skills/beta/SKILL.md', 'beta', '乙技能'],
  ]);
  const paths = result.files.map(f => f.path);
  assert.ok(paths.includes('skills/alpha/run.sh'));
  assert.ok(paths.every(p => !p.includes('\\')), '路径必须是正斜杠');
});

test('只扫技能目录：相同的预览告警能区分来源目录', t => {
  const root = makeRepo(t, {
    'plugins/alpha/SKILL.md': '# Alpha',
    'plugins/beta/SKILL.md': '# Beta',
  });
  const result = scanSkillsOnly(root);
  assert.deepEqual(result.warnings, [
    '[plugins/alpha] 缺少 frontmatter：SKILL.md',
    '[plugins/beta] 缺少 frontmatter：SKILL.md',
  ]);
});

test('只扫技能目录：仓库根技能的预览告警保留原文', t => {
  const root = makeRepo(t, {'SKILL.md': '# Root'});
  assert.deepEqual(scanSkillsOnly(root).warnings, ['缺少 frontmatter：SKILL.md']);
});

test('没有 SKILL.md：skills 为空，不报错', t => {
  const root = makeRepo(t, {'README.md': '# readme', 'src/index.js': 'export {};\n'});
  const result = scanRepo(root);
  assert.deepEqual(result.skills, []);
  assert.equal(result.files.length, 2);
  assert.ok(Array.isArray(result.warnings));
});

test('脚本高亮：按扩展名判定', t => {
  const root = makeRepo(t, {
    'a.sh': 'echo a\n',
    'b.bash': 'echo b\n',
    'c.ps1': 'Write-Host c\n',
    'd.psm1': 'function d {}\n',
    'e.bat': 'echo e\n',
    'f.cmd': 'echo f\n',
    'g.py': 'print(1)\n',
    'h.js': 'console.log(1)\n',
    'i.mjs': 'export {};\n',
    'j.cjs': 'module.exports = {};\n',
    'k.ts': 'export const k = 1;\n',
    'l.rb': 'puts 1\n',
    'm.pl': 'print 1;\n',
    'n.exe': 'MZ',
    'o.dll': 'MZ',
    'p.so': 'ELF',
    'q.dylib': 'ELF',
    'r.txt': 'plain text\n',
    's.md': '# doc\n',
    'SKILL.md': skillMd('scripts', '脚本判定'),
  });
  const result = scanRepo(root);
  const byPath = new Map(result.files.map(f => [f.path, f.isScript]));
  for (const name of ['a.sh', 'b.bash', 'c.ps1', 'd.psm1', 'e.bat', 'f.cmd', 'g.py', 'h.js', 'i.mjs', 'j.cjs', 'k.ts', 'l.rb', 'm.pl', 'n.exe', 'o.dll', 'p.so', 'q.dylib']) {
    assert.equal(byPath.get(name), true, `${name} 应判定为脚本`);
  }
  assert.equal(byPath.get('r.txt'), false);
  assert.equal(byPath.get('s.md'), false);
  assert.equal(byPath.get('SKILL.md'), false);
});

test('#! 判定：首行 shebang 的文件即使扩展名普通也算脚本', t => {
  const root = makeRepo(t, {
    'bin/tool': '#!/usr/bin/env node\nconsole.log(1);\n',
    'bin/other.txt': '#!/bin/bash\necho hi\n',
    'bin/plain': 'just text\n',
    'bin/empty': '',
  });
  const result = scanRepo(root);
  const byPath = new Map(result.files.map(f => [f.path, f.isScript]));
  assert.equal(byPath.get('bin/tool'), true);
  assert.equal(byPath.get('bin/other.txt'), true);
  assert.equal(byPath.get('bin/plain'), false);
  assert.equal(byPath.get('bin/empty'), false);
});

test('.git 目录被跳过', t => {
  const root = makeRepo(t, {
    'SKILL.md': skillMd('clean', '跳过 .git'),
    '.git/config': '[core]\n',
    '.git/hooks/pre-commit': '#!/bin/sh\nexit 0\n',
    '.git/objects/ab/cdef': 'blob',
    'keep.sh': 'echo keep\n',
  });
  const result = scanRepo(root);
  assert.deepEqual(result.files.map(f => f.path).sort(), ['SKILL.md', 'keep.sh']);
  assert.ok(result.files.every(f => !f.path.startsWith('.git/')));
});

test('文件数超过 2000 报中文错误', t => {
  const files = {};
  for (let i = 0; i < 2001; i += 1) files[`many/${i}.txt`] = 'x';
  const root = makeRepo(t, files);
  assert.throws(() => scanRepo(root), /2000/);
});

test('总大小超过 50 MB 报中文错误', t => {
  const root = makeRepo(t, {'SKILL.md': skillMd('big', '大仓库')});
  const big = path.join(root, 'blob.bin');
  const fd = fs.openSync(big, 'w');
  fs.ftruncateSync(fd, 50 * 1024 * 1024 + 1);
  fs.closeSync(fd);
  assert.throws(() => scanRepo(root), /50 MB/);
});

test('目录不存在时报中文错误', t => {
  const root = makeRepo(t, {});
  assert.throws(() => scanRepo(path.join(root, 'missing')), /目录/);
});
