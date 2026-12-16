// K7-2b：在插件仓库里找 MCP 服务配置，转成 pinkie.connectors.save 能收的 {name, config}。
// 纯文件扫描：只读 .mcp.json / mcp.json / mcp_servers.json / package.json，不联网、不执行任何东西。
import fs from 'node:fs';
import path from 'node:path';

// 与 pinkie.connectors.save 的 NAME 一致，提前拦掉会被网关拒掉的名字。
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
// K7-2：导出给 fetchSkillRepo 复用，稀疏检出的 pathspec 与这里的清单必须一致，
// 否则仓库根 / 嵌套目录的 MCP 配置会被 sparse-checkout 丢掉，预览看不到任何服务。
export const CONFIG_FILES = ['.mcp.json', 'mcp.json', 'mcp_servers.json', 'mcp-config.json', 'package.json'];
const SKIP_DIRS = new Set(['.git', 'node_modules', '.svn', '.hg']);
const MAX_DEPTH = 8;
const MAX_FILES = 2000;

// 把一份 JSON 里的 MCP 声明摊平出来：`mcpServers` 或 `mcp.servers` 两种写法。
// 只认这两个字段，避免把 package.json 里无关的 `servers` 误当成 MCP 服务。
function declaredServers(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (data.mcpServers && typeof data.mcpServers === 'object') return data.mcpServers;
  if (data.mcp && typeof data.mcp === 'object' && data.mcp.servers && typeof data.mcp.servers === 'object') return data.mcp.servers;
  return null;
}

// 单个服务条目 → connectorConfig 的形状；认不出就返回 null（调用方记 warning）。
function normalizeEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const config = {};
  if (typeof entry.command === 'string' && entry.command.trim()) {
    config.command = entry.command;
    if (Array.isArray(entry.args)) config.args = entry.args.filter(value => typeof value === 'string');
    else if (typeof entry.args === 'string' && entry.args) config.args = [entry.args];
    if (entry.env && typeof entry.env === 'object' && !Array.isArray(entry.env)) {
      const env = {};
      for (const [key, value] of Object.entries(entry.env)) if (typeof value === 'string') env[key] = value;
      if (Object.keys(env).length) config.env = env;
    }
    if (typeof entry.cwd === 'string' && entry.cwd) config.cwd = entry.cwd;
    return config;
  }
  if (typeof entry.url === 'string' && entry.url.trim()) {
    config.url = entry.url;
    if (entry.transport === 'sse' || entry.type === 'sse') config.transport = 'sse';
    else if (entry.transport === 'streamable-http' || entry.type === 'streamable-http' || entry.transport === 'http') config.transport = 'streamable-http';
    if (entry.headers && typeof entry.headers === 'object' && !Array.isArray(entry.headers)) {
      const headers = {};
      for (const [key, value] of Object.entries(entry.headers)) if (typeof value === 'string') headers[key] = value;
      if (Object.keys(headers).length) config.headers = headers;
    }
    if (entry.auth === 'oauth') config.auth = 'oauth';
    return config;
  }
  return null;
}

// 深度优先收集候选配置文件；跳过 .git / node_modules 等，超限就停。
function findConfigFiles(root) {
  const found = [];
  const stack = [{dir: root, depth: 0}];
  let seen = 0;
  while (stack.length) {
    const {dir, depth} = stack.pop();
    let names;
    try { names = fs.readdirSync(dir, {withFileTypes: true}); }
    catch { continue; }
    for (const item of names) {
      if (++seen > MAX_FILES) return found;
      if (item.isDirectory()) {
        if (SKIP_DIRS.has(item.name) || item.name.startsWith('.')) continue;
        if (depth < MAX_DEPTH) stack.push({dir: path.join(dir, item.name), depth: depth + 1});
      } else if (item.isFile() && CONFIG_FILES.includes(item.name)) {
        found.push(path.join(dir, item.name));
      }
    }
  }
  // 根目录的配置先处理，让「先出现的赢」更可预期。
  return found.sort((a, b) => a.length - b.length || a.localeCompare(b));
}

/**
 * 扫描一个已克隆的插件仓库，找出里面声明的 MCP 服务。
 * @param {string} root 仓库本地根目录
 * @returns {{servers: {name: string, config: object, source: string}[], warnings: string[]}}
 */
export function detectMcpServers(root) {
  const servers = [];
  const warnings = [];
  const base = path.resolve(String(root || ''));
  let stat;
  try { stat = fs.statSync(base); }
  catch { return {servers, warnings: ['找不到这个仓库目录，无法识别 MCP 配置。']}; }
  if (!stat.isDirectory()) return {servers, warnings: ['这个路径不是目录，无法识别 MCP 配置。']};

  const seen = new Set();
  for (const file of findConfigFiles(base)) {
    const relative = path.relative(base, file).split(path.sep).join('/');
    let data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch { warnings.push(`${relative}：无法解析 JSON，已跳过。`); continue; }
    const declared = declaredServers(data);
    if (!declared) continue;
    for (const [name, entry] of Object.entries(declared)) {
      const label = `${relative} 里的 ${name}`;
      if (!NAME.test(String(name))) { warnings.push(`${label}：名称只能用字母、数字、短横线或下划线，已跳过。`); continue; }
      if (seen.has(name)) { warnings.push(`${label}：已有同名服务，保留先出现的那个，已跳过。`); continue; }
      const config = normalizeEntry(entry);
      if (!config) { warnings.push(`${label}：没有可识别的启动命令或服务地址，已跳过。`); continue; }
      seen.add(name);
      servers.push({name, config, source: relative});
    }
  }
  return {servers, warnings};
}

export default detectMcpServers;
