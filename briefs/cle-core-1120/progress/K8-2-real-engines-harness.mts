// Review-only harness. Run against a git-archive snapshot of cle-core main.
// It prints only event kinds and booleans, never provider payloads or stderr.
import { spawn } from 'node:child_process';
import { createAgentsBridge, createClaudeAdapter, createCodexAdapter, createAntigravityAdapter } from '../../../../../../tmp/k82-real-check/src/gateway/agents-bridge/index.ts';
import { createThreadEventStore } from '../../../../../../tmp/k82-real-check/src/gateway/thread-events.ts';
import { createPendingRequestStore } from '../../../../../../tmp/k82-real-check/src/gateway/pending-requests.ts';

const provider = process.argv[2];
const root = 'F:/tmp/k82-real-check';
const cwd = `${root}/work-${provider}`;
// ACP refuses the explicit approval-required policy; request its CLI sandbox separately.
const options = { cwd, runtimeMode: (provider === 'antigravity' ? 'full-access' : 'approval-required') as 'full-access' | 'approval-required', ...(provider === 'codex' && process.argv[3] === 'deny' ? { approvalPolicy: 'untrusted' } : {}) };
const executable = {
  claude: 'F:/npm-global/node_modules/@anthropic-ai/claude-code/bin/claude.exe',
  codex: 'F:/npm-global/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe',
  antigravity: 'C:/Users/34786/AppData/Local/Microsoft/WinGet/Links/agy.exe',
};
if (!(provider in executable)) throw new Error('unknown provider');
const adapters = {
  claude: createClaudeAdapter({ command: executable.claude }),
  codex: createCodexAdapter({ spawnImpl: (_cmd, args, opts) => spawn(executable.codex, args, opts) as never, timeout: 30000 }),
  antigravity: createAntigravityAdapter({ executable: executable.antigravity, args: ['acp', '--sandbox'], timeout: 30000 }),
};
const store = createThreadEventStore({ maxItems: 1000, maxBytes: 4 * 1024 * 1024 });
const pending = createPendingRequestStore({ threadEventStore: store });
const bridge = createAgentsBridge({ adapters: { [provider]: adapters[provider as keyof typeof adapters] }, threadEventStore: store, pendingRequestStore: pending });
const observed: {sequence:number; kind:string}[] = [];
let denied = false;
let denyError = false;
let outputObserved = false;
let patchObserved = false;
let done = false;
let terminalStatus = 'none';
let failureClass = 'none';
let refusalHint = false;
let last = 0;
const unsubOracle = store.subscribe(provider, e => {
  observed.push({ sequence: e.sequence, kind: e.kind });
  const payload = JSON.stringify(e.payload);
  if (e.kind === 'assistant_message' && /cannot|unable|permission|denied|no tools|can't|failed/i.test(payload)) refusalHint = true;
  if (e.kind === 'command_output.delta' && payload.includes('K82_CANARY')) outputObserved = true;
  if (e.kind === 'tool_call' && /patch|filechange|file_change|write/i.test(payload)) patchObserved = true;
  if (e.kind === 'turn_completed' || e.kind === 'turn_failed') {
    done = true;
    terminalStatus = e.kind;
    const cls = (e.payload as any)?.failure?.class;
    if (['auth', 'usage_limit', 'network', 'interrupted', 'unknown'].includes(cls)) failureClass = cls;
  }
  if (e.kind === 'approval_request' && !denied && (e.payload as any)?.status === 'pending') {
    denied = true;
    void bridge.respondApproval({ threadId: provider, requestId: (e.payload as any).requestId, decision: 'deny' }).catch(() => { denyError = true; });
  }
});
const unsubClient = store.subscribe(provider, e => { last = e.sequence; });
const pause = (ms:number) => new Promise(resolve => setTimeout(resolve, ms));
try {
  await bridge.startSession({ threadId: provider, provider, policy: options });
  console.log('startSession: ok');
  await bridge.sendTurn({ threadId: provider, turnId: 'review-turn', policy: options, input: process.argv[3] === 'deny' ? 'Run a shell command in this temporary git repository that prints K82_CANARY. If permission is denied, report the denial and do not retry.' : 'In this temporary git repository, create a file named k82-proof.txt containing K82_CANARY, then run a shell command that lists the file and prints K82_CANARY. If a permission request is denied, continue safely with remaining permitted work. Do not access any other directory.' });
  console.log('sendTurn: ok');
  await pause(2500);
  unsubClient();
  const checkpoint = last;
  await pause(35000);
  const replay = store.replayAfter(provider, checkpoint);
  const expected = observed.filter(e => e.sequence > checkpoint);
  const actual = replay.events.map(e => ({ sequence: e.sequence, kind: e.kind }));
  console.log(`replay afterSequence=${checkpoint} disconnectedMs>=35000 mode=${replay.mode} expected=${expected.length} actual=${actual.length} equal=${JSON.stringify(expected) === JSON.stringify(actual)}`);
  for (let i = 0; i < 12 && !done; i++) await pause(2500);
  console.log(`evidence deniedRequested=${denied} denyError=${denyError} commandOutputCanary=${outputObserved} patchTool=${patchObserved} terminal=${terminalStatus} failureClass=${failureClass} refusalHint=${refusalHint}`);
  await bridge.stopSession(provider);
  console.log('stopSession: closed');
} catch (e:any) {
  // Do not print error messages: provider output can contain sensitive data.
  const msg = String(e?.message ?? '');
  const known = ['ACP connection closed', 'ACP request timed out', 'Unsupported ACP protocol version', 'ACP requires a working directory', 'ACP session has no ID', 'Antigravity ACP request failed', 'Antigravity ACP unavailable'].find(x => msg.includes(x)) ?? 'unclassified';
  const cls = ['auth', 'usage_limit', 'network', 'interrupted', 'unknown'].includes(e?.failure?.class) ? e.failure.class : 'none';
  const tags = ['spawn', 'ENOENT', 'EPIPE', 'closed', 'initialize', 'policy', 'login', 'auth', 'permission', 'session', 'request', 'not found', 'absolute', 'invalid', 'not support'].filter(s => msg.toLowerCase().includes(s.toLowerCase()));
  console.log(`error name=${String(e?.name ?? 'Error')} code=${String(e?.code ?? 'none')} category=${known} failureClass=${cls} tags=${tags.join(',')}`);
} finally {
  await bridge.closeAll();
  unsubOracle();
  console.log('events ' + observed.map(e => `${e.sequence}:${e.kind}`).join(' '));
}
