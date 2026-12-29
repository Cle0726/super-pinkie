export class ApiError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

let onUnauthorized = () => {};
export const whenUnauthorized = (fn) => { onUnauthorized = fn; };

async function call(method, path, body) {
  const headers = { accept: 'application/json' };
  if (method !== 'GET') headers['X-Pinkie-Console'] = '1';
  // 后端要求写操作都带 JSON，没内容的也带一个空的
  if (body === undefined && method !== 'GET' && method !== 'DELETE') body = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res;
  try {
    res = await fetch(`api/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, '网络断了', 'network');
  }
  let data = null;
  try { data = await res.json(); } catch { /* 空响应 */ }
  if (!res.ok) {
    // 登录接口自己处理 401
    if (res.status === 401 && path !== 'session') onUnauthorized();
    throw new ApiError(res.status, data?.error?.message || `出错了（${res.status}）`, data?.error?.code);
  }
  return data;
}

export const api = {
  get: (path) => call('GET', path),
  post: (path, body) => call('POST', path, body),
  patch: (path, body) => call('PATCH', path, body),
  put: (path, body) => call('PUT', path, body),
  del: (path) => call('DELETE', path),
};
