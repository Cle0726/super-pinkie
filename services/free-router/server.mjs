// 1 + 2 免费模型聚合网关 HTTP 服务：
// - 数据面（OpenAI 兼容，给 New-API 作为单条线路接入）：GET /v1/models、POST /v1/chat/completions
// - 管理面（仅给 Super Pinkie 中控台调用）：GET/PATCH/POST/DELETE /admin/*
// - 零外部依赖，内置 node:sqlite + node:http，容器常驻内存 ~30 MB。
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import {Readable} from 'node:stream';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {createFreeRouter} from './router.mjs';

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export function createFreeRouterServer({db, apiKey, adminKey = apiKey, secret = apiKey, fetchImpl = globalThis.fetch, now = Date.now, log = console.log, autoRefresh = false}) {
  const router = createFreeRouter({db, secret, fetchImpl, now});

  const bearerOf = req => {
    const auth = String(req.headers.authorization || '');
    if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
    return String(req.headers['x-api-key'] || '').trim();
  };

  async function readJson(req, limit = 2_097_152) {
    const chunks = []; let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw Object.assign(new Error('请求体太大。'), {status: 413});
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad');
      return parsed;
    } catch { throw Object.assign(new Error('JSON 格式不对。'), {status: 400}); }
  }

  const sendJson = (res, status, data, extraHeaders = {}) => {
    res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders});
    res.end(JSON.stringify(data));
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local');
      const p = url.pathname;
      if (p === '/health') { sendJson(res, 200, {ok: true, ...router.snapshot().summary}); return; }

      // ── OpenAI 兼容数据面（/v1/*）──
      if (p.startsWith('/v1/')) {
        if (apiKey && !safeEqual(bearerOf(req), apiKey)) {
          sendJson(res, 401, {error: {message: 'Invalid API key', type: 'authentication_error'}});
          return;
        }
        if (p === '/v1/models' && req.method === 'GET') {
          sendJson(res, 200, {object: 'list', data: router.listModels()});
          return;
        }
        if (p === '/v1/chat/completions' && req.method === 'POST') {
          const body = await readJson(req);
          const ac = new AbortController();
          res.on('close', () => { if (!res.writableEnded) ac.abort(); });
          const result = await router.chat(body, {signal: ac.signal});
          if (!result.ok) {
            sendJson(res, result.status, {error: result.error});
            return;
          }
          const headers = {
            'Content-Type': result.response.headers.get('content-type') || (result.stream ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8'),
            'Cache-Control': 'no-store',
            'X-Free-Router-Route': result.route,
          };
          res.writeHead(result.status, headers);
          if (result.stream && result.response.body) {
            const upstream = Readable.fromWeb(result.response.body);
            upstream.on('error', () => { if (!res.writableEnded) res.destroy(); });
            upstream.pipe(res);
          } else {
            const buf = Buffer.from(await result.response.arrayBuffer());
            res.end(buf);
          }
          return;
        }
        sendJson(res, 404, {error: {message: 'Not found', type: 'not_found'}});
        return;
      }

      // ── 管理面（/admin/*）──
      if (p.startsWith('/admin/')) {
        if (adminKey && !safeEqual(bearerOf(req), adminKey)) {
          sendJson(res, 401, {error: {message: '管理口令不对。'}});
          return;
        }
        if (p === '/admin/state' && req.method === 'GET') { sendJson(res, 200, router.snapshot()); return; }
        if (p === '/admin/settings' && req.method === 'PATCH') { sendJson(res, 200, router.updateSettings(await readJson(req))); return; }
        if (p === '/admin/discover' && req.method === 'POST') { const b = await readJson(req); sendJson(res, 200, await router.discover(b.provider)); return; }
        if (p === '/admin/probe' && req.method === 'POST') { const b = await readJson(req); sendJson(res, 200, await router.probe(b.provider)); return; }
        let m;
        if ((m = /^\/admin\/providers\/([a-z0-9-]+)$/.exec(p)) && req.method === 'PATCH') {
          const b = await readJson(req);
          const patch = {};
          if (b.enabled !== undefined) patch.enabled = Boolean(b.enabled);
          if (Number.isInteger(b.priority)) patch.priority = Math.max(0, Math.min(100, b.priority));
          sendJson(res, 200, router.updateProvider(m[1], patch));
          return;
        }
        if ((m = /^\/admin\/providers\/([a-z0-9-]+)\/keys$/.exec(p)) && req.method === 'POST') {
          const b = await readJson(req);
          if (!Array.isArray(b.keys) || !b.keys.length || b.keys.length > 200) throw Object.assign(new Error('至少填一把 Key。'), {status: 400});
          sendJson(res, 200, await router.addProviderKeys(m[1], b.keys));
          return;
        }
        if ((m = /^\/admin\/providers\/([a-z0-9-]+)\/keys\/([0-9a-f]{16})$/.exec(p)) && req.method === 'DELETE') {
          sendJson(res, 200, router.removeProviderKey(m[1], m[2]));
          return;
        }
        sendJson(res, 404, {error: {message: '没有这个接口。'}});
        return;
      }

      sendJson(res, 404, {error: {message: 'Not found'}});
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 500;
      if (status >= 500) log('free-router error', error?.message);
      if (res.headersSent) { res.destroy(); return; }
      sendJson(res, status, {error: {message: status >= 500 ? '服务内部出错。' : error.message}});
    }
  });
  server.requestTimeout = 90_000;

  let timer = null;
  if (autoRefresh) {
    void router.discover().catch(() => {});
    timer = setInterval(() => {
      const cfg = router.snapshot().settings;
      if (Date.now() - cfg.lastDiscoverAt >= cfg.autoDiscoverHours * 3600_000) void router.discover().catch(() => {});
    }, 15 * 60_000);
    timer.unref?.();
  }

  return {
    server, router,
    close: () => new Promise(resolve => { if (timer) clearInterval(timer); server.close(resolve); server.closeAllConnections(); }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const apiKey = String(env.FREE_ROUTER_KEY || '').trim();
  if (!apiKey) { console.error('缺少 FREE_ROUTER_KEY'); process.exit(2); }
  const dataDir = env.FREE_ROUTER_DATA || '/data';
  const db = new DatabaseSync(path.join(dataDir, 'free-router.db'));
  const app = createFreeRouterServer({
    db, apiKey, adminKey: env.FREE_ROUTER_ADMIN_KEY || apiKey,
    secret: env.FREE_ROUTER_SECRET || apiKey, autoRefresh: true,
  });
  const port = Number(env.PORT) || 8322;
  app.server.listen(port, '0.0.0.0', () => console.log(`free-router on ${port}`));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => app.close().then(() => process.exit(0)));
}
