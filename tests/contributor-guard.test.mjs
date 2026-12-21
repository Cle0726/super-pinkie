import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {checkRange, matches} from '../tools/health/contributor-guard.mjs';

test('只查明确的自动化署名，不把普通人名、普通域名和依赖机器人算进去', () => {
  for (const email of ['codex@openai.com', 'CursorAgent@Cursor.com', 'noreply@anthropic.com','123+copilot-swe-agent[bot]@users.noreply.github.com']) {
    assert.ok(matches('test', email));
  }
  for (const email of ['human@openai.com', 'codex@example.org','123+dependabot[bot]@users.noreply.github.com']) {
    assert.ok(!matches('Claude',email));
  }
});

test('真实 Git 历史：旧记录不重复报错；检查新增作者、提交者和共同署名', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'contributor-guard-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const clean = { ...process.env };
  for (const name of Object.keys(clean)) if (/^GIT_/i.test(name)) delete clean[name];
  const person = {GIT_AUTHOR_NAME:'Test',GIT_AUTHOR_EMAIL:'test@example.org',
    GIT_COMMITTER_NAME:'Test',GIT_COMMITTER_EMAIL:'test@example.org'};
  const git = (args, env = {}) => execFileSync('git',args,{cwd:dir,env:{...clean,...person,...env},encoding:'utf8'}).trim();
  git(['init','--quiet']);
  const commit = (message, env) => {
    git(['-c','commit.gpgSign=false','commit','--no-verify','--allow-empty','--quiet','-m',message],env);
    return git(['rev-parse','HEAD']);
  };
  const old = commit('legacy',{GIT_AUTHOR_EMAIL:'codex@openai.com'});
  const cleanTip = commit('Documentation references Claude Code and Cursor Agent');
  assert.deepEqual(checkRange(old,cleanTip,dir),[]);
  commit('added',{GIT_AUTHOR_EMAIL:'cursoragent@cursor.com'});
  commit('another',{GIT_COMMITTER_EMAIL:'codex@openai.com'});
  const head = commit('summary\n\nCo-Authored-By: Claude <noreply@anthropic.com>');
  assert.deepEqual(checkRange(old,head,dir).map(s=>s.split(' ')[1]).sort(),['作者','提交者','共同作者'].sort());
  assert.throws(()=>checkRange('main',head,dir),/完整/);
});
