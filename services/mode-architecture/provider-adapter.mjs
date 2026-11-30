// K8-1 P5-0: the adapter boundary, independent of provider SDKs and Effect.
// Event payloads beyond the documented terminal fields remain provider/consumer-defined.
export const ADAPTER_EVENT_KINDS = Object.freeze([
  'app_thread.created', 'provider_session.updated', 'provider_thread.updated',
  'provider_turn.updated', 'node.updated', 'subagent.updated', 'message.updated',
  'turn_item.updated', 'steer.updated', 'background_work.updated', 'command_output.delta',
  'prompt_suggestion.updated', 'runtime_request.updated', 'plan.updated', 'turn.terminal',
]);

export const REQUIRED_METHODS = Object.freeze([
  'ensureThread', 'resumeThread', 'startTurn', 'steerTurn', 'interruptTurn',
  'respondToRuntimeRequest', 'readThreadSnapshot', 'rollbackThread', 'forkThread', 'events',
]);
export const OPTIONAL_METHODS = Object.freeze([
  'subscribeEvents', 'hasPendingBackgroundWork', 'hasPendingBackgroundWorkForThread',
  'injectHistory', 'resumeTurn', 'compactThread', 'applyModelSelection', 'applyThreadTitle',
  'stopTask', 'awaitBackgroundTasks', 'stopSubagent', 'unloadThread', 'uploadFeedback',
  'mcpApps', 'getModelContextWindow',
]);

const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Construct a shallow-frozen event; `kind` cannot be overridden by fields. */
export function createAdapterEvent(kind, fields = {}) {
  if (!ADAPTER_EVENT_KINDS.includes(kind)) throw new TypeError(`unknown adapter event kind: ${String(kind)}`);
  if (!plainObject(fields)) throw new TypeError('event fields must be an object');
  if (Object.hasOwn(fields, 'kind')) throw new TypeError('event fields must not contain kind');
  if (kind === 'turn.terminal') {
    if (!['completed', 'interrupted', 'cancelled', 'failed'].includes(fields.status)) {
      throw new TypeError('turn.terminal requires a valid status');
    }
    if (!['reusable', 'broken'].includes(fields.threadDisposition)) {
      throw new TypeError('turn.terminal requires a valid threadDisposition');
    }
    if (fields.status === 'failed' && (!plainObject(fields.failure) || fields.retry == null)) {
      throw new TypeError('failed turn.terminal requires failure and retry');
    }
  }
  return Object.freeze({...fields, kind});
}

/** events is a stream (sync/async iterable), or a method returning a stream. */
export function assertSessionRuntime(runtime) {
  const missing = REQUIRED_METHODS.filter(name => {
    const value = runtime?.[name];
    return name === 'events'
      ? !(typeof value === 'function' || (value != null && typeof value === 'object' &&
        (typeof value[Symbol.asyncIterator] === 'function' || typeof value[Symbol.iterator] === 'function')))
      : typeof value !== 'function';
  });
  if (missing.length) throw new TypeError(`missing required SessionRuntime methods/stream: ${missing.join(', ')}`);
  for (const name of OPTIONAL_METHODS) {
    if (runtime[name] != null && name !== 'mcpApps' && typeof runtime[name] !== 'function') {
      throw new TypeError(`optional SessionRuntime method ${name} must be a function`);
    }
  }
  return runtime;
}

// Ordered from most to least permissive, matching engines-bridge LEVELS. Do not import the
// bridge: it loads process/IO dependencies and this module must remain an isolated contract.
export const RUNTIME_MODES = Object.freeze(['full-access', 'auto', 'auto-accept-edits', 'approval-required']);
export function normalizeRuntimePolicy(policy = {}) {
  if (!plainObject(policy)) throw new TypeError('runtime policy must be an object');
  const {runtimeMode = 'full-access', maxRuntimeMode = 'full-access',
    interactionMode = 'default', cwd, approvalPolicy, sandboxPolicy} = policy;
  const requested = RUNTIME_MODES.indexOf(runtimeMode);
  const ceiling = RUNTIME_MODES.indexOf(maxRuntimeMode);
  if (requested < 0) throw new TypeError('invalid runtimeMode');
  if (ceiling < 0) throw new TypeError('invalid maxRuntimeMode');
  if (!['default', 'plan'].includes(interactionMode)) throw new TypeError('invalid interactionMode');
  if (cwd !== undefined && (typeof cwd !== 'string' || !cwd.trim())) throw new TypeError('cwd must be a non-empty string');
  return {runtimeMode: RUNTIME_MODES[Math.max(requested, ceiling)], interactionMode,
    cwd, approvalPolicy, sandboxPolicy, maxRuntimeMode};
}

/** Normalize provider failures without retaining messages or credentials in the result. */
export function classifyAdapterFailure(error) {
  const obj = error != null && typeof error === 'object' ? error : {};
  const parts = typeof error === 'string' || typeof error === 'number' ? [String(error)] :
    [obj.class, obj.name, obj.code, obj.status, obj.statusCode, obj.message].filter(v => typeof v === 'string' || typeof v === 'number').map(String);
  const text = parts.join(' ');
  let kind = 'unknown';
  if (/usage[_ -]?limit|rate[_ -]?limit|quota|resource[_ -]?exhausted|\u989d\u5ea6(?:\u5df2)?(?:\u7528\u5b8c|\u8017\u5c3d|\u4e0d\u8db3)|\u914d\u989d(?:\u5df2)?(?:\u7528\u5b8c|\u8017\u5c3d|\u4e0d\u8db3)|\b429\b/i.test(text)) kind = 'usage_limit';
  else if (/\b401\b|\b403\b|auth|unauthori[sz]ed|forbidden|login|credential|\u767b\u5f55|\u8ba4\u8bc1/i.test(text)) kind = 'auth';
  else if (/network|fetch failed|econn|enotfound|eai_again|etimedout|socket|\u7f51\u7edc|\u8fde\u63a5\u8d85\u65f6/i.test(text)) kind = 'network';
  else if (/interrupt|abort|cancel|\u505c\u6b62|\u4e2d\u65ad|\u53d6\u6d88/i.test(text)) kind = 'interrupted';
  const result = {class: kind};
  if (kind === 'usage_limit' && (typeof obj.resetAt === 'string' && obj.resetAt.trim() ||
      typeof obj.resetAt === 'number' && Number.isFinite(obj.resetAt))) result.resetAt = obj.resetAt;
  return result;
}
