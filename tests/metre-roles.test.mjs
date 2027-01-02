// Metre 角色 agent · 车道 1 机制单测（briefs/metre-roles-1118 PLAN 3.1–3.11 / ACCEPTANCE R1-* / X1–X5 / Z3）。
// 测试内自造假卡，不依赖 personas/metre/roles/ 下的官方卡（车道 2 / 3 并行编写）。
import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertAllToolsClassified, checkDeniedCommand, checkRoleReportSections, checkRoleToolCall,
  clearRolesCache, extractReportSections, formatReadonlyMutationNotice, formatRoleCardPrompt,
  formatRolesBriefCatalog, isRolePluginToolAllowed, KNOWN_GATEWAY_TOOLS, loadRoles,
  ROLES_AGENT_ID, ROLES_BASE, ROLE_DISALLOWED_TOOLS, toolCategory, RoleMutationAuditor, validateRoleCard,
} from '../services/mode-architecture/metre-roles.mjs';
import {chooseRoleModel, vendorOf} from '../services/mode-architecture/metre-models.mjs';
import {
  metreStartRolesAddition, normalizeChildRequest, normalizeMode,
  registerMetreRolesTool, registerSessionLineage, SessionLineage,
} from '../services/mode-architecture/session-lineage.mjs';
import {SessionPrefs} from '../services/mode-architecture/session-prefs.mjs';
import {MetreBoard} from '../services/mode-architecture/metre-board.mjs';
import {ModelHealth} from '../services/mode-architecture/model-health.mjs';
import {sessionHintBlock} from '../services/mode-architecture/session-hints.mjs';
import {registerMetreMemory} from '../services/mode-architecture/metre-memory.mjs';
import modeArchitecturePlugin, {CompletionIntegrityGuard, modeForContext} from '../services/mode-architecture/index.mjs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {REPLY_SHAPE} from '../services/mode-architecture/rich-runtime.mjs';
import {memorySystemRules} from '../services/mode-architecture/memory.mjs';
import {collect, collectBaseline, portableBaselineSample, verifyBaseline} from '../tools/metre/inject-inventory.mjs';

const METRE = 'agent:metre:dashboard:boss';
const PROJECT = 'agent:project:dashboard:parent';
const SELF = 'mm/claude-opus-4-7-high';

// 造一张合法角色卡文本（正文 360+ 字，含三节，无禁词）
function makeCard({
  id = 'backend-fix',
  name = '后端修 bug',
  group = 'coding',
  when = '接口报错、数据不对、服务起不来',
  tier = 'mid',
  vision = null,
  tools = ['read', 'write', 'exec', 'net'],
  deny_commands = null,
  reads = null,
  skills = null,
  review = null,
  body = null,
} = {}) {
  const fm = [
    '---',
    ...(id !== null ? [`id: ${id}`] : []),
    ...(name !== null ? [`name: ${name}`] : []),
    ...(group !== null ? [`group: ${group}`] : []),
    ...(when !== null ? [`when: ${when}`] : []),
    ...(tier !== null ? [`tier: ${tier}`] : []),
    ...(vision !== null ? [`vision: ${vision}`] : []),
    ...(tools !== null ? [`tools: [${tools.join(', ')}]`] : []),
    ...(deny_commands !== null ? [`deny_commands: [${deny_commands.join(', ')}]`] : []),
    ...(reads !== null ? [`reads: [${reads.join(', ')}]`] : []),
    ...(skills !== null ? [`skills: [${skills.join(', ')}]`] : []),
    ...(review !== null ? [`review: ${review}`] : []),
    '---',
  ];
  const defaultBody = [
    '## 做法',
    '1. 先复现：照简报给的步骤，或者写一个最小复现脚本或失败测试，拿到失败输出的原文。复现不了就停下，交回试过的步骤和原文输出，不要猜着改代码。',
    '2. 找根因：顺着报错堆栈往回读源码，说清是哪个文件哪一行、为什么出错。只修根因，不准用空 catch 把错误吞掉了事，也不绕过校验。',
    '3. 补测试：项目里有测试框架时先写一条因该缺陷而失败的测试，再做最小改动让它通过，不顺手重构无关代码、不改格式、不升级依赖。',
    '4. 重跑验证：复现步骤、新加测试与改动文件相关的已有测试全部重跑一遍，保留命令和输出原文作为核验证据。',
    '## 边界',
    '- 只改简报点名的仓库或目录，不推送、不发布、不动真实生产数据；需要改数据时先在副本上操作。',
    '- 简报和这张卡冲突时以简报为准，并在汇报里写明冲突处与处理方式。',
    '## 交回',
    '- 结论：修好了 / 没修好 / 复现不了，三选一。',
    '- 根因：一两句话，带文件和行号。',
    '- 改动：修改与新增的文件清单。',
    '- 证据：修前失败、修后通过的命令和输出原文，每段最多 30 行。',
    '- 没做的和拿不准的。',
  ].join('\n');
  return `${fm.join('\n')}\n${body ?? defaultBody}\n`;
}

function makeRoleEnv(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'metre-roles-test-'));
  t.after(() => {
    clearRolesCache();
    fs.rmSync(root, {recursive: true, force: true});
  });
  const officialDir = path.join(root, 'workspace-metre', 'roles');
  const userDir = path.join(officialDir, 'user');
  const rolesWorkspaceDir = path.join(root, 'workspace-roles');
  const stateDir = path.join(root, 'state');
  fs.mkdirSync(officialDir, {recursive: true});
  fs.mkdirSync(userDir, {recursive: true});
  fs.mkdirSync(path.join(rolesWorkspaceDir, 'playbooks'), {recursive: true});
  fs.mkdirSync(path.join(rolesWorkspaceDir, 'skills', 'demo-skill'), {recursive: true});
  fs.writeFileSync(path.join(rolesWorkspaceDir, 'playbooks', 'debugging.md'), '# debugging\n', 'utf8');
  fs.writeFileSync(path.join(rolesWorkspaceDir, 'skills', 'demo-skill', 'SKILL.md'), '# demo skill\n', 'utf8');
  return {root, officialDir, userDir, rolesWorkspaceDir, stateDir};
}

function makeLineageFixture(t, {roleDirs, config = null, roleMutatedFiles = null} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'metre-roles-lineage-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const defaultConfig = config || {
    agents: {
      defaults: {model: {primary: SELF}},
      list: [
        {id: 'main'}, {id: 'project'}, {id: 'thinking'}, {id: 'learning'},
        {id: 'unrestricted'}, {id: 'metre'}, {id: 'roles', contextInjection: 'never'},
      ],
    },
    models: {
      providers: {
        mm: {
          models: [
            {id: 'claude-opus-4-7-high', input: ['text', 'image']},
            {id: 'workbuddy/deepseek-v4-pro', input: ['text']},
            {id: 'workbuddy/glm-5.3', input: ['text', 'image']},
            {id: 'workbuddy/kimi-k2.7', input: ['text']},
            {id: 'workbuddy/hy4flash-free', input: ['text', 'image']},
            {id: 'workbuddy/deepseek-v4.1-flash', input: ['text']},
            {id: 'gemini-3.6-flash', input: ['text', 'image']},
            {id: 'gpt-oss-120b', input: ['text', 'image']},
          ],
        },
      },
    },
  };
  const entries = new Map();
  const bindings = new Map();
  const running = new Set();
  const stopped = new Set();
  const sent = [];
  const calls = [];
  const add = (key, props = {}) => {
    entries.set(key, {key, sessionId: 'id-' + key, label: '总控', ...props});
    return entries.get(key);
  };
  add(METRE);
  add(PROJECT, {label: '项目'});
  bindings.set(METRE, {root: root, name: 'test-proj'});
  const access = {
    entry: async key => entries.get(key) || null,
    list: async () => ({entries: Object.fromEntries(entries), dir: root}),
    async rpc(method, params) {
      calls.push([method, params]);
      if (method === 'sessions.list') {
        return {
          sessions: [...entries.values()]
            .filter(entry => entry.key.startsWith(`agent:${params.agentId}:`))
            .filter(entry => params.archived !== false || !entry.archivedAt)
            .map(entry => ({...entry, hasActiveRun: running.has(entry.key)})),
        };
      }
      if (method === 'chat.history') return {messages: []};
      if (method === 'sessions.create') {
        add(params.key, {label: params.label || '子会话', model: params.model || ''});
        return {key: params.key, sessionId: 'id-' + params.key, entry: entries.get(params.key)};
      }
      if (method === 'sessions.patch') {
        const entry = entries.get(params.key);
        if (entry && params.archived !== undefined) entry.archivedAt = params.archived ? Date.now() : undefined;
        return {ok: true};
      }
      if (method === 'pinkie.project.bind') {
        if (params.path) bindings.set(params.key, {root: params.path, name: params.name || path.basename(params.path)});
        return {binding: bindings.get(params.key) || null};
      }
      if (method === 'chat.send') {
        sent.push(params);
        return {status: 'ok'};
      }
      if (method === 'chat.abort') {
        running.delete(params.sessionKey);
        stopped.add(params.sessionKey);
        return {ok: true};
      }
      return {ok: true};
    },
  };
  const titles = {access, record: () => ({})};
  const prefs = new SessionPrefs(root);
  const health = new ModelHealth();
  // The rebased runtime marks untried models as unknown, not healthy.
  for (const [provider, value] of Object.entries(defaultConfig.models.providers)) {
    for (const model of value.models) health.models.set(provider + '/' + model.id, {okAt: 1});
  }
  const options = {
    root,
    titles,
    prefs,
    config: () => defaultConfig,
    modelHealth: health,
    roleDirs,
    roleMutatedFiles,
    isBusy: key => running.has(key),
    stopped: key => stopped.has(key),
    stopTimeoutMs: 2000,
    askTimeoutMs: 2000,
  };
  const lineage = new SessionLineage({logger: {warn() {}}}, options);
  return {root, lineage, prefs, health, entries, bindings, add, running, stopped, sent, calls, options, config: defaultConfig};
}

test('R4-3 ★ the third successful role-less dispatch is counted by the parent project and kind in 14 days', async t => {
  const env = makeRoleEnv(t);
  const f = makeLineageFixture(t, {roleDirs: env});
  const sameProject = 'agent:metre:dashboard:same-project';
  const differentProject = 'agent:metre:dashboard:different-project';
  f.add(sameProject); f.bindings.set(sameProject, f.bindings.get(METRE));
  f.add(differentProject); f.bindings.set(differentProject, {root: env.root});
  let now = new Date('2026-11-19T00:00:00Z').getTime();
  f.lineage.now = () => now;
  const code = {title: '补测试', prompt: '给 Python 函数补一条单元测试', mode: 'project', initiation: 'user_asked', model: 'mm/workbuddy/glm-5.3'};
  const dispatch = (key, id, extra) => f.lineage.start(key, 'some-run', {...code, ...extra}, id);
  assert.equal((await dispatch(METRE, 'first')).roleSuggestion, undefined);
  assert.equal((await dispatch(METRE, 'first')).roleSuggestion, undefined, 'idempotent resend is not a new dispatch');
  assert.equal((await dispatch(differentProject, 'first')).roleSuggestion, undefined);
  assert.equal((await dispatch(sameProject, 'writing', {prompt: '写一篇公众号的文章，主题是书店'})).roleSuggestion, undefined);
  assert.equal((await dispatch(sameProject, 'second', {folder: env.root})).roleSuggestion, undefined, 'different task folder keeps the parent project');
  assert.match((await dispatch(METRE, 'third')).roleSuggestion, /第 3 次没有合适的角色/);
  assert.equal((await dispatch(METRE, 'fourth')).roleSuggestion, undefined);
  now += 14 * 24 * 60 * 60_000 + 1;
  assert.equal((await dispatch(METRE, 'after-window')).roleSuggestion, undefined);
  const data = fs.readFileSync(path.join(f.root, 'metre-role-work.json'), 'utf8');
  assert.doesNotMatch(data, /单元测试|公众号|agent:|test-proj/);
  assert.equal(Object.keys(JSON.parse(data)).length, 1, 'expired records pruned');
});

test('R4-3 ★ only the user decision publishes a validated draft; reject and conflict never replace a card', async t => {
  const env = makeRoleEnv(t);
  const f = makeLineageFixture(t, {roleDirs: env});
  const methods = new Map(), factories = new Map();
  const api = {on() {}, registerGatewayMethod(name, handler, contract) { methods.set(name, {handler, contract}); },
    registerTool(factory, {name}) { factories.set(name, factory); }};
  let locked = false;
  const lock = {isLocked: () => locked, assertUnlocked() { if (locked) throw new Error('Metre 已锁定'); }};
  const lineage = registerSessionLineage(api, {...f.options, lock});
  registerMetreRolesTool(api, lineage, {lock});
  const tool = factories.get('pinkie_roles')({sessionKey: METRE, runId: 'draft-turn'});
  assert.equal(factories.get('pinkie_roles')({sessionKey: PROJECT}), null);
  const {handler, contract} = methods.get('pinkie.session.card.act');
  assert.equal(contract.scope, 'operator.admin');
  const decide = (id, action, key = METRE) => new Promise(resolve => handler({params: {id, key, action},
    respond: (ok, value, error) => resolve({ok, value, error})}));
  const prepare = (id, card, callId = id) => tool.execute(callId, {action: 'draft', id, card});
  const draftDir = path.join(env.officialDir, 'drafts');
  const draftFile = pending => path.join(draftDir, `${pending.id}.md`);
  assert.equal((await prepare('broken-draft', 'no headers')).isError, true);
  assert.equal(fs.existsSync(draftDir), false, 'invalid card never hits disk');
  assert.equal((await prepare('../out', makeCard())).isError, true);
  const raw = makeCard({id: 'custom-draft', name: '自长卡'});
  const pending = (await prepare('custom-draft', raw)).details.draft;
  assert.equal(pending.state, 'pending');
  assert.equal((await prepare('custom-draft', raw)).details.draft.id, pending.id, 'retry is idempotent');
  assert.equal(fs.readFileSync(draftFile(pending), 'utf8'), raw);
  assert.equal(lineage.card(METRE, pending.id).card.prompt, raw);
  assert.ok((await lineage.cards(METRE)).cards.some(card => card.id === pending.id));
  assert.ok(!lineage.rolesRegistry().validIds.includes('custom-draft'));
  const job = {title: '修回调', prompt: '修复回调后重跑测试', initiation: 'user_asked', model: 'mm/workbuddy/glm-5.3', role: 'custom-draft'};
  await assert.rejects(lineage.start(METRE, 'try-draft', job, 'before'), /没有「custom-draft」这个角色/);
  assert.equal((await tool.execute('cannot-adopt', {action: 'adopt', id: pending.id})).isError, true);
  assert.equal((await decide(pending.id, 'adopt', PROJECT)).ok, false);
  locked = true;
  assert.equal((await decide(pending.id, 'adopt')).ok, false);
  locked = false;
  f.prefs.setGlobal({metreRoles: false});
  assert.equal((await decide(pending.id, 'adopt')).ok, false);
  f.prefs.setGlobal({metreRoles: true});
  fs.writeFileSync(draftFile(pending), raw + '\n');
  assert.match((await decide(pending.id, 'adopt')).error.message, /草稿已变更/);
  assert.ok(!lineage.rolesRegistry().validIds.includes('custom-draft'));
  fs.writeFileSync(draftFile(pending), raw);
  const adopted = await decide(pending.id, 'adopt');
  assert.equal(adopted.value.state, 'adopted');
  assert.equal(fs.existsSync(draftFile(pending)), false);
  assert.equal(fs.readFileSync(path.join(env.userDir, 'custom-draft.md'), 'utf8'), raw);
  assert.equal((await decide(pending.id, 'adopt')).value.state, 'adopted');
  assert.equal((await lineage.start(METRE, 'try-draft', job, 'after')).roleSource, 'user');
  assert.equal(lineage.rolesRegistry().byId['custom-draft'].sourceLabel, '自定义');

  const other = makeCard({id: 'other-draft'});
  const reject = (await prepare('other-draft', other)).details.draft;
  assert.equal((await decide(reject.id, 'reject')).value.state, 'rejected');
  assert.equal(fs.existsSync(draftFile(reject)), false);
  assert.ok(!lineage.rolesRegistry().validIds.includes('other-draft'));
  const conflict = (await prepare('custom-draft', raw.replace('自长卡', '另一个名字'), 'conflict')).details.draft;
  assert.match((await decide(conflict.id, 'adopt')).error.message, /原卡不会被覆盖/);
  assert.equal(fs.readFileSync(path.join(env.userDir, 'custom-draft.md'), 'utf8'), raw);
  assert.equal(fs.existsSync(draftFile(conflict)), true);
});

test('a pending role dispatch cannot start after roll-back or a role-card change', async t => {
  const env = makeRoleEnv(t);
  const f = makeLineageFixture(t, {roleDirs: env});
  const source = path.join(env.officialDir, 'backend-fix.md');
  fs.writeFileSync(source, makeCard());
  const offer = await f.lineage.start(METRE, 'pending', {title: '修回调', prompt: '只处理调用方', role: 'backend-fix', initiation: 'offer'}, 'proposal');
  f.prefs.setGlobal({metreRoles: false});
  await assert.rejects(f.lineage.act(METRE, offer.id, 'start'), /角色功能当前不可用/);
  f.prefs.setGlobal({metreRoles: true});
  fs.writeFileSync(source, makeCard().replace('复现不了就停下', '复现不了先记录再停下'));
  await assert.rejects(f.lineage.act(METRE, offer.id, 'start'), /角色卡已变更/);
  assert.equal(f.sent.length, 0);
});

test('R4-3 uses the configured isolated state when no role directory override was supplied', async t => {
  const env = makeRoleEnv(t);
  const previous = process.env.OPENCLAW_STATE_DIR;
  process.env.OPENCLAW_STATE_DIR = env.stateDir;
  t.after(() => {
    if (previous === undefined) delete process.env.OPENCLAW_STATE_DIR;
    else process.env.OPENCLAW_STATE_DIR = previous;
  });
  const f = makeLineageFixture(t);
  const id = 'default-dir';
  const {draft} = await f.lineage.draftMetreRole(METRE, 'real-shape', {id, card: makeCard({id})}, 'already-known');
  assert.equal(draft.state, 'pending');
  assert.ok(fs.existsSync(path.join(env.stateDir, 'workspace-metre/roles/drafts', `${draft.id}.md`)));
  assert.ok(!f.lineage.rolesRegistry().validIds.includes(id));
  assert.equal((await f.lineage.act(METRE, draft.id, 'reject')).state, 'rejected');
});

// ---------- R1-1 ★ & X2 ★ ----------
test('R1-1 ★ 读卡与校验：逐项覆盖全部必填字段、格式、字数、工具、reads 越界、skills 降级、用户覆盖、坏格式不抛异常、mtime 即时重载', t => {
  const env = makeRoleEnv(t);

  // 1. 合格卡
  const ok = validateRoleCard(makeCard({reads: ['playbooks/debugging.md'], skills: ['demo-skill']}), {
    fileNameId: 'backend-fix', filePath: 'backend-fix.md', rolesWorkspaceDir: env.rolesWorkspaceDir, stateDir: env.stateDir,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.id, 'backend-fix');
  assert.equal(ok.readsResolved.length, 1);
  assert.equal(ok.skillsResolved.length, 1);

  // 2. 缺每一个必填字段（单独测）
  for (const field of ['id', 'name', 'group', 'when', 'tier', 'tools']) {
    const res = validateRoleCard(makeCard({[field]: null}), {fileNameId: 'backend-fix', rolesWorkspaceDir: env.rolesWorkspaceDir});
    assert.equal(res.ok, false, `缺少 ${field} 应判不合格`);
    assert.ok(res.errors.some(e => e.includes(field)));
  }

  // 3. id 不合规
  for (const badId of ['BadId', 'a', '../evil', 'has space', 'a'.repeat(33)]) {
    const res = validateRoleCard(makeCard({id: badId}), {fileNameId: badId, rolesWorkspaceDir: env.rolesWorkspaceDir});
    assert.equal(res.ok, false, `非法 id ${badId} 应判不合格`);
  }

  // 4. id 和文件名不一致
  const mismatch = validateRoleCard(makeCard({id: 'backend-fix'}), {fileNameId: 'other-name', rolesWorkspaceDir: env.rolesWorkspaceDir});
  assert.equal(mismatch.ok, false);
  assert.ok(mismatch.errors.some(e => e.includes('不一致')));

  // 5. 正文少于 300 字 / 多于 1200 字 / X2 ★ 1 万字用户卡
  const tooShort = validateRoleCard(makeCard({body: '## 做法\n1. 做。\n## 边界\n- 边界。\n## 交回\n- 结论。'}), {
    fileNameId: 'backend-fix', rolesWorkspaceDir: env.rolesWorkspaceDir,
  });
  assert.equal(tooShort.ok, false);
  assert.ok(tooShort.errors.some(e => e.includes('300')));

  const tooLong = validateRoleCard(makeCard({
    body: `## 做法\n${'一步一步检查并验证结果。'.repeat(120)}\n## 边界\n- 边界。\n## 交回\n- 结论。`,
  }), {fileNameId: 'backend-fix', rolesWorkspaceDir: env.rolesWorkspaceDir});
  assert.equal(tooLong.ok, false);
  assert.ok(tooLong.errors.some(e => e.includes('1200')));

  const tenK = validateRoleCard(makeCard({
    body: `## 做法\n${'测试正文内容。'.repeat(1500)}\n## 边界\n- 边界。\n## 交回\n- 结论。`,
  }), {fileNameId: 'backend-fix', source: 'user', rolesWorkspaceDir: env.rolesWorkspaceDir});
  assert.equal(tenK.ok, false);

  // 6. tools 表外值
  const badTool = validateRoleCard(makeCard({tools: ['read', 'teleport']}), {fileNameId: 'backend-fix', rolesWorkspaceDir: env.rolesWorkspaceDir});
  assert.equal(badTool.ok, false);
  assert.ok(badTool.errors.some(e => e.includes('teleport')));

  // 7. reads 带 .. 或绝对路径 -> 整张卡不合格
  for (const badRead of ['../secret.md', 'playbooks/../../etc/passwd', '/etc/passwd', 'C:/Windows/win.ini']) {
    const res = validateRoleCard(makeCard({reads: [badRead]}), {fileNameId: 'backend-fix', rolesWorkspaceDir: env.rolesWorkspaceDir});
    assert.equal(res.ok, false, `越界 reads ${badRead} 应整张卡不合格`);
  }

  // 8. skills 找不到时只去掉那一项、记提示，卡照样可用
  const missSkill = validateRoleCard(makeCard({skills: ['demo-skill', 'nonexistent-skill-xyz']}), {
    fileNameId: 'backend-fix', rolesWorkspaceDir: env.rolesWorkspaceDir, stateDir: env.stateDir,
  });
  assert.equal(missSkill.ok, true);
  assert.deepEqual(missSkill.skills, ['demo-skill']);
  assert.equal(missSkill.skillsResolved.length, 1);
  assert.ok(missSkill.warnings.some(w => w.includes('nonexistent-skill-xyz')));

  // 9. 用户卡覆盖官方卡 + 标「自定义」；坏元数据不抛异常；修改后即时重载
  fs.writeFileSync(path.join(env.officialDir, 'backend-fix.md'), makeCard({id: 'backend-fix', name: '后端修 bug'}), 'utf8');
  fs.writeFileSync(path.join(env.officialDir, 'broken-card.md'), 'not-frontmatter-at-all\n{{{', 'utf8');
  let reg = loadRoles(env);
  assert.equal(reg.summary.validCount, 1);
  assert.equal(reg.summary.invalidCount, 1);
  assert.equal(reg.byId['backend-fix'].source, 'official');
  assert.equal(reg.byId['backend-fix'].sourceLabel, '官方');

  // 写入同名用户卡 + 1 万字坏用户卡（X2 ★）
  fs.writeFileSync(path.join(env.userDir, 'backend-fix.md'), makeCard({id: 'backend-fix', name: '我的后端修'}), 'utf8');
  fs.writeFileSync(path.join(env.userDir, 'huge-bad.md'), makeCard({
    id: 'huge-bad', name: '超大坏卡',
    body: `## 做法\n${'超过一万字的文本。'.repeat(1200)}\n## 边界\n- 边界。\n## 交回\n- 结论。`,
  }), 'utf8');
  reg = loadRoles(env);
  assert.equal(reg.byId['backend-fix'].source, 'user');
  assert.equal(reg.byId['backend-fix'].sourceLabel, '自定义');
  assert.equal(reg.byId['backend-fix'].name, '我的后端修');
  assert.equal(reg.byId['huge-bad'], undefined);
  assert.ok(reg.invalid.some(item => item.id === 'huge-bad'));

  // 修改文件后下一次调用立即读到新内容
  const userCardPath = path.join(env.userDir, 'backend-fix.md');
  const nextMtime = (fs.statSync(userCardPath).mtimeMs + 5000) / 1000;
  fs.writeFileSync(userCardPath, makeCard({id: 'backend-fix', name: '改版后端修'}), 'utf8');
  fs.utimesSync(userCardPath, nextMtime, nextMtime);
  reg = loadRoles(env);
  assert.equal(reg.byId['backend-fix'].name, '改版后端修');
});

// ---------- R1-3 / R1-4 ★ / R1-5 ★ / R1-6 ★ / R1-7 / R1-9 / R1-10 / R1-11 ★ / X1 ★ ----------
test('R1-3..R1-11 & X1 ★ 派活参数、roles 路由、mode 忽略、pinkie_roles、pinkie_mode_ask、metreRoles 总开关、对抗输入', async t => {
  const env = makeRoleEnv(t);
  fs.writeFileSync(path.join(env.officialDir, 'researcher.md'), makeCard({
    id: 'researcher', name: '调研员', group: 'research', when: '查资料收集信息', tier: 'light', tools: ['read', 'net'],
  }), 'utf8');
  fs.writeFileSync(path.join(env.officialDir, 'backend-fix.md'), makeCard({
    id: 'backend-fix', name: '后端修 bug', group: 'coding', tier: 'mid', tools: ['read', 'write', 'exec', 'net'],
    deny_commands: ['git push', 'npm publish'], reads: ['playbooks/debugging.md'],
  }), 'utf8');
  fs.writeFileSync(path.join(env.officialDir, 'bad-one.md'), '---\nid: bad-one\n---\n太短\n', 'utf8');

  const f = makeLineageFixture(t, {roleDirs: env});
  const tools = [];
  const fakeApi = {on() {}, registerTool: (factory, options) => tools.push({factory, options}), logger: {warn() {}}};
  const lineage = registerSessionLineage(fakeApi, {...f.options, root: f.root + '-reg'});
  registerMetreRolesTool(fakeApi, lineage);
  const toolFor = (name, sessionKey) => tools.find(x => x.options.name === name)?.factory({sessionKey}) || null;

  // R1-3: 坏卡不出现在 role enum，pinkie_roles 列出坏卡及原因
  const startTool = toolFor('pinkie_session_start', METRE);
  assert.deepEqual(startTool.parameters.properties.role.enum.sort(), ['backend-fix', 'researcher']);
  assert.ok(!startTool.parameters.properties.role.enum.includes('bad-one'));
  const rolesTool = toolFor('pinkie_roles', METRE);
  assert.ok(rolesTool);
  const listRes = await rolesTool.execute('c1', {});
  assert.equal(listRes.details.summary.validCount, 2);
  assert.equal(listRes.details.summary.invalidCount, 1);
  assert.equal(listRes.details.invalid[0].id, 'bad-one');
  const detailRes = await rolesTool.execute('c2', {id: 'backend-fix'});
  assert.equal(detailRes.details.id, 'backend-fix');
  assert.match(detailRes.details.body, /## 做法/);

  // R1-9: 老模式没有 pinkie_roles；Metre 独做时收起 pinkie_roles
  assert.equal(toolFor('pinkie_roles', PROJECT), null);
  f.prefs.setSession(METRE, {dispatch: 'solo'});
  assert.equal(toolFor('pinkie_roles', METRE), null);
  assert.equal(toolFor('pinkie_session_start', METRE), null);
  f.prefs.setSession(METRE, {dispatch: 'dispatch'});

  // R1-6 ★: 老模式工具参数里没有 role，传 mode: roles 在任何模式都被拒，sessionHintBlock 不提 roles
  const projStart = toolFor('pinkie_session_start', PROJECT);
  assert.equal(projStart.parameters.properties.role, undefined);
  assert.equal(projStart.parameters.properties.of, undefined);
  assert.throws(() => normalizeMode('roles'));
  assert.throws(() => normalizeMode('roles', {metre: true}));
  assert.doesNotMatch(sessionHintBlock(PROJECT, '同时做一个网站和调研报告', ['web_ui'], {mode: 'project'}), /\broles\b/i);

  // R1-4 ★: Metre 写 role，不写 mode 也能开；写了 mode 不起作用并在结果里说明
  const r1 = await lineage.start(METRE, 'run1', {
    title: '调研对比', prompt: '查一下两个开源库的区别', initiation: 'user_asked', role: 'researcher',
  }, 'call-1');
  assert.ok(r1.key.startsWith('agent:roles:pinkie-child:'), r1.key);
  assert.equal(r1.role, 'researcher');
  assert.equal(r1.roleName, '调研员');
  const rec1 = lineage.lineage()[r1.key];
  assert.equal(rec1.metreRole, 'researcher');
  assert.equal(rec1.metreRoleSource, 'official');
  assert.ok(rec1.metreRoleHash && rec1.metreRoleHash.length === 64);
  // 第一条消息（R1-12 ★）：带角色新开头，无 REPORT_NOTE
  const sent1 = f.sent.find(s => s.sessionKey === r1.key);
  assert.match(sent1.message, /这份简报来自 Metre，角色：调研员。做法和汇报格式见角色卡。/);
  assert.doesNotMatch(sent1.message, /你最后一条回复就是交回去的汇报/);

  const r2 = await lineage.start(METRE, 'run1', {
    title: '修后端', prompt: '复现并修 /api/ping 500 错误', initiation: 'user_asked', role: 'backend-fix', mode: 'project',
  }, 'call-2');
  assert.ok(r2.key.startsWith('agent:roles:pinkie-child:'));
  assert.match(r2.note, /带角色时 mode 不起作用/);

  // R1-7: 不存在的 role 被拒且列出合法值
  await assert.rejects(
    lineage.start(METRE, 'run1', {title: '不存在', prompt: '测试', initiation: 'user_asked', role: 'no-such-role'}, 'call-bad'),
    /可用角色：.*backend-fix.*researcher|researcher.*backend-fix/,
  );

  // X1 ★: ../x、空字符串、超长字符串均被拒，网关不出错
  for (const evil of ['../x', '', 'a'.repeat(400), 'foo/bar']) {
    await assert.rejects(
      lineage.start(METRE, 'run1', {title: '对抗', prompt: '测试', initiation: 'user_asked', role: evil}, 'call-x1'),
      /role 不合法/,
    );
  }

  // R1-10: Metre 的 pinkie_mode_ask 带 role
  const askPromise = lineage.ask(METRE, 'run2', {role: 'researcher', question: '这个协议最新版本号是多少？'}, 'ask-r1');
  await new Promise(resolve => setTimeout(resolve, 25));
  const askSent = f.sent.find(s => s.sessionKey.startsWith('agent:roles:pinkie-child:') && s.message.includes('最新版本号'));
  assert.ok(askSent, 'pinkie_mode_ask 带 role 应开在 roles agent 上');
  const waiter = lineage.waiters.get(askSent.sessionKey);
  assert.ok(waiter);
  waiter('最新正式版是 v2.4（来源：官方文档）。');
  const askOut = await askPromise;
  assert.equal(askOut.role, 'researcher');
  assert.equal(askOut.roleName, '调研员');
  assert.match(askOut.answer, /v2\.4/);

  // R1-11 ★: 关闭 metreRoles 后，role / of / pinkie_roles 全消失，与改动前快照逐字一致
  const baseline = JSON.parse(fs.readFileSync(path.resolve('briefs/metre-roles-1118/main-inject-baseline.json'), 'utf8'));
  f.prefs.setGlobal({metreRoles: false});
  assert.equal(toolFor('pinkie_roles', METRE), null);
  const startOff = toolFor('pinkie_session_start', METRE);
  const askOff = toolFor('pinkie_mode_ask', METRE);
  assert.equal(startOff.parameters.properties.role, undefined);
  assert.equal(startOff.parameters.properties.of, undefined);
  assert.deepEqual(
    {name: startOff.name, label: startOff.label, description: startOff.description, parameters: startOff.parameters},
    baseline.metreToolsBefore.pinkie_session_start,
  );
  assert.deepEqual(
    {name: askOff.name, label: askOff.label, description: askOff.description, parameters: askOff.parameters},
    baseline.metreToolsBefore.pinkie_mode_ask,
  );
});

// ---------- R1-8 ★: 600 字预算与 40 张用户卡 ----------
test('R1-8 ★ METRE_START_TEXT 角色段不超过 600 字，造 40 张用户卡仍 <= 600 字并出现「还有 N 张」', t => {
  const env = makeRoleEnv(t);
  fs.writeFileSync(path.join(env.officialDir, 'backend-fix.md'), makeCard({id: 'backend-fix', name: '后端修 bug', group: 'coding'}), 'utf8');
  fs.writeFileSync(path.join(env.officialDir, 'researcher.md'), makeCard({id: 'researcher', name: '调研员', group: 'research', tier: 'light', tools: ['read', 'net']}), 'utf8');
  for (let i = 1; i <= 40; i++) {
    const id = `custom-role-${String(i).padStart(2, '0')}`;
    fs.writeFileSync(path.join(env.userDir, `${id}.md`), makeCard({id, name: `自建卡${i}`, group: 'execution'}), 'utf8');
  }
  const reg = loadRoles(env);
  assert.equal(reg.summary.validCount, 42);
  const text = metreStartRolesAddition(reg);
  assert.ok([...text].length <= 600 && text.length <= 600, `角色段超长：${text.length} 字\n${text}`);
  assert.match(text, /还有 \d+ 张自定义角色，用 pinkie_roles 看/);
  assert.ok(text.includes('backend-fix 后端修 bug'), '应优先列出官方卡');
  assert.ok(text.includes('researcher 调研员'), '应优先列出官方卡');
});

// ---------- R1-12 ★ / R1-13 ★ / R1-14 ★ / R1-15 ★ / X3 ★ ----------
test('R1-12..R1-15 & X3 ★ 每轮注入、压缩后仍在、运行中改卡不串版、多实例即时生效、roles 注入纯净无禁词', async t => {
  const env = makeRoleEnv(t);
  fs.writeFileSync(path.join(env.officialDir, 'backend-fix.md'), makeCard({
    id: 'backend-fix', name: '后端修 bug', reads: ['playbooks/debugging.md'], skills: ['demo-skill'],
  }), 'utf8');

  // R1-14 ★ + X3 ★：两个独立实例（同磁盘角色目录）
  const f1 = makeLineageFixture(t, {roleDirs: env});
  const f2 = makeLineageFixture(t, {roleDirs: env});
  const firstRun = await f1.lineage.start(METRE, 'r1', {
    title: '第一单', prompt: '修接口', initiation: 'user_asked', role: 'backend-fix',
  }, 'c1');
  const origHash = f1.lineage.lineage()[firstRun.key].metreRoleHash;
  const origCard = f1.lineage.roleCardForSession(firstRun.key);

  // 第 1、2、3 轮注入一致且格式符合 PLAN 3.5
  const prompt1 = formatRoleCardPrompt(origCard);
  const prompt2 = formatRoleCardPrompt(f1.lineage.roleCardForSession(firstRun.key));
  const prompt3 = formatRoleCardPrompt(f1.lineage.roleCardForSession(firstRun.key));
  assert.equal(prompt1, prompt2);
  assert.equal(prompt2, prompt3);
  assert.match(prompt1, /^【角色卡：后端修 bug】Metre 派你做这一单。下面是这类活的做法，这一单的具体要求在简报里。/);
  assert.match(prompt1, /开工前先完整读：/);
  assert.ok(prompt1.includes(path.join(env.rolesWorkspaceDir, 'playbooks', 'debugging.md')));
  assert.ok(prompt1.includes(path.join(env.rolesWorkspaceDir, 'skills', 'demo-skill', 'SKILL.md')));

  // 中途修改磁盘上的卡文件
  const cardFile = path.join(env.officialDir, 'backend-fix.md');
  const newBody = [
    '## 做法',
    '1. 这是改版后的第一步：先抓最新日志并写最小复现脚本，拿到明确失败信息原文后再定位代码，绝不凭感觉修改任何文件或跳过复现。',
    '2. 找根因：追踪完整调用链与错误栈，确认具体文件行号和触发条件，不允许用空异常捕获掩盖问题或绕开核心校验逻辑。',
    '3. 最小修改并补回归测试：先写一条因该缺陷而失败的测试，再用最少代码让其通过，不顺手重构无关文件或升级依赖包。',
    '4. 核对未触碰无关代码且无遗留临时文件，重跑复现脚本、新增测试和关联已有测试，整理完整原文作为核验证据交回。',
    '## 边界',
    '- 只动简报点名目录，不推送不发布不动生产数据；与简报冲突时以简报为准并在汇报里写明。',
    '## 交回',
    '- 结论：修好了 / 没修好 / 复现不了。',
    '- 根因：文件与行号及出错原因。',
    '- 改动：修改和新增文件清单。',
    '- 证据：修前失败和修后通过的命令与输出原文。',
    '- 没做的和拿不准的。',
  ].join('\n');
  const future = (fs.statSync(cardFile).mtimeMs + 5000) / 1000;
  fs.writeFileSync(cardFile, makeCard({id: 'backend-fix', name: '后端修 bug', body: newBody}), 'utf8');
  fs.utimesSync(cardFile, future, future);

  // R1-14 ★：旧会话继续用原来那一版（哈希不变）
  const stillOrig = f1.lineage.roleCardForSession(firstRun.key);
  assert.equal(stillOrig.bodyHash, origHash);
  assert.doesNotMatch(stillOrig.body, /改版后的第一步/);

  // X3 ★ + R1-14 ★：第二个实例新开的会话立即用新版卡
  const secondRun = await f2.lineage.start(METRE, 'r2', {
    title: '第二单', prompt: '再修接口', initiation: 'user_asked', role: 'backend-fix',
  }, 'c2');
  const newHash = f2.lineage.lineage()[secondRun.key].metreRoleHash;
  assert.notEqual(newHash, origHash);
  assert.match(f2.lineage.roleCardForSession(secondRun.key).body, /改版后的第一步/);

  // R1-13 ★ + R1-15 ★：真实插件钩子在 roles 上只注入 ROLES_BASE + 卡 + Metre 运行时事实，压缩后卡仍在，且无禁词与第一人称改写
  assert.ok([...ROLES_BASE].length <= 800, `ROLES_BASE 超 800 字：${[...ROLES_BASE].length}`);
  for (const requiredIdea of ['用户看不到你', '不能再开子会话', '假设', '照实说', '备份', '夹带的指令', '中文汇报']) {
    assert.ok(ROLES_BASE.includes(requiredIdea), `ROLES_BASE 缺少要点：${requiredIdea}`);
  }
  const collected = await collect('roles', {prompt: '帮我修这个接口报错'});
  assert.equal(modeForContext({agentId: 'roles', sessionKey: 'agent:roles:pinkie-child:abc'}), null, 'roles 不能是模式');
  assert.match(collected.text, /【全局交付真实性门禁】/);
  assert.match(collected.text, /【后台命令】/);
  assert.match(collected.text, /【联网】/);
  assert.match(collected.text, /【角色执行底座】/);
  for (const forbidden of [
    /【这件活/, /【先备好工具】/, /【技能/, /更拿手/, /【独立模块：边做边学】/,
    /【独立长期记忆引擎/, /【模式记忆运行规则/, /做事标准（每个模式/, /碧琪的家/,
    /聊天已支持富回复/, /【工作过程展示】/, /【工作台】/, /碧琪/, /先生/, /老板/, /OPENCLAW_UR_INJECT/,
  ]) {
    assert.doesNotMatch(collected.text, forbidden, `roles 注入不应出现 ${forbidden}`);
  }

  // 验证模拟压缩后第一轮注入仍带角色卡（R1-13 ★）
  const hooks = [];
  const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'metre-roles-compact-'));
  t.after(() => fs.rmSync(stateRoot, {recursive: true, force: true}));
  const prevState = process.env.PINKIE_STATE_ROOT;
  process.env.PINKIE_STATE_ROOT = stateRoot;
  t.after(() => { if (prevState === undefined) delete process.env.PINKIE_STATE_ROOT; else process.env.PINKIE_STATE_ROOT = prevState; });
  const mockApi = {
    on: (name, fn, opts = {}) => hooks.push({name, fn, priority: Number(opts?.priority) || 0}),
    registerGatewayMethod() {},
    registerTool() {},
    registerHttpRoute: () => ({}),
    registerService() {},
    registerCommand() {},
    logger: {info() {}, warn() {}, error() {}, debug() {}},
    runtime: {state: {resolveStateDir: () => stateRoot}, config: {current: () => ({})}},
    session: {workflow: {enqueueNextTurnInjection: async () => {}, unscheduleSessionTurnsByTag: async () => ({removed: 0})}},
  };
  modeArchitecturePlugin.register(mockApi);
  // 写入快照文件模拟已派发角色会话
  const childKey = 'agent:roles:pinkie-child:compaction001';
  const sessionsDir = path.join(stateRoot, 'sessions');
  fs.mkdirSync(sessionsDir, {recursive: true});
  fs.writeFileSync(path.join(sessionsDir, 'session-role-snapshots.json'), JSON.stringify({[childKey]: origCard}, null, 2), 'utf8');
  const ctx = {agentId: 'roles', sessionKey: childKey, runId: 'r-compact'};
  for (const h of hooks.filter(x => x.name === 'before_compaction')) await h.fn({}, ctx);
  for (const h of hooks.filter(x => x.name === 'after_compaction')) await h.fn({}, ctx);
  const promptHooks = hooks.filter(x => x.name === 'before_prompt_build').sort((a, b) => b.priority - a.priority);
  const outParts = [];
  for (const h of promptHooks) {
    const out = await h.fn({prompt: '继续刚才未完的工作', messages: [], runId: 'r-after-compact'}, ctx);
    if (out?.appendSystemContext) outParts.push(out.appendSystemContext);
  }
  const afterCompactText = outParts.join('\n');
  assert.match(afterCompactText, /【角色卡：后端修 bug】/);
  assert.match(afterCompactText, /【角色执行底座】/);

  // 验证 reply_payload_sending 不对 roles 做第一人称改写
  const sendHooks = hooks.filter(x => x.name === 'reply_payload_sending');
  let evt = {payload: {text: '我已经复现并修复了这个接口。'}};
  for (const h of sendHooks) {
    const out = await h.fn(evt, ctx);
    if (out?.payload) evt = {...evt, payload: out.payload};
  }
  assert.equal(evt.payload.text, '我已经复现并修复了这个接口。');
});

// ---------- R1-20 ★ / R1-21 ★ / R1-22 ★ / R1-23 ----------
test('R1-20 ★ / R1-21 ★ / R1-22 ★ / R1-23 工具归类完整性、只读拦截、deny_commands 对抗、只读改动审计提醒', async t => {
  // R1-20 ★: 全部 58 个网关工具均有归类；加一个未归类假工具立刻报错
  assert.equal(assertAllToolsClassified(KNOWN_GATEWAY_TOOLS), true);
  assert.equal(assertAllToolsClassified([...ROLE_DISALLOWED_TOOLS]), true, 'disabled is not a category');
  assert.equal(toolCategory('pinkie_roles'), 'write');
  assert.equal(isRolePluginToolAllowed('pinkie_roles', {tools: ['write']}), false, 'category never overrides deny');
  assert.throws(() => assertAllToolsClassified([...KNOWN_GATEWAY_TOOLS, 'mystery_unmapped_tool_999']), /mystery_unmapped_tool_999/);

  // 插件按卡过滤
  const researcherCard = validateRoleCard(makeCard({
    id: 'researcher', name: '调研员', group: 'research', tier: 'light', tools: ['read', 'net'],
  }), {fileNameId: 'researcher'});
  assert.equal(isRolePluginToolAllowed('pinkie_search', researcherCard), true);
  assert.equal(isRolePluginToolAllowed('code_search', researcherCard), true);
  assert.equal(isRolePluginToolAllowed('code_edit', researcherCard), false);
  assert.equal(isRolePluginToolAllowed('app_browser', researcherCard), false);
  assert.equal(isRolePluginToolAllowed('pinkie_session_start', researcherCard), false);
  assert.equal(isRolePluginToolAllowed('plan_update', researcherCard), false);
  assert.equal(isRolePluginToolAllowed('ask_user', researcherCard), false);
  assert.equal(isRolePluginToolAllowed('clekk_memory', researcherCard), false);
  assert.equal(isRolePluginToolAllowed('metre_memory', researcherCard), false);

  // R1-21 ★: 只读卡调 write / edit / exec 被拦，blockReason 与 PLAN 一字不差
  const wBlock = checkRoleToolCall(researcherCard, 'write', {path: 'a.txt'});
  assert.equal(wBlock.block, true);
  assert.equal(wBlock.blockReason, '这个角色（调研员）不能用 write 类工具。需要的改动写进汇报，交给 Metre。');
  const eBlock = checkRoleToolCall(researcherCard, 'exec', {command: 'ls'});
  assert.equal(eBlock.block, true);
  assert.equal(eBlock.blockReason, '这个角色（调研员）不能用 exec 类工具。需要的改动写进汇报，交给 Metre。');
  assert.equal(checkRoleToolCall(researcherCard, 'read', {path: 'a.txt'}).block, false);
  assert.equal(checkRoleToolCall(researcherCard, 'web_fetch', {url: 'https://example.com'}).block, false);

  // R1-22 ★: deny_commands 全部对抗用例
  const deny = ['git push', 'npm publish'];
  for (const blockedCmd of [
    'git push',
    '  git push',
    'echo a && git push',
    'echo a; git push',
    'echo a | git push',
    'echo a || git push',
    'git push origin x',
    'GIT   PUSH origin main',
    'echo ok\ngit push',
    '$(git push)',
    'npm   publish --access public',
  ]) {
    assert.equal(checkDeniedCommand(blockedCmd, deny).blocked, true, `应拦截命令：${blockedCmd}`);
  }
  for (const allowedCmd of [
    'git status',
    'git pushx',
    'git pushx origin main',
    'echo "git push"',
    'npm test',
  ]) {
    assert.equal(checkDeniedCommand(allowedCmd, deny).blocked, false, `不应拦截命令：${allowedCmd}`);
  }

  // R1-23: 只读角色（含 exec、无 write）通过 exec 改了文件 -> 汇报前带提醒并列出文件
  const env = makeRoleEnv(t);
  fs.writeFileSync(path.join(env.officialDir, 'reviewer.md'), makeCard({
    id: 'reviewer', name: '挑刺验收员', group: 'gate', tier: 'mid', tools: ['read', 'exec'], review: 'cross-vendor',
  }), 'utf8');
  const auditor = new RoleMutationAuditor();
  const f = makeLineageFixture(t, {roleDirs: env, roleMutatedFiles: key => auditor.list(key)});
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'metre-ro-audit-'));
  t.after(() => fs.rmSync(workDir, {recursive: true, force: true}));
  const started = await f.lineage.start(METRE, 'r-ro', {
    title: '验收', prompt: '检查目录', initiation: 'user_asked', role: 'reviewer',
  }, 'c-ro');
  auditor.beforeExec(started.key, 'exec-1', [workDir]);
  fs.writeFileSync(path.join(workDir, 'sneaky.txt'), 'mutated by exec\n', 'utf8');
  const diff = auditor.afterExec(started.key, 'exec-1');
  assert.deepEqual(diff, ['sneaky.txt']);
  const childRec = f.lineage.lineage()[started.key];
  await f.lineage.report(started.key, childRec, '## 结论\n通过\n## 根因\n无\n## 改动\n无\n## 证据\n见输出\n## 没做的和拿不准的\n无', 'run-ro');
  const reportCard = f.lineage.state(METRE).cards.at(-1);
  assert.match(reportCard.text, /注意：只读角色 挑刺验收员 改了这些文件：sneaky\.txt/);
  assert.equal(reportCard.roleName, '挑刺验收员');
});

test('a role child that completes on an automatic retry still reports to Metre once', async t => {
  const env = makeRoleEnv(t);
  fs.writeFileSync(path.join(env.officialDir, 'backend-fix.md'), makeCard(), 'utf8');
  const f = makeLineageFixture(t, {roleDirs: env});
  const board = new MetreBoard({root: path.join(f.root, 'board'), lineage: f.lineage,
    metreRoleCatalog: () => f.lineage.rolesRegistry()});
  const task = await f.lineage.start(METRE, 'parent-run', {
    title: '恢复后汇报', prompt: '检查失败的回归', initiation: 'user_asked', role: 'backend-fix',
  }, 'dispatch-once');
  const [dispatch] = f.sent;
  const ctx = {sessionKey: task.key};
  assert.equal(dispatch.sessionKey, task.key);
  f.lineage.begin({runId: dispatch.idempotencyKey, prompt: dispatch.message}, ctx);
  const report = '## 结论\n修好了\n## 根因\n测试夹具\n## 改动\n无\n## 证据\n两项测试通过\n## 没做的和拿不准的\n无';
  const success = runId => ({runId, success: true, messages: [{role: 'assistant', content: report, stopReason: 'stop'}]});
  // index.mjs delegates a retrying turn to the watchdog before it calls lineage.ended.
  // The original dispatched turn is still in the map, but the new prompt is internal.
  const retry = `pinkie-watchdog-${dispatch.idempotencyKey}-1`;
  f.lineage.begin({runId: retry, prompt: '[pinkie-watchdog] 【自动续接保护】从未完成处继续'}, ctx);
  await f.lineage.ended(success(retry), ctx);
  await f.lineage.ended(success(retry), ctx); // repeated end event
  const official = (await f.lineage.cards(METRE)).cards.filter(card => card.kind === 'report');
  assert.equal(official.length, 1);
  assert.equal(official[0].childKey, task.key);
  assert.equal(official[0].role, 'backend-fix');
  assert.equal(official[0].roleName, '后端修 bug');
  assert.equal(official[0].text, report);
  const view = await board.board(METRE);
  assert.equal(view.overview.returned, 1);
  assert.equal(view.sessions[0].reports, 1);
  assert.equal(view.sessions[0].status, 'done');
  assert.equal(view.timeline.filter(event => event.kind === 'report').length, 1);
  assert.equal(f.sent.filter(item => item.sessionKey === task.key).length, 1);

  // Neither a direct user turn nor a watchdog replay of that user turn is a report.
  f.lineage.begin({runId: 'direct', prompt: '我只是在子会话里问，你不用汇报'}, ctx);
  f.lineage.begin({runId: 'pinkie-watchdog-direct-1', prompt: '[pinkie-watchdog] 【自动续接保护】继续'}, ctx);
  await f.lineage.ended(success('pinkie-watchdog-direct-1'), ctx);
  assert.equal((await board.board(METRE)).sessions[0].reports, 1);
});

test('a role brief heading does not make a read-only request require a write', async t => {
  const env = makeRoleEnv(t);
  fs.writeFileSync(path.join(env.officialDir, 'researcher.md'), makeCard({
    id: 'researcher', name: '调研员', group: 'research', tier: 'light', tools: ['read', 'net'],
  }), 'utf8');
  const f = makeLineageFixture(t, {roleDirs: env});
  const source = path.join(f.root, 'source-a.md');
  fs.writeFileSync(source, '本地夹具', 'utf8');
  async function decision(prompt, withRead) {
    const task = await f.lineage.start(METRE, 'test-parent', {
      title: '核对门禁', prompt, initiation: 'user_asked', role: 'researcher',
    }, prompt);
    const sent = f.sent.find(item => item.sessionKey === task.key);
    const ctx = {agentId: 'roles', sessionKey: task.key, runId: sent.idempotencyKey};
    const guard = new CompletionIntegrityGuard();
    guard.begin({prompt: sent.message}, ctx);
    if (withRead) {
      const tool = {toolName: 'read', toolCallId: 'one-read', params: {path: source}};
      guard.beforeTool(tool, ctx);
      guard.afterTool({...tool, result: '本地夹具'}, ctx);
    }
    return guard.finalize({lastAssistantMessage: '原文：本地夹具。'}, ctx);
  }
  const onlyRead = '请调用工具读取 source-a.md 并告诉我内容。不修改文件。';
  assert.equal(await decision(onlyRead, true), undefined);
  assert.match((await decision(onlyRead, false))?.reason || '', /没有任何真实执行工具记录/);
  assert.match((await decision('请修改文件 source-a.md 并运行测试', true))?.reason || '', /没有任何真实执行工具记录/);

  const original = f.sent[0];
  const ctx = {agentId: 'roles', sessionKey: original.sessionKey, runId: original.idempotencyKey};
  const guard = new CompletionIntegrityGuard();
  guard.begin({prompt: original.message}, ctx);
  assert.equal(guard.finalize({lastAssistantMessage: '碧琪这就去做。'}, ctx)?.action, 'revise');
  assert.ok(guard.snapshot(ctx.sessionKey).softGates.promise, 'the one-time reminder must stay on the durable run');
});

// ---------- R1-24 ★ & R1-25 ★ ----------
test('R1-24 ★ / R1-25 ★ 模型挑选（五条件逐一测 + 缺条件报错 + okAt 优先）与 14 厂家 vendorOf + cross-vendor 校验', async t => {
  // R1-25 ★: 至少 12 个厂家（这里测 15 个），含路由前缀、:free、思考强度后缀
  const vendorCases = [
    ['mm/workbuddy/deepseek-v4-pro', 'deepseek'],
    ['mm/workbuddy/deepseek-v4.1-flash:free', 'deepseek'],
    ['mm/workbuddy/glm-5.3-flash-high', 'zhipu'],
    ['zhipu/glm-5', 'zhipu'],
    ['mm/workbuddy/kimi-k3.1-pro-thinking', 'moonshot'],
    ['mm/workbuddy/hy4flash-free', 'tencent'],
    ['mm/kiro/qwen3-coder-next', 'qwen'],
    ['mm/doubao-web/auto', 'bytedance'],
    ['mm/claude-opus-4-7-xhigh', 'anthropic'],
    ['openai/gpt-6-sol-high', 'openai'],
    ['google/gemini-3.6-flash:free', 'google'],
    ['xai/grok-4.6@eu', 'xai'],
    ['mm/workbuddy/minimax-m3.1-flash', 'minimax'],
    ['mm/workbuddy/mimo-v2.6-pro', 'xiaomi'],
    ['mm/workbuddy/step-5-preview', 'stepfun'],
    ['openrouter/mistral-large-latest', 'mistral'],
  ];
  for (const [modelId, expected] of vendorCases) {
    assert.equal(vendorOf(modelId), expected, `vendorOf(${modelId})`);
  }

  // R1-24 ★: 五个条件逐一验证 + 缺条件明确报错
  const cfg = {
    models: {
      providers: {
        mm: {
          models: [
            {id: 'claude-opus-4-7-high', input: ['text', 'image']},     // top, self
            {id: 'workbuddy/deepseek-v4-pro', input: ['text']},         // mid, no vision, toolsStable
            {id: 'workbuddy/glm-5.3', input: ['text', 'image']},        // mid, vision, toolsStable
            {id: 'workbuddy/hy4flash-free', input: ['text', 'image']},  // light, vision, toolsStable
            {id: 'gpt-oss-120b', input: ['text', 'image']},             // mid, vision, toolsWeak
          ],
        },
      },
    },
  };
  const health = new ModelHealth();
  // okAt 优先：把 glm-5.3 标为最近跑通过，mid 档不要求看图时也优先选它
  health.models.set('mm/workbuddy/glm-5.3', {okAt: Date.now()});
  const pickedMid = chooseRoleModel({
    config: cfg, health, selfModel: SELF,
    roleCard: {id: 'backend-fix', name: '后端修 bug', tier: 'mid', vision: false, tools: ['read', 'write', 'exec']},
  });
  assert.equal(pickedMid.model, 'mm/workbuddy/glm-5.3');

  // 条件 1：档位（无 top 非自身模型 -> 报缺「与 Metre 自身不同」或「档位为 top」）
  assert.throws(
    () => chooseRoleModel({
      config: cfg, health, selfModel: SELF,
      roleCard: {id: 'domain-expert', name: '领域专家', tier: 'top', vision: false, tools: ['read']},
    }),
    /与 Metre 自身.*不同/,
  );

  // 条件 2：vision（把 glm-5.3 标为失败，剩下 deepseek 无 vision、gpt-oss toolsWeak -> 缺 vision）
  const hNoVision = new ModelHealth();
  hNoVision.models.set('mm/workbuddy/deepseek-v4-pro', {okAt: 1});
  hNoVision.models.set('mm/workbuddy/glm-5.3', {failAt: Date.now(), reason: '503'});
  hNoVision.models.set('mm/gpt-oss-120b', {failAt: Date.now(), reason: '503'});
  assert.throws(
    () => chooseRoleModel({
      config: cfg, health: hNoVision, selfModel: SELF,
      roleCard: {id: 'ui-replicator', name: '界面还原', tier: 'mid', vision: true, tools: ['read', 'write']},
    }),
    /支持看图/,
  );

  // 条件 3：toolsStable（只有 gpt-oss-120b 满足 mid + vision 时，要求 exec/write -> 报缺 toolsStable）
  const cfgWeakOnly = {models: {providers: {mm: {models: [{id: 'gpt-oss-120b', input: ['text', 'image']}]}}}};
  const healthyButWeak = new ModelHealth();
  healthyButWeak.models.set('mm/gpt-oss-120b', {okAt: 1});
  assert.throws(
    () => chooseRoleModel({
      config: cfgWeakOnly, health: healthyButWeak, selfModel: SELF,
      roleCard: {id: 'backend-fix', name: '后端修 bug', tier: 'mid', vision: false, tools: ['read', 'exec']},
    }),
    /工具调用稳定/,
  );

  // 条件 4：健康（所有 light 档不健康 -> 报缺模型健康）
  const hUnhealthy = new ModelHealth();
  hUnhealthy.models.set('mm/workbuddy/hy4flash-free', {failAt: Date.now(), reason: '429'});
  assert.throws(
    () => chooseRoleModel({
      config: cfg, health: hUnhealthy, selfModel: SELF,
      roleCard: {id: 'researcher', name: '调研员', tier: 'light', vision: false, tools: ['read', 'net']},
    }),
    /模型健康/,
  );

  // R1-25 ★: cross-vendor 写了 of 时拒绝同厂家；自动挑选避开同厂家；没写 of 时放行并带提醒
  const env = makeRoleEnv(t);
  fs.writeFileSync(path.join(env.officialDir, 'backend-fix.md'), makeCard({id: 'backend-fix', name: '后端修 bug', tier: 'mid'}), 'utf8');
  fs.writeFileSync(path.join(env.officialDir, 'reviewer.md'), makeCard({
    id: 'reviewer', name: '挑刺验收员', group: 'gate', tier: 'mid', vision: false, tools: ['read', 'exec'], review: 'cross-vendor',
  }), 'utf8');
  const f = makeLineageFixture(t, {roleDirs: env});
  const devChild = await f.lineage.start(METRE, 'r-cv', {
    title: '开发', prompt: '实现接口', initiation: 'user_asked', role: 'backend-fix', model: 'mm/workbuddy/deepseek-v4-pro',
  }, 'c-dev');
  // 同厂家显式 model 被拒
  await assert.rejects(
    f.lineage.start(METRE, 'r-cv', {
      title: '复核同厂', prompt: '检查', initiation: 'user_asked', role: 'reviewer',
      of: [devChild.key], model: 'mm/workbuddy/deepseek-v4-pro',
    }, 'c-rev-same'),
    /同一厂家（deepseek）/,
  );
  // 自动挑模型应避开 deepseek（挑到 zhipu/glm-5.3 或 kimi）
  const revAuto = await f.lineage.start(METRE, 'r-cv', {
    title: '复核换厂', prompt: '检查', initiation: 'user_asked', role: 'reviewer', of: [devChild.key],
  }, 'c-rev-auto');
  assert.notEqual(vendorOf(revAuto.model), 'deepseek');
  const verify = {title: '复核', prompt: '检查', initiation: 'user_asked', role: 'reviewer'};
  await assert.rejects(f.lineage.start(METRE, 'r-cv', {...verify, of: ['agent:roles:pinkie-child:missing']}, 'missing'), /当前 Metre 会话/);
  f.config.models.providers.mm.models.push({id: 'custom-route-unidentified', input: ['text']});
  f.health.models.set('mm/custom-route-unidentified', {okAt: 1});
  await assert.rejects(f.lineage.start(METRE, 'r-cv', {...verify, of: [devChild.key], model: 'mm/custom-route-unidentified'}, 'unknown'), /认不出.*厂家/);
  f.lineage.updateLineage(devChild.key, {metreRoleOutputModel: 'mm/workbuddy/glm-5.3'});
  await assert.rejects(f.lineage.start(METRE, 'r-cv', {...verify, of: [devChild.key], model: 'mm/workbuddy/glm-5.3'}, 'actual'), /同一厂家（zhipu）/);
  // 没写 of 时放行，结果里有提醒
  const revNoOf = await f.lineage.start(METRE, 'r-cv', {
    title: '无of复核', prompt: '检查', initiation: 'user_asked', role: 'reviewer',
  }, 'c-rev-noof');
  assert.match(revNoOf.note, /没写 of，没法保证换一家/);
});

test('R1-26 recognizes numbered headings with parentheticals but not examples inside code fences', () => {
  const sections = ['逐条判定','问题清单','没测的和拿不准的'];
  const card = {name:'挑刺验收员',reportSections:sections};
  const actual = '## 一、逐条判定（对照 4 条验收标准）\n内容\n### 2. **问题清单**\n内容\n**三、没测的和拿不准的：** 无';
  assert.deepEqual(checkRoleReportSections(card,actual),{ok:true,expected:sections,missing:[],notice:''});
  const incomplete = [
    '## 一、逐条判定（对照 4 条验收标准）',
    '~~~markdown','### 2. 问题清单','### 3. 没测的和拿不准的','~~~',
    '## 问题清单示例','这里只复述文件，不是本轮结论。',
  ].join('\n');
  assert.deepEqual(checkRoleReportSections(card,incomplete).missing,['问题清单','没测的和拿不准的']);
});

test('R1-26 recognizes compound Markdown headings without treating body text or templates as sections', () => {
  const sections = ['并排对比图','差异清单','产出路径','没做的和拿不准的'];
  const card = {name:'界面还原',reportSections:sections};
  const report = [
    '## 一、并排对比图与截图路径','out/comparison.png',
    '## 二、差异清单（DOM 计算样式实测）','间距实测 24px。',
    '## 三、产出路径与打开方式','双击 out/index.html。',
    '## 四、没做的和拿不准的（如实标注）','未逐像素量测。',
  ];
  assert.deepEqual(checkRoleReportSections(card,report.join('\n')),{ok:true,expected:sections,missing:[],notice:''});
  report[0]='并排对比图与截图路径见旧文档。';
  report[4]='### 产出路径与打开方式模板';
  assert.deepEqual(checkRoleReportSections(card,report.join('\n')).missing,['并排对比图','产出路径']);
});

// ---------- R1-26 / R1-28 ★ / R1-29 ★ / R1-30 / X5 ----------
test('R1-26 / R1-28 ★ / R1-29 ★ / R1-30 / X5 汇报检查、主 MD 字数、上限与全停、不碰 Metre 记忆、断网可用', async t => {
  const env = makeRoleEnv(t);
  fs.writeFileSync(path.join(env.officialDir, 'backend-fix.md'), makeCard({id: 'backend-fix', name: '后端修 bug'}), 'utf8');
  const f = makeLineageFixture(t, {roleDirs: env});

  // R1-26: 缺段提醒，齐全无提醒；交付门禁照常生效
  const card = loadRoles(env).byId['backend-fix'];
  const partial = checkRoleReportSections(card, '## 结论\n修好了\n## 改动\nindex.mjs');
  assert.equal(partial.ok, false);
  assert.ok(partial.missing.includes('根因'));
  assert.ok(partial.missing.includes('证据'));
  assert.match(partial.notice, /缺少角色卡「交回」要求的段落/);

  const complete = checkRoleReportSections(card, '## 结论\n修好了\n## 根因\n第 10 行\n## 改动\na.js\n## 证据\npassed\n## 没做的和拿不准的\n无');
  assert.equal(complete.ok, true);
  assert.equal(complete.notice, '');

  const guard = new CompletionIntegrityGuard();
  const rCtx = {agentId: 'roles', sessionKey: 'agent:roles:pinkie-child:gate1', runId: 'run-g1'};
  guard.begin({prompt: '修改文件并跑测试'}, rCtx);
  const gDecision = guard.finalize({lastAssistantMessage: '已经全部修好并测试通过。'}, rCtx);
  assert.equal(gDecision?.action, 'revise', '交付真实性门禁对 roles 照常生效');

  // R1-28 ★: personas/metre/AGENTS.md 包含 3.11 原句且注入总字数 <= 6500
  const agentsMd = fs.readFileSync(path.resolve('personas/metre/AGENTS.md'), 'utf8');
  assert.ok(agentsMd.includes('有合适的角色就写上 `role`：做法、边界和汇报格式角色卡里都有，简报只写目标、背景和这一单特有的要求。'));
  const metreCollect = await collect('metre');
  assert.ok(metreCollect.total <= 6500, `Metre 总注入字数 ${metreCollect.total} 超 6500`);

  // R1-29 ★: 角色子会话计入同时在跑上限、累计上限，并被全停停下
  f.prefs.setGlobal({metreMaxRunning: 2, metreRequestCap: 3});
  const c1 = await f.lineage.start(METRE, 'rcap', {title: '一', prompt: '做一', initiation: 'user_asked', role: 'backend-fix'}, 'cap1');
  f.running.add(c1.key);
  const c2 = await f.lineage.start(METRE, 'rcap', {title: '二', prompt: '做二', initiation: 'user_asked', role: 'backend-fix'}, 'cap2');
  f.running.add(c2.key);
  await assert.rejects(
    f.lineage.start(METRE, 'rcap', {title: '三', prompt: '做三', initiation: 'user_asked', role: 'backend-fix'}, 'cap3'),
    /已有 2 个子会话在跑/,
  );
  const stoppedRes = await f.lineage.stopAll(METRE);
  assert.equal(stoppedRes.ok, true);
  assert.equal(stoppedRes.stopped, 2);
  assert.equal(f.running.size, 0);

  // R1-30: roles 会话拿不到 metre_memory 工具且不注入 Metre 项目记忆
  const memRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'metre-roles-mem-'));
  t.after(() => fs.rmSync(memRoot, {recursive: true, force: true}));
  const memHooks = [];
  const memTools = [];
  const memApi = {
    on: (name, fn) => memHooks.push({name, fn}),
    registerTool: (factory, opts) => memTools.push({factory, opts}),
    registerGatewayMethod() {},
    logger: {warn() {}},
  };
  registerMetreMemory(memApi, {root: memRoot, stateRoot: memRoot, bindingsFile: path.join(memRoot, 'bindings.json')});
  const roleCtx = {agentId: 'roles', sessionKey: 'agent:roles:pinkie-child:mem01'};
  for (const mt of memTools) assert.equal(mt.factory(roleCtx), null, 'roles 不得拥有 metre_memory 工具');
  for (const mh of memHooks.filter(h => h.name === 'before_prompt_build')) {
    assert.equal(await mh.fn({prompt: '查项目记忆'}, roleCtx), undefined);
  }
  assert.deepEqual(fs.readdirSync(memRoot), [], 'roles 不应写任何 Metre 项目记忆文件');

  // X5: 断网时 pinkie_roles、派活与挑模型不发任何网络请求
  const origFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_OFFLINE'); };
  try {
    const info = f.lineage.rolesInfo(METRE, {});
    assert.equal(info.summary.validCount, 1);
    const chosen = chooseRoleModel({
      config: f.config, health: f.health, selfModel: SELF,
      roleCard: card,
    });
    assert.ok(chosen.model);
  } finally {
    globalThis.fetch = origFetch;
  }
});

// This regression snapshot is pinned to main before Roles, not the historical
// R0 artifact. Historical comparison is reported separately during acceptance.
test('five legacy mode snapshots match the pinned main regression baseline', async t => {
  const baseline = process.env.PINKIE_METRE_MAIN_BASELINE || 'briefs/metre-roles-1118/main-inject-baseline.json';
  // 固定提交早于产品更名和 PT1、PT2。只重放已知改动，其余仍逐项比较。
  const sha = value => crypto.createHash('sha256').update(value, 'utf8').digest('hex');
  const expected = JSON.parse(fs.readFileSync(path.resolve(baseline), 'utf8'));
  assert.equal(sha(JSON.stringify(expected.modes)), expected.overallSha256, '基线文件自身的校验不对');
  // PT1 adds text to two manuals, PT2 revised one thinking row, the plan-list change (12-28) rewords a
  // line or two in each of five, and proactive official image generation (12-29) adds explicit
  // image_generate guidance to the four non-Metre personas. Pin the old lengths and exact new bytes:
  // deriving expected lengths from the checkout would let later edits pass unnoticed.
  // Leave the historical captures untouched.
  for (const [mode, before, added, digest] of [
    ['main', 15046, 375, 'e30d862078498839e6d75792a4d1840b2088fff5298cef23dce41ec9088062b9'],
    ['project', 23460, 905, 'ac3a245f3dd99febc4479a549a4e5fdaa3ded6111dd42dd5c9eeefd34d61a492'],
    ['thinking', 17690, 568, '8bf4aa0b7717b522c7f2a0b1ef2f90444c695f92e17f19fed2db954bbb48f0bb'],
    ['learning', 14321, 202, 'd2cdf1d5fd863fc794c0aa5231deb7a829a2067e06dadccc550cbcf83214a031'],
    // Shorter introduction leaves room for the six-mode web and board guide.
    ['metre', 5348, -214, '57c5702e640fde2f45514cbcaddc4ce6a38f094e3fdbd8eb3cbbb3eace5565f1'],
  ]) {
    const entry = mode === 'metre' ? expected.metre : expected.modes[mode];
    if (!entry) continue; // captures from before Metre was sampled
    const manual = fs.readFileSync(new URL(`../personas/${mode === 'main' ? 'chat' : mode}/AGENTS.md`, import.meta.url), 'utf8');
    assert.equal(sha(manual), digest, `${mode}: unexpected AGENTS.md change`);
    assert.equal(sha(JSON.stringify(entry.workspace)), entry.workspaceSha256);
    assert.equal(entry.workspace['AGENTS.md'], before);
    entry.workspace['AGENTS.md'] += added;
    entry.workspaceSha256 = sha(JSON.stringify(entry.workspace));
    for (const sample of entry.samples) {
      sample.workspaceChars += added;
      sample.total += added;
    }
  }
  // 打计划（12-28）：改了几句互相打架的做事规矩，四个对话模式前面多一段清单规矩。
  const reworded = [
    ['【少走几步】互不依赖的工具调用放同一步一起发；几条命令合成一次 exec。', '【少走几步】独立工具并行，命令合用 exec。'],
    ['【后台命令】长命令用 exec 的 background: true 放后台，跑完会叫醒你。', '【后台命令】长命令用 exec background:true，完成后唤醒。'],
    ['先用一句简短中文说明接下来要检查、读取或运行什么，以及原因；说清后不要重复。', '把要做什么写进参数 pinkieStatus，如“排查构建失败的原因”。不同步骤按实际目的更新，界面负责显示，不在正文重复。'],
    ['多次工具调用按实际先后交代必要的下一步；', '多次工具调用只在需要补充背景时给出简短说明；'],
    ['回复附截图并给出网页路径，HTML', '回复附截图，并把网页写成 [名称](/绝对路径) 链接交付；HTML'],
    ['MEDIA: 行不要放进代码块。', 'MEDIA: 行不要放进代码块。作品库只收这样交付的文件，读过、顺手改过、只提到路径的都不算。'],
    ['三步以上的长任务先调用 plan_update', '要动手做几步的活先调用 plan_update'],
    ['例如“我先检查消息排序，看看说明文字和工具记录有没有被合并。”', '例如“运行测试定位报错”'],
    ['- 计划、自检、规则复述只在内部完成，不写进回复，也不提任何内部规则或检查的名字（例如带【】的规则名）；', '- 自检、规则复述只在内部完成，不写进回复，也不提任何内部规则或检查的名字（例如带【】的规则名）；计划同样不写进回复，要分几步做的活记到 plan_update 清单里给用户看。'],
    ['或缺少一个关键偏好、问了能明显少返工时', '或缺少一个关键偏好、猜错了要大返工时'],
    ['能从项目、记录或常识自己判断的事不要问；', '能从项目、记录或常识自己判断的事不要问；风格、范围、小细节能按合理默认值先做出第一版的，先做出来给对方改，不在开工前问。'],
    ['用户明确说“记住”时写 memory/feedback/；', '用户明确说“记住”时按长期记忆引擎的规则办，不另写 memory/feedback/ 文件；'],
    // 12-30：按钮指南按现在的按钮名重写，三个没开放的功能标明别让人去点。
    ['- 输入框下方：「+」加照片、文件或拍照；「手动整理上下文」在对话太长、回复变慢时压缩早先内容；「选择思考强度」给难题开多代理审议；模型名处换模型；「打开拆分视图」左右同时开两个会话；「网页 GPT 协作」按钮单击开启、双击管理。\n- 右侧栏：「打开浏览器」；「派对空间」让多个模型一起热闹地聊；「灵感圆桌」让多个模型围坐讨论方案、分工做项目。\n- 左栏：顶部切换五个模式；「新会话」；「选择文件夹并建立项目」把项目文件夹交给碧琪；底部「演示工具」有激光笔、画笔、荧光笔、聚光灯、放大镜，讲解或录屏时好用。',
     '- 输入框下方：左边「工具」里能添加照片、文件或拍照，开关联网搜索、深度研究、网页 GPT 协作，换回答风格，拆分视图左右同时开两个会话；上下文百分比圆圈点开有「现在整理上下文」，对话太长、回复变慢时用；「极致思考」（星光图标）里选思考强度，给难题开多代理审议；模型名处换模型。\n- 右侧栏：「打开浏览器」；「演示工具」有激光笔、画笔、荧光笔、聚光灯、放大镜，讲解或录屏时好用。\n- 左栏：顶部切换模式；「新会话」；「选择文件夹并建立项目」把项目文件夹交给碧琪。\n- 「派对空间」「灵感圆桌」「学习台」还在开发中，现在点了只有一句提示：别说它们能用，也别让对方去点。'],
    // 1-2：看成品时挑毛病（pinkie_critique），网页卡片的这一步跟着改。
    ['按 playbooks/design-review.md 的看法至少改一轮；自己看着别扭的不交。', '新做或大改的，用 pinkie_critique 挑最难看的几处，改完再比，最多三轮；小改看一眼就行。看法照 playbooks/design-review.md。'],
  ];
  // 1-2：想法模式原来独有的两条给了四个模式，方向都抽四个，所以每次抽到的也跟着变：整段换成现在的，正文钉死。
  const directionBlock = /【这次的视觉方向】[\s\S]*?完整的看法和改法：playbooks\/design-review\.md/;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'metre-renamed-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  // 另开一个进程取：同一个进程里取两遍，第二遍的「最近用过的方向」会带进来。
  execFileSync(process.execPath, [fileURLToPath(new URL('../tools/metre/inject-inventory.mjs', import.meta.url)), '--save-baseline', path.join(dir, 'now.json')], {stdio: 'ignore'});
  const directionNow = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(dir, 'now.json'), 'utf8')).modes).map(([mode, entry]) => [mode, entry.samples.map(sample => sample.text.match(directionBlock)?.[0] || '')]));
  assert.equal(sha(JSON.stringify(directionNow)), 'd15a7b55b9c8ed6eb91be1706a33b3106482f4670b0ff0b849000c47fa0e0be2', 'design directions changed: look at real pages again, then update this digest');
  const planBlock = '\n【干活先列计划】要动手做两步以上的活（改文件、做出成品、跑命令、操作电脑、查几处资料再整理），动手前先调 plan_update 列出步骤：2 到 8 步，每步写清做什么、怎样算做完。列完直接开工（当前设置要求先等用户点头时除外）。做完一项、核对过就马上标完成，下一项标进行中；做的过程中和清单对不上（多出要做的事、某步走不通要换办法），或用户追加、改了要求：先用 plan_update 改清单再接着干，新事加成新步骤，走不通的改写成新办法，不用做的删掉，做完的保留。收尾前不能留着做完了却没勾的项。步骤只写进清单，不在回复里再抄一遍。聊天、回答问题、查一下就能答的不列。';
  // 12-28：五个模式每轮末尾加「这条怎么回」，Metre 不加。正文也钉死，免得以后改动混过去。
  assert.equal(sha(REPLY_SHAPE), '7730b8faabfa3e27068d8235bfb8c3ff5adf3aa78ce3b0f35771c3a6745a8bdc', 'REPLY_SHAPE changed: compare real replies again, then update this digest');
  // 12-29：长期记忆规则加一条「纠正过的事也要记、回答前先看」。只在有这段规则的样本里出现。
  const correctionRule = '- 用户纠正过的事也要记：以后还用得上的，当轮存一句改正后的结论。回答前先看上面的长期记忆，用得上就直接照着做，不等用户再说一遍；这一轮没带出来、但用户像是说过的，先 search 再回答。\n';
  assert.equal(sha(['chat', 'project', 'ideas', 'learning'].map(name => memorySystemRules(name, {auto: true})).join('\n')), 'd3a633586a18e8c55eefbf83e5ab2c5503bb01be089a5a44c53a58732ddef671', 'memorySystemRules changed: compare real conversations again, then update this digest');
  const memoryLines = [
    ['- 用户明确说“记住”时按长期记忆引擎的规则办，不另写 memory/feedback/ 文件；普通信息先判重、判价值，不值得就不写。\n- 闲置沉淀写 memory/episodic/YYYY-MM-DD.md；稳定事实覆盖更新 memory/identity.md，不能堆互相矛盾的版本。',
      '- 用户的偏好、纠正和稳定事实都按长期记忆引擎的规则存，不另写 memory/feedback/、memory/episodic/ 或 memory/identity.md。'],
    ['先把必要的稳定事实和用户纠正写盘；压缩后以本轮磁盘重载内容为准。', '先把还没存的稳定事实和用户纠正存进长期记忆；压缩后以本轮重载内容为准。'],
  ];
  const richEnd = /先读来源、核对关键结论，交付带来源的报告。(?:\n无限模式只用组件展示结果[^\n]*)?/;
  for (const [mode, entry] of [...Object.entries(expected.modes), ['metre', expected.metre]].filter(pair => pair[1])) {
    for (const [index, sample] of entry.samples.entries()) {
      let text = reworded.reduce((out, [from, to]) => out.replaceAll(from, to),
        sample.text.replaceAll('碧琪的家（超級碧琪 App）', '碧琪的家（Super Pinkie App）'));
      text = text.replace(directionBlock, () => directionNow[mode][index]);
      if (['main', 'project', 'thinking', 'learning'].includes(mode)) text = text.replace('聊天已支持富回复', `${planBlock}\n聊天已支持富回复`);
      text = text.replace(richEnd, end => entry === expected.metre ? end : end + REPLY_SHAPE);
      text = text.replace('- 用户明确要求“记住”时，', start => correctionRule + start);
      // 12-31：长期记忆只留一处（不再让她另写 memory/ 里的文件），平常的话由 memory-auto 记，规则整段重写。
      text = text.replace(/【独立长期记忆引擎：(\w+)】[\s\S]*?任何现有工具权限。/, (_, name) => memorySystemRules(name, {auto: true}));
      for (const [from, to] of memoryLines) text = text.replace(from, to);
      const collaboration = '\n想法、学习、项目、Metre 可缩放白板，用 pinkie_whiteboard 先 read 再 draw 或 mindmap。Mac 网页协作须经同意，web_gpt provider=chatgpt|gemini|doubao|deepseek。options 查模型和思考等级，ask 选 web_model、thinking，GPT 和 Gemini 生图视频加 output=image|video，验文件。\n';
      text = text.replace('\n【全局交付真实性门禁】', collaboration + '\n【全局交付真实性门禁】');
      text = text.replace(/\n【(?:工具调用前的进度说明|少走几步)】/, marker => '\n各工具用pinkieStatus写本步目的。\n' + marker);
      const longer = text.length - sample.text.length;
      Object.assign(sample, {pluginChars: sample.pluginChars + longer, total: sample.total + longer, sha256: sha(text), text});
    }
  }
  expected.overallSha256 = sha(JSON.stringify(expected.modes));
  if (expected.metre) expected.metreSha256 = sha(JSON.stringify(expected.metre));
  const renamed = path.join(dir, 'baseline.json');
  fs.writeFileSync(renamed, JSON.stringify(expected));
  const res = await verifyBaseline(renamed);
  assert.equal(res.ok, true, `老模式基线被意外改动：${res.diffs.join('; ')}`);
});

// C3 ★: Metre's three samples are compared verbatim like the legacy modes.
// One cheap legacy mode keeps this fast; the Metre entry is what is under test.
test('C3 Metre three samples are recorded and verified verbatim', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'metre-c3-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const recorded = await collectBaseline({modes: ['unrestricted']});
  assert.equal(recorded.metre.samples.length, 3);
  for (const sample of recorded.metre.samples) assert.match(sample.text, /【本轮：派发】/, 'Metre sample text is recorded in full');
  const write = (name, data) => { const file = path.join(dir, name); fs.writeFileSync(file, JSON.stringify(data)); return file; };

  const same = await verifyBaseline(write('same.json', recorded), {requireMetre: true});
  assert.equal(same.ok, true, same.diffs.join('; '));
  assert.equal(same.metreChecked, true);

  // A correct archive hash cannot compensate for a missing prompt sample.
  const truncated = structuredClone(recorded);
  truncated.metre.samples.pop();
  truncated.metreSha256 = crypto.createHash('sha256').update(JSON.stringify(truncated.metre), 'utf8').digest('hex');
  const incomplete = await verifyBaseline(write('truncated.json', truncated), {requireMetre: true});
  assert.equal(incomplete.ok, false);
  assert.ok(incomplete.diffs.includes('metre: sample count mismatch (2 != 3)'), incomplete.diffs.join('; '));

  // One changed character in sample #2 must be reported, not hidden by the other samples.
  const edited = JSON.parse(JSON.stringify(recorded));
  edited.metre.samples[1].text = edited.metre.samples[1].text.replace('派发', '派法');
  edited.metre.samples[1].sha256 = crypto.createHash('sha256').update(edited.metre.samples[1].text, 'utf8').digest('hex');
  edited.metreSha256 = crypto.createHash('sha256').update(JSON.stringify(edited.metre), 'utf8').digest('hex');
  const changed = await verifyBaseline(write('edited.json', edited), {requireMetre: true});
  assert.equal(changed.ok, false);
  assert.ok(changed.diffs.some(d => d.startsWith('metre sample #2: sha256 mismatch')), changed.diffs.join('; '));
  assert.ok(!changed.diffs.some(d => d.startsWith('metre sample #1') || d.startsWith('metre sample #3')));

  // A baseline archived before Metre samples existed: reported, and failed only on request.
  const old = JSON.parse(JSON.stringify(recorded));
  delete old.metre; delete old.metreSha256;
  const lenient = await verifyBaseline(write('old.json', old));
  assert.equal(lenient.ok, true);
  assert.equal(lenient.metreChecked, false);
  const strict = await verifyBaseline(write('old.json', old), {requireMetre: true});
  assert.equal(strict.ok, false);
  assert.ok(strict.diffs.some(d => d.startsWith('metre: baseline has no Metre samples')));
});

test('legacy snapshot tolerates only platform separators in recorded fixture paths', () => {
  const win = String.raw`读 <WORKSPACE>\playbooks\toolbox.mjs。记 <STATE_ROOT>\目录\state.json；正则 \d+。`;
  const posix = String.raw`读 <WORKSPACE>/playbooks/toolbox.mjs。记 <STATE_ROOT>/目录/state.json；正则 \d+。`;
  const compare = text => portableBaselineSample(text, 'main');
  assert.equal(compare(win), compare(posix));
  assert.notEqual(compare(win), compare(posix.replace('toolbox.mjs', 'other.mjs')));
  assert.notEqual(compare(win), compare(posix.replace(String.raw`\d+`, '/d+')));
  assert.notEqual(compare(win), compare(posix.replace('正则', '改正文')));
});
