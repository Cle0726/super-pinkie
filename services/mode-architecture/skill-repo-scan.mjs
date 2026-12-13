/**
 * K7-1a：扫描已经克隆到本地的技能仓库。
 * 纯函数：只读目录、不联网、不写任何文件。
 */
import fs from 'node:fs';
import path from 'node:path';

export const MAX_FILES = 2000;
export const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

const SCRIPT_EXTENSIONS = new Set([
  '.sh', '.bash', '.ps1', '.psm1', '.bat', '.cmd',
  '.py', '.js', '.mjs', '.cjs', '.ts',
  '.rb', '.pl', '.exe', '.dll', '.so', '.dylib',
]);

const toPosix = (value) => value.split(path.sep).join('/');

function parseFrontmatter(text) {
  const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  if (lines.length === 0 || lines[0].trim() !== '---') return null;
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end === -1) return null;
  const fields = {};
  for (const line of lines.slice(1, end)) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    fields[match[1]] = value;
  }
  return fields;
}

function startsWithShebang(absolutePath, size) {
  if (size < 2) return false;
  const buffer = Buffer.alloc(2);
  let fd;
  try {
    fd = fs.openSync(absolutePath, 'r');
    return fs.readSync(fd, buffer, 0, 2, 0) === 2 && buffer[0] === 0x23 && buffer[1] === 0x21;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

function isScriptFile(absolutePath, relativePath, size) {
  if (SCRIPT_EXTENSIONS.has(path.extname(relativePath).toLowerCase())) return true;
  return startsWithShebang(absolutePath, size);
}

function readSkill(absolutePath, skillMdPath, dir, warnings) {
  let text = '';
  try {
    text = fs.readFileSync(absolutePath, 'utf8');
  } catch {
    warnings.push(`无法读取：${skillMdPath}`);
  }
  const frontmatter = parseFrontmatter(text);
  if (frontmatter === null) {
    warnings.push(`缺少 frontmatter：${skillMdPath}`);
  }
  const fallbackName = dir === '.' ? path.basename(path.dirname(absolutePath)) : path.basename(dir);
  const name = (frontmatter?.name || '').trim();
  if (frontmatter !== null && !name) {
    warnings.push(`技能缺少 name：${skillMdPath}`);
  }
  return {
    dir,
    skillMdPath,
    name: name || fallbackName,
    description: (frontmatter?.description || '').trim(),
  };
}

function visitEntry(entry, currentDir, currentRel, state) {
  const relativePath = currentRel ? `${currentRel}/${entry.name}` : entry.name;
  if (entry.name === '.git') return;
  if (entry.isSymbolicLink()) {
    state.warnings.push(`跳过符号链接：${relativePath}`);
    return;
  }
  const absolutePath = path.join(currentDir, entry.name);
  if (entry.isDirectory()) {
    state.stack.push([absolutePath, relativePath]);
    return;
  }
  if (!entry.isFile()) return;

  let size = 0;
  try {
    size = fs.statSync(absolutePath).size;
  } catch {
    state.warnings.push(`无法读取文件大小：${relativePath}`);
  }
  state.files.push({path: toPosix(relativePath), size, isScript: isScriptFile(absolutePath, relativePath, size)});
  state.totalBytes += size;
  if (state.files.length > MAX_FILES) {
    throw new Error(`仓库文件太多：超过 ${MAX_FILES} 个文件（上限 ${MAX_FILES}）`);
  }
  if (state.totalBytes > MAX_TOTAL_BYTES) {
    throw new Error(`仓库太大：总大小超过 50 MB（上限 ${MAX_TOTAL_BYTES} 字节）`);
  }
  if (entry.name === 'SKILL.md') {
    const dir = currentRel ? toPosix(currentRel) : '.';
    state.skills.push(readSkill(absolutePath, toPosix(relativePath), dir, state.warnings));
  }
}

// K7-1f：只扫技能目录，上限按「要装的技能目录」算，不算仓库根的无关文件。
// 技能目录 = 含 SKILL.md 的目录；它们之外的兄弟文件不计入清单，也不计入文件数/大小上限。
export function scanSkillsOnly(rootDir) {
  const root = path.resolve(rootDir);
  let rootStat;
  try {
    rootStat = fs.statSync(root);
  } catch {
    throw new Error(`目录不存在或无法读取：${rootDir}`);
  }
  if (!rootStat.isDirectory()) throw new Error(`不是目录：${rootDir}`);

  // 一个技能目录里再套一个小技能目录时，外层那次扫描已经把内层连同其 SKILL.md 一起算进去了；
  // 只扫最外层，避免同名条目和文件路径重复出现两次。
  const allDirs = collectSkillDirs(root);
  const skillDirs = allDirs.filter(dir => !allDirs.some(other => other !== dir && (other === '.' || dir.startsWith(`${other}/`))));
  const files = [];
  const skills = [];
  const warnings = [];
  let totalBytes = 0;
  for (const dir of skillDirs) {
    // 每个技能目录单独扫；它自己超限时把「仓库」换成「技能」，免得用户以为整个仓库太大。
    let scanned;
    try {
      scanned = scanRepo(path.join(root, ...dir.split('/').filter(Boolean)));
    } catch (error) {
      const message = String(error?.message || '');
      if (/仓库太大/.test(message)) throw new Error(message.replace('仓库太大', '技能太大'));
      if (/仓库文件太多/.test(message)) throw new Error(message.replace('仓库文件太多', '技能文件太多'));
      throw error;
    }
    for (const file of scanned.files) {
      const rel = dir === '.' ? file.path : `${dir}/${file.path}`;
      files.push({...file, path: rel});
      totalBytes += file.size;
    }
    for (const skill of scanned.skills) {
      // scanRepo 的 skillMdPath 相对「这次扫的根」（dir），而 skill.dir 也相对 dir。
      // 安装方按 `${dir}/${skillMdPath}` 读文件，所以这里统一成「相对技能目录」：
      // 去掉 skill.dir 前缀，dir 才是技能的落脚点（K7-mac-evidence §2.3）。
      const skillDir = dir === '.' ? skill.dir : (skill.dir === '.' ? dir : `${dir}/${skill.dir}`);
      const mdPrefix = skill.dir === '.' ? '' : `${skill.dir}/`;
      const skillMdPath = mdPrefix && skill.skillMdPath.startsWith(mdPrefix) ? skill.skillMdPath.slice(mdPrefix.length) : skill.skillMdPath;
      skills.push({...skill, dir: skillDir, skillMdPath});
    }
    for (const warning of scanned.warnings) {
      warnings.push(dir === '.' ? warning : `[${dir}] ${warning}`);
    }
  }
  if (files.length > MAX_FILES) throw new Error(`技能文件太多：超过 ${MAX_FILES} 个文件（上限 ${MAX_FILES}）`);
  if (totalBytes > MAX_TOTAL_BYTES) throw new Error(`技能太大：总大小超过 50 MB（上限 ${MAX_TOTAL_BYTES} 字节）`);
  const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const byDir = (a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0);
  files.sort(byPath);
  skills.sort(byDir);
  return {files, skills, warnings};
}

// 含 SKILL.md 的目录（相对根，正斜杠；根目录记为 '.'）。跳过 .git 与符号链接。
function collectSkillDirs(root) {
  const found = [];
  const stack = [[root, '']];
  while (stack.length) {
    const [dir, rel] = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, {withFileTypes: true});
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.isSymbolicLink()) continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) stack.push([path.join(dir, entry.name), childRel]);
      else if (entry.name === 'SKILL.md') found.push(rel || '.');
    }
  }
  return [...new Set(found)].sort();
}

export function scanRepo(rootDir) {
  const root = path.resolve(rootDir);
  let rootStat;
  try {
    rootStat = fs.statSync(root);
  } catch {
    throw new Error(`目录不存在或无法读取：${rootDir}`);
  }
  if (!rootStat.isDirectory()) throw new Error(`不是目录：${rootDir}`);

  const state = {files: [], skills: [], warnings: [], stack: [[root, '']], totalBytes: 0};
  while (state.stack.length) {
    const [currentDir, currentRel] = state.stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(currentDir, {withFileTypes: true});
    } catch {
      state.warnings.push(`无法读取目录：${currentRel || '.'}`);
      continue;
    }
    for (const entry of entries) visitEntry(entry, currentDir, currentRel, state);
  }

  const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const byDir = (a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0);
  state.files.sort(byPath);
  state.skills.sort(byDir);
  return {files: state.files, skills: state.skills, warnings: state.warnings};
}
