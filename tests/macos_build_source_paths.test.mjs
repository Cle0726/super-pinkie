import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const BUILD_SCRIPT_PATH = path.join(REPO_ROOT, 'desktop/macos/build.sh');

function resolveCommunitySkillNames() {
  const manifestPath = path.join(REPO_ROOT, 'skills/community-skills.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const own = Array.isArray(manifest.own) ? manifest.own : [];
  const skills = Array.isArray(manifest.skills) ? manifest.skills : [];
  return own.concat(skills).map(function (entry) { return entry.name; });
}

function unquote(word) {
  return word.replace(/"([^"]*)"/g, '$1').replace(/'([^']*)'/g, '$1');
}

function tokenizeLine(line) {
  const matches = line.match(/(?:"[^"]*"|'[^']*'|[^\s"']+)+/g) || [];
  return matches.map(unquote);
}

function substituteVar(template, varName, value) {
  if (!varName) return template;
  return template.split('$' + varName).join(value);
}

function substituteRepoRoot(template) {
  return template.split('$REPO_ROOT').join(REPO_ROOT);
}

function globMatch(dirPath, pattern) {
  if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) return false;
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  const regex = new RegExp('^' + escaped + '$');
  return fs.readdirSync(dirPath).some(function (entry) { return regex.test(entry); });
}

function extractRepoRootSourceChecks(scriptText) {
  const lines = scriptText.split('\n');
  const forStart = /^\s*for\s+(\w+)\s+in\s+(.+?);\s*do\s*$/;
  const doneRe = /^\s*done\s*$/;

  const loopStack = [];
  const checks = [];

  lines.forEach(function (rawLine, index) {
    const lineNumber = index + 1;
    const forMatch = rawLine.match(forStart);
    if (forMatch) {
      const varName = forMatch[1];
      const items = [];
      forMatch[2].split(/\s+/).forEach(function (token) {
        if (!token) return;
        if (token === '$COMMUNITY_SKILLS') {
          items.push.apply(items, resolveCommunitySkillNames());
        } else {
          items.push(token);
        }
      });
      loopStack.push({ varName: varName, items: items });
      return;
    }
    if (doneRe.test(rawLine)) {
      loopStack.pop();
      return;
    }

    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.indexOf('#') === 0) return;
    if (trimmed.indexOf('$REPO_ROOT') === -1) return;

    const words = tokenizeLine(trimmed);
    const command = words[0];
    if (command !== 'cp' && command !== 'ditto') return;

    const positional = words.slice(1).filter(function (w) { return w.indexOf('-') !== 0; });
    if (positional.length < 2) return;
    const sources = positional.slice(0, -1);

    const activeLoop = loopStack.length ? loopStack[loopStack.length - 1] : null;
    const iterations = activeLoop ? activeLoop.items : [null];

    iterations.forEach(function (item) {
      sources.forEach(function (source) {
        if (source.indexOf('$REPO_ROOT') === -1) return;
        let resolved = activeLoop ? substituteVar(source, activeLoop.varName, item) : source;
        resolved = substituteRepoRoot(resolved);
        checks.push({ lineNumber: lineNumber, resolved: resolved });
      });
    });
  });

  return checks;
}

test('desktop/macos/build.sh 中 cp/ditto 的 $REPO_ROOT 源路径都真实存在', function () {
  const scriptText = fs.readFileSync(BUILD_SCRIPT_PATH, 'utf8');
  const checks = extractRepoRootSourceChecks(scriptText);

  assert.ok(
    checks.length >= 40,
    '只解析出 ' + checks.length + ' 条 $REPO_ROOT 源路径，解析器可能没跟上 build.sh 的改动'
  );

  const failures = [];
  checks.forEach(function (check) {
    const resolved = check.resolved;
    const hasGlob = resolved.indexOf('*') !== -1;
    const ok = hasGlob
      ? globMatch(path.dirname(resolved), path.basename(resolved))
      : fs.existsSync(resolved);
    if (!ok) {
      failures.push('build.sh:' + check.lineNumber + ' -> ' + resolved);
    }
  });

  assert.deepStrictEqual(failures, [], '以下 build.sh 拷贝源路径不存在:\n' + failures.join('\n'));
});
