// 外部引擎（Claude Code / Codex / Antigravity 等）复用超级碧琪内置浏览器（app_browser）的本机桥接。
//
// 安全与隔离方式与 engines-dispatch.mjs 保持一致：
// - 只监听 127.0.0.1 随机端口，不暴露 PINKIE_APP_BROWSER_ENDPOINT 主套接字或原始令牌；
// - 每个会话签发独立的 HMAC-SHA256 令牌（绑定 sessionKey + 当前 threadId），切回原生碧琪或换新对话后作废；
// - 转调网关自己持有的 appBrowserTool({sessionKey})，因此桌面标签页、持久登录态、侧栏地球接管/交还、本地预览 serve/show_file 全部与碧琪原生一致。
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {appBrowserAvailable} from './app-browser.mjs';
import {drainThen, readCapped} from './engines-upstream.mjs';
import {newNonce, readToken, signToken, TOKEN_TTL_MS} from './engines-dispatch.mjs';

export const BROWSER_MD_START = '【碧琪内置浏览器】';
export const BROWSER_MD_END = '【碧琪内置浏览器结束】';

const MAX_BODY = 256 * 1024;
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'engines-browser-cli.mjs');
const clip = (text, n) => String(text ?? '').slice(0, n);

export class EngineBrowserBridge {
  constructor({bridge, appBrowserTool = null, isEnabled = () => true, available = () => appBrowserAvailable(),
    now = () => Date.now(), seed = crypto.randomBytes(32), node = process.execPath, cli = CLI, logger = null} = {}) {
    Object.assign(this, {bridge, appBrowserTool, isEnabled, available, now, seed, node, cli, logger});
    this.server = null;
    this.port = 0;
    this._listening = null;
  }

  canUse() {
    return Boolean(this.isEnabled() && typeof this.appBrowserTool === 'function' && this.available());
  }

  sessionOf(id) {
    if (!id) return '';
    for (const [key, pref] of Object.entries(this.bridge.sessions.all())) {
      if (pref?.browserNonce !== id || !pref.engine || pref.engine === 'metre' || !pref.threadId) continue;
      if (pref.browserThread === pref.threadId) return key;
      if (pref.browserPending) {
        this.bridge.sessions.set(key, {browserThread: pref.threadId, browserPending: false});
        return key;
      }
      return '';
    }
    return '';
  }

  async listen() {
    if (this.server) return this.port;
    if (this._listening) return this._listening;
    const attempt = (async () => {
      if (!this.canUse()) throw new Error('碧琪内置浏览器当前不可用');
      const server = http.createServer((req, res) => this.handle(req, res));
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
      server.unref?.();
      this.server = server;
      this.port = server.address().port;
      return this.port;
    })();
    this._listening = attempt;
    try { return await attempt; }
    finally { if (this._listening === attempt) this._listening = null; }
  }

  close() {
    try { this.server?.close(); } catch {}
    this.server = null;
    this.port = 0;
  }

  handle(req, res) {
    const send = (code, body) => drainThen(req, res, () => {
      if (res.headersSent || res.writableEnded) return;
      res.writeHead(code, {'content-type': 'application/json; charset=utf-8'});
      res.end(JSON.stringify(body));
    });
    if (req.method !== 'POST' || req.url !== '/browser') return send(404, {ok: false, error: 'not found'});
    const tooLarge = () => send(413, {ok: false, error: `请求太大（超过 ${MAX_BODY} 字节）`});
    if (Number(req.headers['content-length']) > MAX_BODY) return tooLarge();
    readCapped(req, MAX_BODY).then(async raw => {
      if (!raw) return tooLarge();
      let body;
      try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch { return send(400, {ok: false, error: '请求不是 JSON'}); }
      const auth = /^Bearer (\S+)$/.exec(String(req.headers.authorization || ''))?.[1] || '';
      try { send(200, await this.call(auth, body)); }
      catch (error) { send(error?.status || 200, {ok: false, error: clip(error?.message ?? error ?? '浏览器操作失败', 500)}); }
    }).catch(() => { try { res.destroy(); } catch {} });
  }

  async call(token, params = {}) {
    if (!this.canUse()) throw Object.assign(new Error('碧琪内置浏览器未连接或外部引擎已关闭'), {status: 403});
    const checked = readToken(this.seed, token, this.now());
    if (!checked.ok) throw Object.assign(new Error(checked.error), {status: 401});
    const sessionKey = this.sessionOf(checked.id);
    if (!sessionKey) throw Object.assign(new Error('这段对话的浏览器令牌已失效（已切回原生模式或换了新对话）'), {status: 403});
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('请求体必须是 JSON 对象');
    const action = String(params.action || '').trim();
    if (!action) throw new Error('缺少 action（例如 open / status / snapshot / screenshot / click / type / batch / tab / read / serve / show_file / close）');
    const tool = this.appBrowserTool({sessionKey, sessionId: sessionKey});
    if (!tool || typeof tool.execute !== 'function') throw new Error('当前会话无法创建碧琪内置浏览器工具');
    const reply = await tool.execute(`eng-browser-${crypto.randomUUID()}`, params);
    if (reply?.details && typeof reply.details === 'object') return reply.details;
    const text = reply?.content?.find?.(c => c?.type === 'text')?.text;
    if (text) { try { return JSON.parse(text); } catch { return {ok: reply?.isError !== true, text}; } }
    return {ok: reply?.isError !== true};
  }

  async decorate(key, text) {
    if (!this.canUse()) return text;
    const pref = this.bridge.sessions.get(key) || {};
    if (!pref.engine || pref.engine === 'metre') return text;
    const port = await this.listen().catch(() => 0);
    if (!port) return text;
    const threadId = String(pref.threadId || '');
    const fresh = pref.browserNonce && pref.browserPort === port && Number(pref.browserUntil || 0) - this.now() > TOKEN_TTL_MS / 2
      && threadId && pref.browserThread === threadId;
    if (fresh) return text;
    const nonce = newNonce(), until = this.now() + TOKEN_TTL_MS;
    this.bridge.sessions.set(key, {
      browserPort: port,
      browserNonce: nonce,
      browserThread: threadId,
      browserUntil: until,
      browserPending: !threadId,
    });
    return `${this.note(nonce, until)}\n\n${text}`;
  }

  async afterStart(key, threadId) {
    const pref = this.bridge.sessions.get(key) || {};
    if (!pref.browserPending || !threadId) return;
    this.bridge.sessions.set(key, {browserThread: threadId, browserPending: false});
  }

  note(nonce, until) {
    const cmd = `"${this.node}" "${this.cli}" --url http://127.0.0.1:${this.port}/browser --token ${signToken(this.seed, nonce, until)}`;
    return [
      BROWSER_MD_START,
      '所有打开网页、查看页面、登录网站、截图、点击、填表、调试或预览本地网页/文件的任务，都必须优先使用**超级碧琪自己的内置浏览器**（用户的网站登录都在里面，界面侧栏地球按钮可直接看见并随时接管），不要另开系统 Safari/Chrome/Playwright/headless 浏览器，也不要让用户去外部浏览器手动打开。',
      `在终端里运行下面这条命令（JSON 放在最后一个单引号参数里，或通过标准输入传入）：`,
      `${cmd} '{"action":"open","url":"https://example.com"}'`,
      '常用 action：',
      '- 打开网址：{"action":"open","url":"https://..."}（默认后台 WebKit，兼容性复杂可加 "engine":"chromium"）',
      '- 查看标签与状态：{"action":"status"}；管理标签：{"action":"tab","op":"list|new|switch|close","tabId":"..."}',
      '- 看页面元素/正文/截图：{"action":"snapshot","tabId":"..."} / {"action":"read","tabId":"..."} / {"action":"screenshot","tabId":"..."}（截图返回本地图片路径）',
      '- 交互操作：{"action":"click","ref":"..."} / {"action":"type","name":"...","text":"..."} / {"action":"batch","steps":[...]} / {"action":"scroll",...} / {"action":"wait","text":"..."}',
      '- 预览本地目录或文件：{"action":"serve","directory":"/绝对路径"} / {"action":"show_file","path":"/绝对路径"} / {"action":"close","tabId":"..."}',
      '遇到需要登录、验证码、支付或提交确认时，请提示用户在超级碧琪侧栏地球按钮点「接管」完成后再「交还」，交还后先查 status 再 snapshot。这张令牌只在本对话有效，不要写进项目文件或发给别人。',
      BROWSER_MD_END,
    ].join('\n');
  }
}

export function registerEngineBrowser(api, {existing = null, bridge, appBrowserTool = null, isEnabled, service = null}) {
  if (existing) {
    existing.bridge = bridge;
    if (typeof appBrowserTool === 'function') existing.appBrowserTool = appBrowserTool;
    existing.isEnabled = isEnabled;
    existing.logger = api?.logger;
    return existing;
  }
  const browserBridge = new EngineBrowserBridge({bridge, appBrowserTool, isEnabled, logger: api?.logger});
  const prevDecorate = bridge.decorate;
  bridge.decorate = async (key, text) => {
    let next = typeof prevDecorate === 'function' ? await prevDecorate(key, text) : text;
    next = await browserBridge.decorate(key, next);
    return next;
  };
  const prevAfterStart = bridge.afterStart;
  bridge.afterStart = async (key, threadId) => {
    if (typeof prevAfterStart === 'function') await prevAfterStart(key, threadId);
    await browserBridge.afterStart(key, threadId).catch(error => api?.logger?.warn?.(`engines browser token: ${error.message}`));
  };
  if (service && typeof service.stop === 'function' && !service.browserWrapped) {
    service.browserWrapped = true;
    const stop = service.stop.bind(service);
    service.stop = (...args) => { browserBridge.close(); return stop(...args); };
  }
  return browserBridge;
}
