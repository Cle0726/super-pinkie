// 添加账号（登录 / 导入）、导出格式选择、官方钥匙与自定义平台预设、从平台建线路、扩展插件商店。
import { api } from '../api.js';
import { h, icon, toast, confirm, attempt, modal, segmented, loading, empty, PLAN_NAMES } from '../ui.js';
import { base, canAdd, isCore } from './model.js';
import { mountLoginBrowser } from './browser-view.js';

let serverBrowserCache = null;
async function hasServerBrowser() {
  if (serverBrowserCache === null) {
    try { serverBrowserCache = Boolean((await api.get('browser/status'))?.available); }
    catch { serverBrowserCache = false; }
  }
  return serverBrowserCache;
}

const cancelButton = (view) => h('button', { type: 'button', class: 'btn quiet', onclick: () => view().close() }, '取消');
const field = (label, control, top) => h('label', { class: `field${top ? ' top' : ''}` }, h('span', null, label), control);
const lines = (value) => [...new Set(value.split('\n').map((x) => x.trim()).filter(Boolean))];

// ── 碧琪登录助手浏览器扩展通信桥（不挂 window.__*，通过 dataset.pinkieExt 与 postMessage 握手）──
const extVersion = () => document.documentElement?.dataset?.pinkieExt || '';
let extSeq = 0;
function extCall(action, data = {}, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (!extVersion()) { resolve({ ok: false, error: '未检测到「碧琪登录助手」插件。' }); return; }
    const reqId = `pk-${++extSeq}-${Date.now()}`;
    const timer = setTimeout(() => { window.removeEventListener('message', onMsg); resolve({ ok: false, error: '插件没有响应，请刷新页面重试。' }); }, timeoutMs);
    const onMsg = (ev) => {
      if (ev.source !== window || ev.origin !== window.location.origin) return;
      if (ev.data?.type === 'PINKIE_EXT_RES' && ev.data.reqId === reqId) {
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        resolve({ ok: Boolean(ev.data.ok), payload: ev.data.payload, error: ev.data.error });
      }
    };
    window.addEventListener('message', onMsg);
    window.postMessage({ type: 'PINKIE_EXT_REQ', reqId, action, ...data }, window.location.origin);
  });
}

// ---------- 批量导入：选文件 / 拖拽 / 贴任意社区格式，平台与格式自动识别；先预览，再导入 ----------
function pasted(text) {
  const raw = text.trim();
  return raw ? [{ name: '粘贴', content: raw }] : [];
}
const WILL = { new: ['新的', 'ok'], exists: ['已有', 'faint'], bad: ['不能导入', 'bad'] };
const item = (title, sub, tag, tone) => h('li', null, h('strong', null, title, sub && h('small', { class: 'faint' }, ` ${sub}`)), h('span', { class: tone }, tag));

function importForm(content, view, ctx, target) {
  const file = h('input', { type: 'file', accept: '.json,.jsonl,.ndjson,.csv,.tsv,.txt,application/json,text/csv,text/plain', multiple: true, hidden: true });
  const chosen = h('span', { class: 'faint clip' });
  let pickedFiles = [];
  const updateChosen = () => { chosen.textContent = pickedFiles.length ? `已选 ${pickedFiles.length} 个文件` : ''; };
  file.addEventListener('change', () => { pickedFiles = [...file.files]; updateChosen(); });
  const area = h('textarea', {
    rows: '6', spellcheck: 'false', autocapitalize: 'none', autocomplete: 'off',
    'aria-label': '贴 JSON、CSV、JSONL 或令牌',
    placeholder: '贴任意社区格式：CPA / Sub2API / C.le / Codex / Claude / kiro.rs / Cursor / CSV / JSONL / 每行一条令牌',
  });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn solid' }, '预览');

  const form = h('form', {
    class: 'dropzone',
    ondragover: (e) => { e.preventDefault(); form.classList.add('dropping'); },
    ondragleave: (e) => { if (!form.contains(e.relatedTarget)) form.classList.remove('dropping'); },
    ondrop: (e) => {
      e.preventDefault();
      form.classList.remove('dropping');
      if (e.dataTransfer?.files?.length) { pickedFiles = [...e.dataTransfer.files]; updateChosen(); }
    },
    onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      const list = [...await Promise.all(pickedFiles.map(async (f) => ({ name: f.name, content: await f.text() }))), ...pasted(area.value)];
      if (!list.length) { error.textContent = '先选文件、拖入文件或粘贴内容'; return; }
      if (list.length > 300) { error.textContent = '一次最多 300 个文件'; return; }
      if (new Blob(list.map((x) => x.content)).size > 4e6) { error.textContent = '合计不能超过 4 MB'; return; }
      submit.disabled = true;
      // 后端会把文件名打码：发序号过去，回来再对上本地的名字
      const files = list.map((x, i) => ({ name: String(i + 1), content: x.content }));
      const named = (row) => ({ ...row, source: list[Number(row.file) - 1]?.name ?? '' });
      const res = await attempt(api.post('platforms/import/preview', { files, platform: target }));
      submit.disabled = false;
      if (!res.ok) { error.textContent = res.error.message; return; }
      review(files, res.data.items.map(named), named);
    },
  },
    h('div', { class: 'pickfile' }, h('button', { type: 'button', class: 'btn', autofocus: true, onclick: () => file.click() }, icon('upload'), '选文件'), chosen, file),
    area,
    h('p', { class: 'faint hint' }, '支持拖拽文件；自动识别 CPA、Sub2API、C.le、各本机客户端、kiro.rs、Any2API、CSV、JSONL、Base64 与令牌行（自动去除密码）'),
    error,
    h('div', { class: 'actions' }, cancelButton(view), submit));

  function review(files, items, named) {
    const fresh = items.filter((x) => x.state === 'new').length;
    const known = items.filter((x) => x.state === 'exists').length;
    const overwrite = h('input', { type: 'checkbox' });
    const go = h('button', { type: 'button', class: 'btn solid' });
    const failure = h('p', { class: 'form-error', role: 'alert' });
    // 文件里自己重复的、已经有的钥匙，覆盖也没意义
    const replaceable = items.filter((x) => x.state === 'exists' && !x.message && x.platform !== 'custom-claude').length;
    const total = () => fresh + (overwrite.checked ? replaceable : 0);
    const paint = () => { go.textContent = `导入 ${total()} 个`; go.disabled = !total(); };
    overwrite.addEventListener('change', paint);
    go.addEventListener('click', async () => {
      go.disabled = true;
      const res = await attempt(api.post('platforms/import', { files, overwrite: overwrite.checked, platform: target }));
      if (!res.ok) { failure.textContent = res.error.message; paint(); return; }
      done(res.data, named);
    });
    paint();
    content.replaceChildren(
      h('p', { role: 'status' }, [`新的 ${fresh}`, known && `已有 ${known}`, items.length - fresh - known && `不能导入 ${items.length - fresh - known}`].filter(Boolean).join(' · ')),
      h('ul', { class: 'results preview' }, items.map((x) => {
        const [tag, tone] = WILL[x.state];
        const sub = [x.platformName, x.format].filter(Boolean).join(' · ');
        return item(x.state === 'bad' ? x.source : x.name, sub, x.message || tag, tone);
      })),
      ...[replaceable > 0 && h('label', { class: 'overwrite' }, overwrite, '覆盖已有')].filter(Boolean),
      failure,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => { content.replaceChildren(form); } }, '返回'), go));
    content.querySelector('.actions .btn')?.focus();
  }

  function done({ added, skipped, failed }, named) {
    if (added.length) ctx.reload();
    const names = new Map(ctx.platforms().map((p) => [p.id, p.name]));
    const platform = (id) => names.get(id) || id || '';
    const summary = [`成功 ${added.length}`, skipped.length && `跳过 ${skipped.length}`, failed.length && `失败 ${failed.length}`].filter(Boolean).join(' · ');
    if (!failed.length && !added.some((x) => x.message)) { view().close(); toast(summary); return; }
    content.replaceChildren(
      h('p', { role: 'status' }, summary),
      h('ul', { class: 'results' },
        failed.map((x) => item(named(x).source || x.name, '', x.message, 'bad')),
        added.map((x) => item(x.name, platform(x.platform), x.message || (x.updated ? '已覆盖' : '已导入'), x.message ? 'bad' : 'ok')),
        skipped.map((x) => item(x.name, platform(x.platform), '已跳过', 'faint'))),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn solid', autofocus: true, onclick: () => view().close() }, '知道了')));
    content.querySelector('.actions .btn').focus();
  }

  content.replaceChildren(form);
}

export function importAccounts(ctx) {
  const content = h('div');
  const view = modal({ title: '导入账号', body: content });
  importForm(content, () => view, ctx);
}

// ---------- 导出：可选 7 种社区格式，文件里有登录信息 ----------
const EXPORT_FORMATS = [
  ['portable', '通用迁移包（C.le / 碧琪）', 'JSON · 保留全部分组和元数据，推荐用于本控制台备份还原'],
  ['cpa', 'CLIProxyAPI 原始格式', 'JSON · 兼容 CLIProxyAPI / CPAMC 批量导入'],
  ['sub2api', 'Sub2API 数据包', 'JSON · 兼容 Sub2API（sub2api-data v1）导入'],
  ['client', '本机客户端格式', 'JSON · Codex auth / Claude credentials / Copilot apps'],
  ['jsonl', 'JSONL 逐行 JSON', 'JSONL · 每行一个账号，适合脚本或命令行批处理'],
  ['csv', 'CSV 表格', 'CSV · 兼容 Excel、表格工具和批量导入脚本'],
  ['tokens', '纯令牌文本', 'TXT · 每行一条令牌，方便快速粘贴导出'],
];

export async function exportAccounts(body, what) {
  let format = 'portable';
  const picked = await new Promise((resolve) => {
    let done = false;
    const cancel = h('button', { type: 'button', class: 'btn quiet', autofocus: true }, '取消');
    const go = h('button', { type: 'button', class: 'btn solid', onclick: () => { done = true; m.close(); resolve(format); } }, '导出');
    const list = h('div', { class: 'export-formats', role: 'radiogroup', 'aria-label': '导出格式' }, EXPORT_FORMATS.map(([id, label, desc]) => {
      const radio = h('input', { type: 'radio', name: 'export-format', value: id, checked: id === format });
      radio.addEventListener('change', () => { if (radio.checked) format = id; });
      return h('label', { class: 'export-opt' }, radio, h('span', null, h('strong', null, label), h('small', null, desc)));
    }));
    const m = modal({
      title: `导出${what}`,
      className: 'confirm export-sheet',
      body: [
        h('p', { class: 'confirm-detail' }, '文件里有登录信息，别发给别人'),
        list,
        h('div', { class: 'actions' }, cancel, go),
      ],
      onClose: () => { if (!done) resolve(false); },
    });
    cancel.addEventListener('click', m.close);
  });
  if (!picked) return;
  const res = await attempt(api.post('platforms/export', { ...body, format: picked }));
  if (!res.ok) return;
  const { name, count, failed, data, text, mime } = res.data;
  const payload = text !== undefined ? text : JSON.stringify(data, null, 2);
  const url = URL.createObjectURL(new Blob([payload], { type: mime || 'application/json' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10e3);
  toast(failed ? `导出 ${count} 个，${failed} 个没读到` : `已导出 ${count} 个`, { bad: failed > 0 });
}

// ---------- 单个平台添加账号（支持代理登录、完整回调格式、关闭时取消会话） ----------
function callbackHint(platform, flow) {
  if (flow === 'token') {
    if (platform.id === 'doubao') return ['先点上方打开豆包网页版登录，再粘贴 Cookie（Header / Cookie-Editor JSON / Netscape）', 'sessionid=...; sid_tt=...'];
    if (platform.id === 'muse') return ['先点上方打开 Muse 登录，再粘贴完整 Cookie（Header / JSON / Netscape）', '从 muse.ai 复制完整 Cookie'];
    if (platform.id === 'dot') return ['粘贴 OpenAI Access Token、auth.json、dot_oauth.json 或 ChatGPT Cookie', 'eyJ... 或 JSON / Cookie'];
    if (platform.id === 'cue') return ['粘贴 Cue 回调地址、cue_session_id 或 cue.im Cookie', 'cuedev://... 或 cue_session_id=...'];
    if (platform.id === 'hark') return ['先点上方打开 Hark 登录，再粘贴完整 Cookie（Header / JSON / Netscape）', '从 app.hark.com 复制完整 Cookie'];
    if (platform.id === 'flow') return ['先点上方打开 flow.google.com 登录，再粘贴完整 Google Cookie、flow2api JSON 或 ya29... Token', 'SID=...; __Secure-1PSID=... 或 {"google_cookies":"..."}'];
    return ['访问令牌', '粘贴访问令牌'];
  }
  if (platform.id === 'dot') return ['把登录后的回调地址、Access Token 或 dot_oauth.json 贴回来', 'http://localhost:1455/auth/callback?code=…'];
  if (platform.id === 'cue') return ['把登录后的回调地址（cuedev://…）、Token 或 cue.im Cookie 贴回来', 'cuedev://login?token=… 或 cue_session_id / Cookie'];
  if (platform.id === 'claude') return ['把登录后的回调地址或 code#state 贴回来', 'http://localhost… 或 code#state'];
  if (platform.id === 'xai') return ['把回调地址或页面显示的授权码贴回来', 'http://localhost… 或授权码'];
  return ['把登录后的整条地址贴回来', 'http://localhost…'];
}

export function addAccount(platform, ctx) {
  if (!canAdd(platform)) return;
  // 分国内版 / 国际版的平台，两个版本各是一个登录入口
  const signIns = platform.realms ?? (platform.flow ? [['login', platform.flow === 'device' ? '设备码' : platform.flow === 'token' ? '访问令牌' : '网页登录']] : []);
  const methods = [...signIns, (isCore(platform) || platform.can.import) && ['import', '导入']].filter(Boolean);
  const content = h('div');
  let timer = null, turn = 0, activeRoute = null, proxyValue = '', extUnsub = null, activeBrowser = null;
  const cancelActive = () => {
    if (activeBrowser) { activeBrowser.destroy(); activeBrowser = null; view?.dialog?.classList.remove('browser-modal'); }
    if (extUnsub) { extUnsub(); extUnsub = null; }
    if (!activeRoute) return;
    const route = activeRoute;
    activeRoute = null;
    if (platform.id !== 'workbuddy') api.del(route).catch(() => {});
  };
  const stop = () => { turn++; clearTimeout(timer); cancelActive(); };
  let view;

  async function signIn(method, proxyUrl = proxyValue) {
    const mine = turn;
    content.replaceChildren(loading());
    const fail = (message) => {
      stop();
      content.replaceChildren(
        h('p', { class: 'form-error', role: 'alert' }, message),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => show(method) }, icon('refresh'), '重试')),
      );
    };
    const payload = { ...(platform.realms ? { realm: method } : {}), ...(proxyUrl ? { proxyUrl } : {}) };
    let start;
    try { start = await api.post(`${base(platform)}/login`, payload); }
    catch (error) { if (mine === turn) fail(error.message); return; }
    if (mine !== turn) return;
    const route = `${base(platform)}/login/${encodeURIComponent(start.loginId)}`;
    activeRoute = route;
    const safe = /^https?:\/\//i.test(start.url);
    const waiting = h('p', { class: 'faint waiting', role: 'status' }, start.flow === 'qr' ? '请使用手机抖音 / 豆包 / 小豆 App 扫码' : '等待登录完成…');

    const poll = async () => {
      clearTimeout(timer);
      try {
        const res = await api.get(route);
        if (mine !== turn) return;
        if (res.state === 'done') { activeRoute = null; view.close(); toast(res.message || '已添加'); ctx.reload(); return; }
        if (res.state === 'failed') { activeRoute = null; fail(res.message || '登录失败'); return; }
        if (res.message && start.flow === 'qr') waiting.textContent = res.message;
      } catch (error) {
        if (mine !== turn) return;
        if (error.status && error.status < 500) { activeRoute = null; fail(error.message); return; }
      }
      timer = setTimeout(poll, 3000);
    };

    // 1. 手机扫码登录（豆包/小豆）
    if (start.flow === 'qr' && start.qrDataUrl) {
      content.replaceChildren(
        h('div', { class: 'qr-box' },
          h('img', { class: 'qr-login-img', src: start.qrDataUrl, alt: `${platform.name} 登录二维码` }),
          waiting,
          h('div', { class: 'actions' },
            cancelButton(() => view),
            h('button', { type: 'button', class: 'btn', onclick: () => { stop(); signIn(method); } }, icon('refresh'), '刷新二维码'),
          ),
        ),
      );
      timer = setTimeout(poll, 3000);
      return;
    }

    // 2. 手机短信验证码登录（豆包/小豆）
    if (start.flow === 'sms') {
      const mobile = h('input', { type: 'tel', required: true, autocomplete: 'tel', placeholder: '11 位大陆手机号或 +区号', 'aria-label': '手机号', autofocus: true });
      const code = h('input', { inputmode: 'numeric', maxlength: '8', autocomplete: 'one-time-code', placeholder: '输入短信验证码', 'aria-label': '验证码' });
      const sendBtn = h('button', { type: 'button', class: 'btn small' }, '发验证码');
      const error = h('p', { class: 'form-error', role: 'alert' });
      const submit = h('button', { type: 'submit', class: 'btn solid' }, '验证码登录');
      let cdTimer = null;
      sendBtn.addEventListener('click', async () => {
        error.textContent = '';
        if (!mobile.value.trim()) { error.textContent = '先填手机号'; return; }
        sendBtn.disabled = true;
        try {
          const r = await api.post(`${route}/callback`, { action: 'send', mobile: mobile.value.trim() });
          toast('验证码已发送，请查收短信');
          code.focus();
          let left = Number(r.retryAfter) || 60;
          const tick = () => {
            if (mine !== turn || left <= 0) { sendBtn.disabled = false; sendBtn.textContent = '发验证码'; return; }
            sendBtn.textContent = `${left--}s`;
            cdTimer = setTimeout(tick, 1000);
          };
          tick();
        } catch (err) {
          sendBtn.disabled = false;
          error.textContent = err.message;
        }
      });
      content.replaceChildren(
        h('form', { class: 'sms-form', onsubmit: async (e) => {
          e.preventDefault();
          error.textContent = '';
          if (!code.value.trim()) { error.textContent = '请输入短信验证码'; return; }
          submit.disabled = true;
          try {
            await api.post(`${route}/callback`, { action: 'verify', mobile: mobile.value.trim(), code: code.value.trim() });
            clearTimeout(cdTimer);
            poll();
          } catch (err) {
            submit.disabled = false;
            error.textContent = err.message;
          }
        } },
          h('div', { class: 'field' }, h('span', null, '手机号'), h('div', { class: 'inline' }, mobile, sendBtn)),
          h('label', { class: 'field' }, h('span', null, '验证码'), code),
          h('p', { class: 'faint hint' }, '如遇豆包图形滑块风控，请直接切到上方「扫码登录」或「Cookie 导入」。'),
          error,
          h('div', { class: 'actions' }, cancelButton(() => view), submit),
        ),
      );
      return;
    }

    // 3. 网页 OAuth / Cookie / 令牌登录（优先服务端内置浏览器，免装任何插件；登录完自动抓取 Cookie 或拦截 OAuth 回调）
    let back = null;
    const isCookiePlatform = ['doubao', 'muse', 'dot', 'cue', 'hark', 'flow'].includes(platform.id) && start.flow === 'token';
    const supportsAutoLogin = start.flow !== 'device' && platform.id !== 'workbuddy' && (isCookiePlatform || start.flow === 'web');
    const serverBrowserReady = supportsAutoLogin ? await hasServerBrowser() : false;
    if (mine !== turn) return;
    const hasExt = Boolean(extVersion());
    let serverBrowserBtn = null;
    let extControls = null;
    let onExtEvent = null;

    const cleanupExt = () => {
      if (onExtEvent) { window.removeEventListener('message', onExtEvent); onExtEvent = null; }
      if (hasExt && start.loginId) void extCall('cancel-login', { loginId: start.loginId }, 1500);
    };
    const submitCaptured = async (payload, errNode, btnNode) => {
      if (mine !== turn) return;
      if (errNode) errNode.textContent = '';
      if (btnNode) btnNode.disabled = true;
      waiting.hidden = false;
      waiting.textContent = '已自动获取登录态，正在验证并导入账号…';
      try {
        await api.post(`${route}/callback`, { url: String(payload).trim() });
        if (mine !== turn) return;
        cleanupExt();
        poll();
      } catch (failure) {
        if (mine !== turn) return;
        if (btnNode) btnNode.disabled = false;
        waiting.hidden = true;
        if (failure.status === 410) { activeRoute = null; fail(failure.message); }
        else if (errNode) errNode.textContent = failure.message;
        else toast(failure.message, { bad: true });
      }
    };

    if (start.flow !== 'device' && platform.id !== 'workbuddy') {
      const [label, placeholder] = callbackHint(platform, start.flow);
      const isMultiLine = isCookiePlatform || platform.id === 'cue';
      const address = isMultiLine
        ? h('textarea', { required: true, rows: '3', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none', placeholder, 'data-key': 'address' })
        : h('input', { required: true, type: start.flow === 'token' ? 'password' : 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none', placeholder, 'data-key': 'address' });
      const error = h('p', { class: 'form-error', role: 'alert' });
      const submit = h('button', { type: 'submit', class: 'btn solid' }, '提交');
      waiting.hidden = true;
      const formEl = h('form', { class: 'back', onsubmit: async (e) => {
        e.preventDefault();
        error.textContent = '';
        submit.disabled = true;
        try {
          await api.post(`${route}/callback`, { url: address.value.trim() });
          if (mine !== turn) return;
          cleanupExt();
          waiting.hidden = false;
          poll();
        } catch (failure) {
          if (mine !== turn) return;
          submit.disabled = false;
          if (failure.status === 410) { activeRoute = null; fail(failure.message); }
          else error.textContent = failure.message;
        }
      } },
        h('label', null, h('span', null, label), address),
        error,
        h('div', { class: 'actions' }, cancelButton(() => view), submit));

      if (supportsAutoLogin && serverBrowserReady) {
        serverBrowserBtn = h('button', {
          type: 'button',
          class: 'btn solid wide',
          onclick: () => {
            if (activeBrowser) { activeBrowser.destroy(); activeBrowser = null; }
            view?.dialog?.classList.add('browser-modal');
            const browserUrl = platform.id === 'flow'
              ? 'https://accounts.google.com/AccountChooser?continue=https%3A%2F%2Fflow.google.com%2F'
              : start.url;
            activeBrowser = mountLoginBrowser({
              platform,
              loginId: start.loginId,
              url: browserUrl,
              mode: isCookiePlatform ? 'cookie' : 'oauth',
              proxyUrl,
              onDone: (msg) => {
                activeBrowser = null;
                activeRoute = null;
                view?.dialog?.classList.remove('browser-modal');
                view.close();
                toast(msg || '已自动添加账号');
                ctx.reload();
              },
              onClose: () => {
                activeBrowser = null;
                view?.dialog?.classList.remove('browser-modal');
                if (mine === turn) signIn(method, proxyUrl);
              },
            });
            content.replaceChildren(activeBrowser.el);
          },
        }, '内置浏览器一键登录（登录完自动导入）', icon('next'));
      }

      if (supportsAutoLogin && hasExt) {
        const autoErr = h('p', { class: 'form-error', role: 'alert' });
        onExtEvent = (ev) => {
          if (ev.source !== window || ev.origin !== window.location.origin) return;
          const m = ev.data;
          if (m?.type === 'PINKIE_EXT_EVENT' && m.event === 'captured' && m.loginId === start.loginId && m.payload) {
            void submitCaptured(m.payload, autoErr);
          }
        };
        window.addEventListener('message', onExtEvent);
        extUnsub = cleanupExt;

        if (isCookiePlatform) {
          const grabBtn = h('button', { type: 'button', class: `btn ${serverBrowserReady ? '' : 'solid '}wide`, onclick: async () => {
            autoErr.textContent = '';
            grabBtn.disabled = true;
            const res = await extCall('grab-cookies', { platform: platform.id });
            if (mine !== turn) return;
            if (res.ok && res.payload) { await submitCaptured(res.payload, autoErr, grabBtn); return; }
            grabBtn.disabled = false;
            autoErr.textContent = res.error || '当前浏览器未检测到登录态，请点上方「内置浏览器一键登录」。';
          } }, '一键导入当前浏览器已登录账号');
          extControls = h('div', { class: 'ext-auto' }, grabBtn, autoErr);
        }
        back = formEl;
      } else {
        back = formEl;
      }
    }

    // 遇地区/风控拦截时，可填代理给内核 OAuth 或内置登录浏览器使用
    let proxyOpt = null;
    if ((isCore(platform) && start.flow !== 'token') || (supportsAutoLogin && serverBrowserReady)) {
      const proxyInput = h('input', { value: proxyValue, placeholder: 'socks5://127.0.0.1:1080 或 http://…', autocomplete: 'off', spellcheck: 'false', 'aria-label': '登录代理地址' });
      proxyOpt = h('details', { class: 'proxy-opt', open: Boolean(proxyValue) },
        h('summary', null, proxyValue ? '已使用登录代理（点击修改）' : '遇地区/风控拦住了？填代理给内置浏览器 / 登录使用'),
        h('div', { class: 'inline' },
          proxyInput,
          h('button', { type: 'button', class: 'btn small', onclick: () => { proxyValue = proxyInput.value.trim(); stop(); signIn(method, proxyValue); } }, '应用代理'),
        ),
      );
    }

    content.replaceChildren(...[
      start.userCode && h('p', { class: 'user-code' }, start.userCode),
      serverBrowserBtn,
      extControls,
      safe
        ? h('a', { class: `btn wide${back || serverBrowserBtn ? '' : ' solid'}`, href: start.url, target: '_blank', rel: 'noopener noreferrer' }, start.flow === 'token' ? (platform.id === 'doubao' ? '外部打开豆包网页版' : platform.id === 'muse' ? '外部打开 Muse (muse.ai)' : platform.id === 'dot' ? '外部打开 ChatGPT Dot' : platform.id === 'cue' ? '外部打开 Cue 网页' : platform.id === 'hark' ? '外部打开 Hark 网页' : platform.id === 'flow' ? '外部打开 Google Flow 网页' : '打开官网令牌页') : (serverBrowserBtn ? '外部打开登录页（手动贴回调）' : '打开登录页'), icon('next'))
        : h('p', { class: 'login-url' }, start.url),
      back,
      proxyOpt,
      waiting,
    ].filter(Boolean));
    content.querySelector('button, a')?.focus();
    timer = setTimeout(poll, 3000);
  }

  const show = (method) => {
    stop();
    if (method !== 'import') signIn(method);
    else importForm(content, () => view, ctx, platform.can.import ? platform.id : undefined);
  };

  const tabs = methods.length > 1 && segmented(methods, methods[0][0], '添加方式', (m) => show(m));
  if (tabs) tabs.classList.add('methods');
  view = modal({ title: `添加 ${platform.name} 账号`, body: [tabs, content], onClose: stop });
  show(methods[0][0]);
}

// ---------- 官方钥匙（全 5 家）与自定义兼容平台（含 19 家主流平台一键预设） ----------
const MAKERS = [
  ['', '兼容接口'],
  ['claude', 'Claude 官方'],
  ['gemini', 'Gemini 官方'],
  ['codex', 'OpenAI 官方'],
  ['xai', 'xAI 官方'],
  ['vertex', 'Vertex 官方'],
];

const COMPAT_PRESETS = [
  ['DeepSeek', 'https://api.deepseek.com/v1', ['deepseek-chat', 'deepseek-reasoner']],
  ['OpenRouter', 'https://openrouter.ai/api/v1', ['anthropic/claude-sonnet-4', 'openai/gpt-4.1', 'google/gemini-2.5-pro', 'deepseek/deepseek-r1']],
  ['智谱 GLM', 'https://open.bigmodel.cn/api/paas/v4', ['glm-4.5', 'glm-4.5-air', 'glm-4-plus']],
  ['Z.ai 国际', 'https://api.z.ai/api/paas/v4', ['glm-4.5', 'glm-4.5-air']],
  ['Moonshot Kimi', 'https://api.moonshot.cn/v1', ['kimi-k2-0711-preview', 'moonshot-v1-auto']],
  ['MiniMax', 'https://api.minimaxi.com/v1', ['MiniMax-M1', 'MiniMax-Text-01']],
  ['阿里百炼 Qwen', 'https://dashscope.aliyuncs.com/compatible-mode/v1', ['qwen-max', 'qwen-plus', 'qwen3-coder-plus', 'qwq-plus']],
  ['火山方舟 Doubao', 'https://ark.cn-beijing.volces.com/api/v3', ['doubao-seed-1-6-250615', 'deepseek-v3-250324']],
  ['SiliconFlow 硅基流动', 'https://api.siliconflow.cn/v1', ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen3-235B-A22B']],
  ['Groq', 'https://api.groq.com/openai/v1', ['llama-3.3-70b-versatile', 'qwen-qwq-32b']],
  ['Together AI', 'https://api.together.xyz/v1', ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'deepseek-ai/DeepSeek-R1']],
  ['Fireworks AI', 'https://api.fireworks.ai/inference/v1', ['accounts/fireworks/models/deepseek-r1', 'accounts/fireworks/models/llama-v3p3-70b-instruct']],
  ['Mistral AI', 'https://api.mistral.ai/v1', ['mistral-large-latest', 'codestral-latest']],
  ['NVIDIA NIM', 'https://integrate.api.nvidia.com/v1', ['meta/llama-3.3-70b-instruct', 'deepseek-ai/deepseek-r1']],
  ['GitHub Models', 'https://models.inference.ai.azure.com', ['gpt-4o', 'o3-mini', 'DeepSeek-R1']],
  ['Cerebras', 'https://api.cerebras.ai/v1', ['llama-3.3-70b', 'qwen-3-32b']],
  ['Perplexity', 'https://api.perplexity.ai', ['sonar-pro', 'sonar-reasoning-pro']],
  ['阶跃星辰 StepFun', 'https://api.stepfun.com/v1', ['step-2-16k', 'step-1-flash']],
  ['Ollama Cloud', 'https://ollama.com/v1', ['qwen3:32b', 'deepseek-r1:70b']],
];

export function customForm(platform, ctx) {
  let maker = platform?.maker || '';
  const name = h('input', { required: true, maxlength: '40', value: platform?.name || '', autocomplete: 'off', autofocus: true });
  const url = h('input', { type: 'url', required: true, value: platform?.baseUrl || '', placeholder: 'https://', autocomplete: 'off', spellcheck: 'false' });
  // 钥匙只写不读：改的时候留空就是不换
  const keys = h('textarea', { rows: '3', class: 'masked', required: !platform, spellcheck: 'false', autocapitalize: 'none', autocomplete: 'off', placeholder: platform ? '一行一把，不改就留空' : '一行一把' });
  const models = h('textarea', { rows: '6', spellcheck: 'false', autocapitalize: 'none' });
  models.value = (platform?.models || []).map((m) => (m.alias === m.name ? m.name : `${m.name}=${m.alias}`)).join('\n');
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn solid' }, '保存');

  const presetSelect = !platform && h('select', { 'aria-label': '主流平台快捷预设' },
    h('option', { value: '' }, '手动填写（或选一个预设自动填入）'),
    COMPAT_PRESETS.map(([title], i) => h('option', { value: String(i) }, title)),
  );
  if (presetSelect) {
    presetSelect.addEventListener('change', () => {
      const picked = COMPAT_PRESETS[Number(presetSelect.value)];
      if (!picked) return;
      name.value = picked[0];
      url.value = picked[1];
      models.value = picked[2].join('\n');
      keys.focus();
    });
  }
  const presetField = presetSelect && field('快捷预设', presetSelect);
  const nameField = field('名称', name), urlField = field('地址', url);
  // 官方的不用填名字和地址，模型不填就是全部
  const setMaker = (next) => {
    maker = next;
    for (const [row, input] of [[nameField, name], [urlField, url]]) { row.hidden = !!maker; input.disabled = !!maker; }
    if (presetField) presetField.hidden = !!maker;
    models.required = !maker;
    models.placeholder = maker ? '不填就是全部，改叫法写 原名=叫法' : '一行一个，改叫法写 原名=叫法';
  };
  const kinds = !platform && segmented(MAKERS, maker, '类型', setMaker);
  if (kinds) kinds.classList.add('methods', 'multi');
  setMaker(maker);
  let view;
  view = modal({
    title: platform ? `编辑 ${platform.name}` : '添加钥匙',
    body: [kinds, h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const list = lines(models.value).map((line) => {
        const at = line.indexOf('=');
        return at < 0 ? line : { name: line.slice(0, at).trim(), alias: line.slice(at + 1).trim() };
      });
      if (!list.length && !maker) { error.textContent = '至少一个模型'; return; }
      submit.disabled = true;
      const data = { ...(maker ? {} : { name: name.value.trim(), baseUrl: url.value.trim() }), ...(maker && !platform ? { maker } : {}), models: list, ...(keys.value.trim() ? { keys: lines(keys.value) } : {}) };
      const res = await attempt(platform ? api.patch(base(platform), data) : api.post('platforms/custom', data));
      submit.disabled = false;
      if (!res.ok) { error.textContent = res.error.message; return; }
      view.close();
      toast('已保存');
      await ctx.reload();
      // 改了名字，编号跟着变
      if (res.data.id && res.data.id !== platform?.id) location.hash = `#/pools/${encodeURIComponent(res.data.id)}`;
    } },
      presetField, nameField, urlField, field('钥匙', keys, true), field('模型', models, true), error,
      h('div', { class: 'actions' },
        platform && h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!(await confirm({ title: `删除 ${platform.name}？`, detail: '用它的线路会停掉', action: '删除' }))) return;
          if (!(await attempt(api.del(base(platform)))).ok) return;
          view.close();
          toast('已删除');
          location.hash = '#/pools';
          ctx.reload();
        } }, icon('trash'), '删除'),
        cancelButton(() => view), submit))],
  });
}

// ---------- 从平台建线路并指定给哪几档会员（非自用平台默认勾开发者档 + 支持全选档位） ----------
export function channelForm(platforms, initial, ctx) {
  const usable = platforms.filter((p) => p.can.models);
  if (!usable.length) return;
  let platform = initial && usable.includes(initial) ? initial : usable[0];
  let turn = 0;
  const picked = new Set();
  let offered = [];

  const source = h('select', null, usable.map((p) => h('option', { value: p.id }, p.name)));
  source.value = platform.id;
  const name = h('input', { required: true, maxlength: '60', autocomplete: 'off', autofocus: true });
  const filter = h('input', { type: 'search', placeholder: '找模型', 'aria-label': '找模型', autocomplete: 'off' });
  const all = h('button', { type: 'button', class: 'btn small' }, '全选');
  const models = h('div', { class: 'checks list', role: 'group', 'aria-label': '模型' });
  const tally = h('small', { class: 'faint' });
  const tierBoxes = Object.entries(PLAN_NAMES).map(([id, label]) => {
    const box = h('input', { type: 'checkbox', value: id, checked: id === 'dev' && !platform.selfUse });
    return [box, h('label', null, box, label)];
  });
  const allTiersBtn = h('button', { type: 'button', class: 'btn small quiet' }, '全选档位');
  const updateTierBtn = () => { allTiersBtn.textContent = tierBoxes.every(([b]) => b.checked) ? '清空档位' : '全选档位'; };
  tierBoxes.forEach(([b]) => b.addEventListener('change', updateTierBtn));
  allTiersBtn.addEventListener('click', () => {
    const next = !tierBoxes.every(([b]) => b.checked);
    tierBoxes.forEach(([b]) => { b.checked = next; });
    updateTierBtn();
  });
  const tiers = h('div', { class: 'checks', role: 'group', 'aria-label': '会员档位' }, tierBoxes.map(([, label]) => label), allTiersBtn);
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn solid' }, '建线路');
  const visible = () => offered.filter((m) => m.toLowerCase().includes(filter.value.trim().toLowerCase()));

  const paintModels = () => {
    models.replaceChildren(...visible().map((m) => {
      const box = h('input', { type: 'checkbox', checked: picked.has(m), value: m });
      box.addEventListener('change', () => { if (box.checked) picked.add(m); else picked.delete(m); paintTally(); });
      return h('label', null, box, h('span', { class: 'mono' }, m));
    }));
    paintTally();
  };
  const paintTally = () => { tally.textContent = picked.size ? `已选 ${picked.size}` : ''; all.textContent = visible().length && visible().every((m) => picked.has(m)) ? '全不选' : '全选'; };
  filter.addEventListener('input', paintModels);
  all.addEventListener('click', () => {
    const on = !visible().every((m) => picked.has(m));
    visible().forEach((m) => (on ? picked.add(m) : picked.delete(m)));
    paintModels();
  });

  async function fill() {
    const mine = ++turn;
    paintTiers();
    name.value = platform.name;
    picked.clear(); offered = []; filter.value = ''; error.textContent = '';
    models.replaceChildren(loading());
    submit.disabled = true;
    try {
      const data = await api.get(`${base(platform)}/models`);
      if (mine !== turn) return;
      offered = data.models;
      submit.disabled = !offered.length;
      paintModels();
      if (!offered.length) models.replaceChildren(h('p', { class: 'faint' }, '没有可用的模型'));
    } catch (failure) {
      if (mine !== turn) return;
      models.replaceChildren(h('p', { class: 'bad' }, failure.message));
    }
  }
  const tierField = h('div', { class: 'field' }, h('span', null, '会员档位'), tiers), own = h('span', { class: 'badge' }, '仅自用');
  const paintTiers = () => {
    tierBoxes.forEach(([box]) => { box.checked = !platform.selfUse && box.value === 'dev'; });
    updateTierBtn();
    tierField.replaceChildren(h('span', null, '会员档位'), platform.selfUse ? h('div', null, own) : tiers);
  };
  source.addEventListener('change', () => { platform = usable.find((p) => p.id === source.value); fill(); });

  let view;
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const body = { platform: platform.id, name: name.value.trim(), models: offered.filter((m) => picked.has(m)), plans: [...tiers.querySelectorAll('input:checked')].map((x) => x.value) };
    if (!body.models.length) { error.textContent = '至少选一个模型'; return; }
    submit.disabled = true;
    const res = await attempt(api.post('channels', body));
    submit.disabled = false;
    if (!res.ok) { error.textContent = res.error.message; return; }
    ctx.reload();
    const { unpriced } = res.data;
    if (!unpriced.length) { view.close(); toast(`已建 ${body.name}`); return; }
    form.replaceChildren(
      h('p', null, `已建 ${body.name}`),
      h('p', { class: 'warn-line' }, '这些模型还没定价'),
      h('ul', { class: 'results mono' }, unpriced.map((m) => h('li', null, m))),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn solid', autofocus: true, onclick: () => view.close() }, '知道了')),
    );
    form.querySelector('button').focus();
  } },
    field('平台', source),
    field('名称', name),
    h('div', { class: 'field top' }, h('span', null, '模型'), h('div', null, h('div', { class: 'inline' }, filter, all), models, tally)),
    tierField,
    error,
    h('div', { class: 'actions' }, cancelButton(() => view), submit));
  view = modal({ title: '新线路', body: form });
  fill();
}

// ---------- 扩展插件商店（GitHub 官方 CLIProxyAPI-Plugins-Store，247+ 社区渠道插件） ----------
export function pluginStoreDialog(ctx) {
  const content = h('div', { class: 'plugin-body' });
  let list = [], message = '', filter = 'all', text = '', busyId = null;

  const paint = () => {
    const installedCount = list.filter((p) => p.installed).length;
    const search = h('input', { type: 'search', value: text, placeholder: '搜插件名、平台或关键词（如 kiro、cursor、qwen、deepseek…）', 'aria-label': '搜索扩展插件', autocomplete: 'off' });
    search.addEventListener('input', () => { text = search.value.trim().toLowerCase(); paintList(); });
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': '筛选插件' },
      [['all', '全部', list.length], ['installed', '已安装', installedCount], ['available', '可安装', list.length - installedCount]].map(([id, label, n]) =>
        h('button', { type: 'button', class: 'chip', 'aria-pressed': String(filter === id), onclick: () => { filter = id; paint(); } }, label, h('b', null, String(n)))));
    const ul = h('ul', { class: 'plugin-list' });

    const paintList = () => {
      const shown = list.filter((p) => {
        if (filter === 'installed' && !p.installed) return false;
        if (filter === 'available' && p.installed) return false;
        if (!text) return true;
        return `${p.id} ${p.name} ${p.description} ${(p.providers || []).join(' ')} ${(p.tags || []).join(' ')}`.toLowerCase().includes(text);
      }).sort((a, b) => Number(b.installed) - Number(a.installed) || a.name.localeCompare(b.name));
      if (!shown.length) { ul.replaceChildren(h('li', null, empty(message || '没有匹配的插件'))); return; }
      ul.replaceChildren(...shown.slice(0, 80).map((p) => {
        const working = busyId === p.id;
        const action = p.installed
          ? h('button', { type: 'button', class: 'btn small danger', disabled: Boolean(busyId), onclick: async () => {
            if (!(await confirm({ title: `卸载插件 ${p.name}？`, detail: '卸载后该插件提供的平台渠道将不可用', action: '卸载' }))) return;
            busyId = p.id; paintList();
            const res = await attempt(api.del(`plugins/${encodeURIComponent(p.id)}`));
            busyId = null;
            if (res.ok) { toast(`已卸载 ${p.name}`); ctx.reload(); await fetchStore(false); }
            else paintList();
          } }, working ? '卸载中…' : '卸载')
          : h('button', { type: 'button', class: 'btn small solid', disabled: Boolean(busyId), onclick: async () => {
            busyId = p.id; paintList();
            const res = await attempt(api.post('plugins/install', { id: p.id }));
            busyId = null;
            if (res.ok) { toast(`已安装 ${p.name}`); ctx.reload(); await fetchStore(false); }
            else paintList();
          } }, working ? '安装中…' : '安装');
        const repoUrl = p.repository || p.homepage;
        const link = repoUrl && /^https:\/\//i.test(repoUrl) && h('a', { class: 'faint plugin-link', href: repoUrl, target: '_blank', rel: 'noopener noreferrer' }, 'GitHub');
        return h('li', { class: 'plugin-item' },
          h('div', { class: 'plugin-meta' },
            h('strong', null, p.name, p.version && h('small', { class: 'faint' }, ` v${p.version}`), p.installed && h('span', { class: 'badge' }, '已装')),
            p.description && h('p', { class: 'faint' }, p.description),
            h('small', { class: 'faint mono' }, [p.id, ...(p.providers || []), p.license].filter(Boolean).join(' · '), link && ' · ', link),
          ),
          action,
        );
      }));
    };

    paintList();
    content.replaceChildren(...[
      message && h('p', { class: 'notice', role: 'alert' }, message),
      h('div', { class: 'plugin-bar' },
        h('div', { class: 'search' }, icon('search'), search),
        h('button', { type: 'button', class: 'btn small', onclick: () => fetchStore(true) }, icon('refresh'), '刷新目录'),
      ),
      chips,
      ul,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => view.close() }, '关闭')),
    ].filter(Boolean));
  };

  async function fetchStore(refresh) {
    content.replaceChildren(loading());
    const res = await attempt(api.get(refresh ? 'plugins?refresh=1' : 'plugins'));
    if (!res.ok) { content.replaceChildren(h('p', { class: 'form-error', role: 'alert' }, res.error.message)); return; }
    list = res.data.plugins || [];
    message = res.data.message || '';
    paint();
  }

  const view = modal({ title: '扩展渠道插件（GitHub 插件商店）', className: 'plugin-sheet', body: content });
  fetchStore(false);
}
