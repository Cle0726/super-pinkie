// 挑自己成品的样子（1-1 用户：「不是没有出错就行了的，要那种会爱挑毛病的」）。
//
// 只叫她「要求高一点」没用：她看自己刚做完的东西，总觉得没问题。所以换成一道真的工序：
// 做完一版、截图看过，就换个挑剔的身份，交出最难看的几处（在哪、为什么、改成什么样）；照着改完，再截图和上一版比。
// 差了就换回好的那版，最多三轮，手里始终是最好的一版。「没问题」不收，没改、改完没看也不收。
//
// - 只管新做或大改的、给人看的东西（网页、界面、PPT、海报、小游戏）；改个颜色、公文、视频不走这里。
//   Metre 有这件工具、按钮也能停，但不催它：它的固定说明有字数上限（A0-4），begin() 不对它布置。
// - 用户中途说的话排最前：那句话之后的版本才算数，之前的版本再好看也不换回去。
// - 用户点「就用这版」（或者打字说）：马上停。改完也看过的就是这版，改到一半的换回留底的那版，文件随即冻住，
//   只剩打开确认和交付。
// - 每一版留底在 <状态目录>/polish，几天后清掉；换回之前，现在的文件也另存一份。
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {wantsDesign} from './design-directions.mjs';
import {agentWorkspaceDir, isHonestIncomplete, isPathInside, resultText, toolResultFailed, toolTargetPaths} from './evidence-rules.mjs';
import {ASK_USER_TOOL} from './ask.mjs';
import {CONTINUATION_ONLY_PROMPT, PLUGIN_BUILD} from './mode-constants.mjs';
import {approval, sceneFor} from './taste.mjs';
import {routingKinds} from './work-cards.mjs';
import {classifyWorkKind, evidenceSignals} from './work-kinds.mjs';

export const TOOL = 'pinkie_critique';
export const LIMITS = Object.freeze({rounds: 3, first: 3, sessions: 60, files: 60, hashBytes: 20 * 1024 * 1024, bytes: 200 * 1024 * 1024, staleMs: 6 * 3600_000, keepMs: 3 * 24 * 3600_000, toolMs: 10 * 60_000});
const SESSION = /^agent:(?:main|project|thinking|learning|metre):/;
const CHILD = /:subagent:/;
const EDITS = /^(?:write|edit|apply_patch|multi_edit|create|update|code_edit|image_generate)$/;
const SHOT = /\.(?:png|jpe?g|webp)$/i;
// 说明、检查点、笔记改了不算改样子。
const PART = /\.(?:html?|css|s[ac]ss|less|m?jsx?|cjs|tsx?|vue|svelte|svg|png|jpe?g|webp|gif|pptx?|key|pdf|docx|py|json)$/i;
const OPENED = signal => ['screenshot', 'image_viewed', 'browser_open', 'doc_render'].includes(signal) || signal.startsWith('opened_deliverable');
const MADE = new Set(['produced:page', 'produced:doc', 'produced:image']);
const WAITING = /Background task started for \w+ generation\b/;
const UNDONE = /(?:还没|尚未|没)(?:有)?(?:全部)?(?:做|弄|画|写|改)(?:完|好)/;
const EMPTY = /^(?:没有?(?:什么|啥)?(?:问题|毛病)?|无|暂无|挺好|很好|还行|还好|不错|都好|满意|n\/?a|ok|none|nothing)[。.！!，,\s]*$/i;
const ENOUGH = /^(?:好了?|行了?|可以了?|够了|停|停下|就这样|别(?:再)?(?:改|挑)了?|不用(?:再)?(?:改|挑)了?)[吧啦呀。！!，,\s]*$/;

export const TOOL_DESCRIPTION = '挑自己刚做完的样子。新做或大改了给人看的东西（网页、界面、PPT、海报、封面、小游戏）才用；改个颜色、挪个位置、公文和视频不用。\n'
  + '做完一版，截图、用 read 打开看过，再换个身份来填：你是出了名难伺候的设计师，这件是别人做的。没报错、没出框只是及格，不算好看。'
  + '把最难看的写进 worst：在哪、为什么难看、改成什么样（写到字号、颜色、间距、位置）。第一次至少三处，最伤整体的放最前：主角不抢眼、像套模板、排得散、字没大小、图假或糊，都比差几像素要紧。\n'
  + '照着改完，重新截图，和上一版一起看，再调一次：better 填哪版好看，差了会自动换回好的那版。最多三轮，留最好的。';

const clip = (text, limit) => { const chars = [...String(text || '').replace(/\s+/g, ' ').trim()]; return chars.length > limit ? `${chars.slice(0, limit - 1).join('')}…` : chars.join(''); };
const stat = file => { try { const found = fs.statSync(file); return found.isFile() ? found : null; } catch { return null; } };
const hash = value => createHash('sha256').update(value).digest('hex');
const mark = file => { const found = stat(file); if (!found) return ''; return found.size > LIMITS.hashBytes ? `${found.size}:${Math.round(found.mtimeMs)}` : hash(fs.readFileSync(file)); };
const say = (text, details = {}, isError = false) => ({content: [{type: 'text', text}], details, ...(isError ? {isError: true} : {})});
const named = job => job.main.map(file => path.basename(file)).join('、') || '这件作品';

/** 网页自己用到的本地样式、脚本、图片：只认同一个文件夹里、这次动过的。 */
function linked(file, since) {
  const root = path.dirname(file), found = new Set(), queue = [file];
  while (queue.length && found.size < LIMITS.files) {
    const from = queue.shift();
    let text = '';
    try { text = fs.readFileSync(from, 'utf8'); } catch { continue; }
    for (const match of text.matchAll(/(?:\b(?:src|href)\s*=\s*["']([^"'#?]+)|url\(\s*["']?([^"')#?]+)|@import\s+["']([^"']+))/gi)) {
      const raw = (match[1] || match[2] || match[3]).trim();
      if (!raw || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) continue;
      let target; try { target = path.resolve(path.dirname(from), decodeURIComponent(raw)); } catch { continue; }
      const info = target !== file && isPathInside(target, root) && !found.has(target) ? stat(target) : null;
      if (!info) continue;
      if (info.mtimeMs >= since) found.add(target);
      if (/\.css$/i.test(target)) queue.push(target);
    }
  }
  return [...found];
}

export class Polish {
  constructor({root, artifacts = () => null, now = Date.now}) {
    Object.assign(this, {root, artifacts, now, jobs: new Map()});
    try {
      for (const name of fs.readdirSync(root)) {
        const dir = path.join(root, name);
        if (now() - fs.statSync(dir).mtimeMs > LIMITS.keepMs) fs.rmSync(dir, {recursive: true, force: true});
      }
    } catch {}
  }

  open(key, extra = {}) {
    this.jobs.delete(key);
    const at = this.now(), job = {key, at, asked: false, phase: 'making', round: 0, versions: [], base: 0, pending: false, notes: [], main: [], touched: new Set(), looks: [], running: new Map(), stop: null, sample: '', scene: '', made: false, paused: false, dir: path.join(this.root, `${hash(key).slice(0, 12)}-${at.toString(36)}`), ...extra};
    this.jobs.set(key, job);
    while (this.jobs.size > LIMITS.sessions) this.jobs.delete(this.jobs.keys().next().value);
    return job;
  }

  // ── 用户说话 ──

  /** 每条真的用户消息来一次，返回要放在消息旁边的话。 */
  begin({mode = '', sessionKey = '', prompt = '', work = prompt, sample = '', loose = false, phone = false}) {
    if (!SESSION.test(sessionKey) || CHILD.test(sessionKey) || !prompt) return '';
    const job = this.jobs.get(sessionKey), going = job && job.phase !== 'done' && this.now() - (job.last || job.at) < LIMITS.staleMs;
    if (job) Object.assign(job, {made: false, paused: false, running: new Map()});
    const more = CONTINUATION_ONLY_PROMPT.test(prompt), found = more ? null : sceneFor(work, mode, going ? job.scene : '');
    if (going && !(found?.own && found.fresh)) {
      // 还没做出第一版（先问了风格、先列了计划）：还是这件。
      if (job.phase === 'making') { if ((job.idle = (job.idle || 0) + 1) > 4) this.jobs.delete(sessionKey); return ''; }
      if (job.stop || approval(prompt) || ENOUGH.test(prompt.trim())) { this.finish(sessionKey); job.stop.told = true; return this.closing(job); }
      if (!more) this.note(sessionKey, prompt);
      return this.resume(job);
    }
    const {kinds = []} = routingKinds(classifyWorkKind(work, {mode}), work, {mode});
    if (!phone && !more && kinds[0] !== 'video_motion' && wantsDesign(kinds, work)) this.open(sessionKey, {asked: true, scene: found.scene, sample, loose});
    // 手上那件已经交了：后面的小改、闲聊不再逼她挑一遍。
    else this.jobs.delete(sessionKey);
    return '';
  }

  /** 她正干着，用户插了一句（没有另开一轮）。同一句话会从两个口子进来，只记一次。 */
  note(sessionKey, text) {
    const job = this.jobs.get(sessionKey), said = clip(text, 200);
    if (!said || job?.phase !== 'polishing' || job.stop || CONTINUATION_ONLY_PROMPT.test(said) || job.notes.includes(said)) return;
    job.notes.push(said);
  }
  heard(sessionKey, text) {
    const job = this.jobs.get(sessionKey);
    if (job?.phase === 'polishing' && (approval(text) || ENOUGH.test(String(text).trim()))) this.finish(sessionKey);
    else this.note(sessionKey, text);
  }

  resume(job) {
    const half = this.stamp(this.files(job)) !== this.version(job, job.base)?.stamp;
    return `【上一件还在改样子】${named(job)}，挑到第 ${job.round} 轮，留底的是第 ${job.base} 版。${half ? '现在的文件在那之后又动过，可能改到一半，先读一遍再接着。' : ''}`
      + `${job.notes.length ? '这条消息说的排最前，先改它，再改你自己挑的。' : ''}改完截图看过，再调 ${TOOL} 接着挑。这条说的要是另一件事，先办那件。`;
  }

  // ── 文件和留底 ──

  files(job) {
    const main = job.main.filter(stat), seen = new Set(main);
    for (const file of [...main.filter(item => /\.html?$/i.test(item)).flatMap(item => linked(item, job.at)), ...job.touched]) if (seen.size < LIMITS.files && stat(file)) seen.add(file);
    return [...seen];
  }
  stamp(files) { return hash([...files].sort().map(file => `${file}\n${mark(file)}`).join('\n')); }
  version(job, n) { return job.versions.find(item => item.n === n); }

  /** 最后一次改完以后，真的看过样子没有。看的是改之前的旧截图，或者只看了素材，都不算。 */
  seen(job, files) {
    const changed = Math.max(...files.map(file => stat(file)?.mtimeMs || 0));
    return job.looks.filter(look => look.at >= changed && (!look.file || job.main.includes(look.file) || (stat(look.file)?.mtimeMs || 0) >= changed));
  }

  keep(job, files, looks) {
    const n = job.versions.length + 1, dir = path.join(job.dir, `v${n}`);
    fs.mkdirSync(dir, {recursive: true, mode: 0o700});
    let room = LIMITS.bytes;
    const kept = [];
    files.forEach((file, index) => {
      const size = stat(file)?.size || 0;
      if ((room -= size) < 0) return;
      const snap = path.join(dir, `${index}${path.extname(file)}`);
      fs.copyFileSync(file, snap, fs.constants.COPYFILE_FICLONE);
      kept.push({file, snap, mark: mark(file), at: stat(file).mtime});
    });
    // look-page 每次都写同一个文件名，不另存一份，下一轮就没有上一版可比了。
    const shots = [...new Set(looks.map(look => look.file).filter(file => file && SHOT.test(file)))].slice(0, 4).map((file, index) => {
      const snap = path.join(dir, `shot-${index + 1}${path.extname(file)}`);
      try { fs.copyFileSync(file, snap); return snap; } catch { return ''; }
    }).filter(Boolean);
    const version = {n, files: kept, shots, stamp: this.stamp(files)};
    job.versions.push(version);
    return version;
  }

  /** 换回第 n 版。现在的样子先另存，真有用的东西不会没了。 */
  restore(job, n) {
    const version = this.version(job, n);
    let changed = 0;
    for (const [index, {file, snap, mark: was, at}] of (version?.files || []).entries()) {
      if (mark(file) === was) continue;
      try {
        if (stat(file)) {
          const aside = path.join(job.dir, `before-v${n}-${this.now().toString(36)}`);
          fs.mkdirSync(aside, {recursive: true, mode: 0o700});
          fs.copyFileSync(file, path.join(aside, `${index}-${path.basename(file)}`));
        } else fs.mkdirSync(path.dirname(file), {recursive: true});
        fs.copyFileSync(snap, file);
        // 时间也还原：这一版当时就看过，不用当成新改的再看一遍。
        fs.utimesSync(file, at, at);
        changed += 1;
        try { this.artifacts()?.record({file, sessionKey: job.key, source: 'tool'}); } catch {}
      } catch {}
    }
    return changed;
  }

  // ── 她来挑 ──

  critique(key, params = {}, base = '') {
    const job = this.jobs.get(key) || this.open(key);
    if (job.stop) { this.settle(job); job.stop.told = true; return say(this.closing(job), this.status(key) || {}); }
    const given = (Array.isArray(params.files) ? params.files : []).filter(file => typeof file === 'string' && file.trim()).map(file => path.resolve(base || '.', file.trim())).filter(stat).slice(0, LIMITS.files);
    if (given.length) job.main = given;
    const files = this.files(job);
    if (!job.main.some(stat)) return say('files 填成品的完整路径，网页连同它自己的样式、脚本和图片。这几个路径现在没有文件。', {}, true);
    const stamp = this.stamp(files), last = this.version(job, job.base);
    if (last?.stamp === stamp) return say(job.phase === 'done' ? `已经挑完了，留的是第 ${job.base} 版，直接交。` : '和上一版一模一样，还没改。先照挑出来的改，截图看过再来。', {}, job.phase !== 'done');
    const looks = this.seen(job, files);
    if (!looks.length) return say('最后一次改完以后还没看过。重新截图（网页截桌面和手机两种宽度，PPT 转成图片），用 read 打开，再来挑。', {}, true);

    const noted = job.notes.length > 0, better = ['now', 'last'].includes(params.better) ? params.better : '';
    if (last && !noted && !better) return say(`better 没填：${last.shots.length ? `上一版的截图在 ${last.shots.join('、')}，和现在的一起打开比，` : '和上一版比，'}哪版好看？now 是现在这版，last 是上一版。`, {}, true);
    // 三轮都用完了，或者第三次来时她说得出还剩什么、为什么不改，就到此为止。
    const left = clip(params.left, 200), over = job.round >= LIMITS.rounds || (job.round >= LIMITS.rounds - 1 && left.length >= 8 && !EMPTY.test(left));
    const worst = (Array.isArray(params.worst) ? params.worst : []).map(item => ({where: clip(item?.where, 80), why: clip(item?.why, 160), fix: clip(item?.fix, 200)}));
    const solid = worst.filter(item => item.where.length >= 2 && item.why.length >= 4 && item.fix.length >= 4 && !EMPTY.test(item.why) && !EMPTY.test(item.fix));
    const need = job.round ? 1 : LIMITS.first;
    if (!over && solid.length < need) return say(`「没问题」不收。${job.round ? '再指出现在最难看的一处' : `至少指出 ${need} 处最难看的`}：在哪、为什么难看、改成什么样，三样都写具体。想不出就把截图缩小看：第一眼看到的是不是最该看的？盖住名字像不像随便哪个模板？字有没有大小？图像不像真的？`, {}, true);

    const version = this.keep(job, files, looks);
    job.notes = []; job.pending = false; job.phase = 'polishing';
    let back = '';
    if (last && !noted && better === 'last') { this.restore(job, last.n); back = `已经换回第 ${last.n} 版，从它接着改。`; } else job.base = version.n;
    const now = this.version(job, job.base);
    if (over) {
      job.phase = 'done';
      return say(`挑完了，留的是第 ${job.base} 版，已经在原来的位置上。${back ? '打开看一眼确认是它，' : ''}直接交给用户：一句话说成品是什么样，不报轮次，也不说哪里挑过。`, {phase: 'done', version: job.base});
    }
    job.round += 1; job.pending = true;
    const good = job.round > 1 ? '' : job.sample ? `旁边摆一张好的：用户满意过的那件在 ${job.sample}，打开它，和你的截图并排看，${job.loose ? '只比做工（齐不齐、细不细、字清不清楚），差得最远的先补；样子按这次挑的方向，别往它那边靠。' : '差得最远的先补。'}\n`
      : '旁边摆一张好的：拿开工时看过的参考；没有就想这一类里做得最好的那家，它比你强在哪，先补哪。\n';
    return say(`第 ${job.round} 轮（最多 ${LIMITS.rounds} 轮），第 ${version.n} 版留底了。${back}\n${good}`
      + '尺子只有一把，前面的压后面的：用户说过的话，这次定的方向（或项目原来的风格），playbooks/design-review.md。别的手册和技能里的数字对不上，不理。\n'
      + `从第一处开始，照你写的真的改，别只调几个数。改完重新截图，和上一版${now.shots.length ? `（${now.shots.join('、')}）` : ''}一起用 read 打开比，再调一次 ${TOOL}。`, this.status(key) || {});
  }

  // ── 就用这版 ──

  finish(key) {
    const job = this.jobs.get(key);
    if (job?.phase !== 'polishing' || !job.versions.length) return {ok: false};
    job.stop ||= {at: this.now(), n: 0, half: false, told: false, opened: false};
    if (!this.busy(job)) this.settle(job);
    return {ok: true, ...this.status(key)};
  }
  busy(job, except = '') { return [...job.running].some(([id, at]) => id !== except && this.now() - at < LIMITS.toolMs); }

  /** 定下是哪一版，并且一直守住它：之后不管哪个工具又动了文件，都换回来。 */
  settle(job) {
    if (!job.stop.n) {
      const files = this.files(job), looks = this.seen(job, files);
      if (this.stamp(files) === this.version(job, job.base).stamp) job.stop.n = job.base;
      else if (looks.length) job.stop.n = job.base = this.keep(job, files, looks).n;
      else { job.stop.n = job.base; job.stop.half = true; }
      job.pending = false; job.notes = [];
    }
    return this.restore(job, job.stop.n);
  }
  closing(job) {
    return `【用户说就用这版】样子不再改了，留的是第 ${job.stop.n || job.base} 版，已经在原来的位置上${job.stop.half ? '（改到一半的没要）' : ''}。现在只做两件事：打开 ${named(job)} 看一眼，确认能正常打开；然后交给用户，一两句说清在哪、怎么打开。清单里剩下的打磨步骤删掉。`;
  }

  // ── 工具前后 ──

  beforeTool(event = {}, ctx = {}) {
    const job = this.jobs.get(ctx.sessionKey);
    if (!job) return undefined;
    const name = String(event.toolName || '').toLowerCase(), id = String(event.toolCallId || ctx.toolCallId || name);
    if (job.stop && name !== TOOL) {
      if (!this.busy(job)) this.settle(job);
      const first = !job.stop.told;
      job.stop.told = true;
      if (first || EDITS.test(name)) return {block: true, blockReason: this.closing(job)};
    }
    job.running.set(id, this.now());
    return undefined;
  }

  afterTool(event = {}, ctx = {}) {
    const key = String(ctx.sessionKey || '');
    if (!SESSION.test(key) || CHILD.test(key)) return;
    const name = String(event.toolName || '').toLowerCase(), failed = Boolean(event.error || toolResultFailed(event.result)), output = resultText(event.result);
    let job = this.jobs.get(key);
    job?.running.delete(String(event.toolCallId || ctx.toolCallId || name));
    if (name === TOOL) return;
    const signals = failed ? [] : evidenceSignals({name, params: event.params || {}, output, ok: true}), base = agentWorkspaceDir(ctx);
    const made = signals.some(signal => MADE.has(signal)), looked = signals.includes('image_viewed');
    // 没先布置、她自己想起来挑的：刚才那几下也算在这件里。
    if (!job && (made || looked)) job = this.open(key, {at: this.now() - LIMITS.toolMs});
    if (!job) return;
    job.last = this.now();
    job.paused = name === ASK_USER_TOOL || WAITING.test(output);
    if (made) job.made = true;
    if (!failed && EDITS.test(name)) for (const file of toolTargetPaths(name, event.params || {}, base)) if (PART.test(file) && stat(file) && job.touched.size < LIMITS.files) job.touched.add(file);
    if (looked) {
      const files = ['path', 'file_path', 'filePath', 'image', 'file'].map(field => event.params?.[field]).filter(value => typeof value === 'string' && SHOT.test(value)).map(value => path.resolve(base || '.', value));
      job.looks.push(...(files.length ? files : ['']).map(file => ({file, at: this.now()})));
      job.looks = job.looks.slice(-40);
    }
    if (!job.stop) return;
    if (!this.busy(job)) this.settle(job);
    if (job.stop.told && signals.some(OPENED)) job.stop.opened = true;
  }

  /** 一轮正常答完就是交了；被打断的留着，用户的话来了接着挑。 */
  ended(key, {success = false} = {}) {
    const job = this.jobs.get(key);
    if (!job) return;
    job.running.clear();
    if (job.stop) { this.settle(job); job.phase = 'done'; job.stop = null; } else if (success && !job.paused && (job.phase === 'polishing' || job.made)) job.phase = 'done';
  }

  /** 要交了还没挑过、挑了没比、点了「就用这版」还没打开：返回该补的那一步。提不提醒、提醒几次由交付核验定。 */
  missing(key, reply = '') {
    const job = this.jobs.get(key);
    if (!job || job.paused || job.phase === 'done' || UNDONE.test(reply) || isHonestIncomplete(reply)) return '';
    if (job.stop) return job.stop.opened ? '' : this.closing(job);
    if (job.pending) return `第 ${job.round} 轮挑出来的还没比过：改完截图看过，再调一次 ${TOOL}，better 填哪版好看`;
    return job.asked && job.made && !job.versions.length ? `样子还没挑过：截图用 read 打开，再调 ${TOOL}，以最挑剔的眼光说出最难看的三处，照着改` : '';
  }

  /** 界面要的：只有正在挑、正在收尾时才有。 */
  status(key) {
    const job = this.jobs.get(key);
    return job?.phase === 'polishing' ? {phase: job.stop ? 'closing' : 'polishing', round: job.round, max: LIMITS.rounds} : null;
  }
}

const text = {type: 'string'};
export const createCritiqueTool = (polish, ctx) => ({
  name: TOOL, label: '挑成品的毛病', description: TOOL_DESCRIPTION,
  parameters: {type: 'object', additionalProperties: false, properties: {
    files: {type: 'array', items: text, description: '成品的完整路径，网页连同自己的样式、脚本、图片。第一次必填'},
    worst: {type: 'array', maxItems: 6, description: '最难看的几处，最伤整体的放最前。better 填 last 时，写换回那版里还要改的', items: {type: 'object', additionalProperties: false, properties: {where: text, why: text, fix: text}, required: ['where', 'why', 'fix']}},
    better: {type: 'string', enum: ['now', 'last'], description: '第二次起必填：现在这版好看填 now，上一版好看填 last'},
    left: {...text, description: '改过两轮，剩下的真不值得改才填：还剩哪里最弱、为什么不改'},
  }},
  async execute(_id, params) {
    try { return polish.critique(String(ctx?.sessionKey || ''), params || {}, agentWorkspaceDir(ctx)); }
    catch (error) { return say(`这次没记上：${clip(error?.message, 160)}。成品没动，照你看到的毛病接着改就行。`, {}, true); }
  },
});

const shared = globalThis.__pinkiePolish instanceof Map ? globalThis.__pinkiePolish : (globalThis.__pinkiePolish = new Map());
/** 插件会被装载好几份，跑钩子的和答接口的不是同一份：正在挑的全进程只留一份。 */
export function registerPolish(api, {root, artifacts, locked = () => false}) {
  const id = `${PLUGIN_BUILD}:${root}`, polish = shared.get(id) || new Polish({root, artifacts});
  polish.artifacts = artifacts;
  shared.set(id, polish);
  const safely = run => (event = {}, ctx = {}) => { try { return run(event, {...ctx, sessionKey: String(ctx.sessionKey || event.sessionKey || '')}); } catch { return undefined; } };
  api.registerTool?.(ctx => (SESSION.test(String(ctx?.sessionKey || '')) && !CHILD.test(String(ctx.sessionKey)) && !locked(ctx) ? createCritiqueTool(polish, ctx) : null), {name: TOOL});
  api.on?.('before_tool_call', safely((event, ctx) => polish.beforeTool(event, ctx)), {priority: 1000});
  api.on?.('after_tool_call', safely((event, ctx) => polish.afterTool(event, ctx)));
  api.on?.('agent_end', safely((event, ctx) => polish.ended(ctx.sessionKey, {success: Boolean(event.success)})));
  api.registerGatewayMethod?.('pinkie.polish.finish', ({params, respond}) => {
    const key = String(params?.sessionKey || '');
    if (!SESSION.test(key)) return respond(false, undefined, {code: 'INVALID_REQUEST', message: '缺少有效会话标识'});
    try { return respond(true, polish.finish(key)); } catch { return respond(false, undefined, {code: 'UNAVAILABLE', message: '没停下来，再点一次'}); }
  }, {scope: 'operator.admin'});
  return polish;
}
