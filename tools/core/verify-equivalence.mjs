#!/usr/bin/env node
// Proof that C.le. is the same core as npm openclaw.
//
// K2 mode (default): same dependency tree in the same places, same bytes in
// every file that is executed or served.
//
// K3 mode (--allow-migrated): the c.4+ core bakes the migrated Pinkie patches
// into its source, so dist/ bytes and chunk hashes legitimately differ. In this
// mode we still require the dependency tree, the package.json contract and the
// vendored @openclaw/ai payload to match, and we fail closed unless the C.le.
// core ships a valid pinkie-patches.json. Only then do we skip the byte compare.
//
//   node tools/core/verify-equivalence.mjs --openclaw-prefix <dir> --cle-prefix <dir> [--allow-migrated]
//
// The screenshot and unit suites render repository fixtures and do not load the
// installed core, so they cannot replace this check.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Files that legitimately differ between two builds of the same source and are
// neither executed nor served to the page.
const IGNORED = [
  /(^|\/)\.pinkie-backups\//, // timestamped backups written by the patches
  /\.d\.[cm]?ts$/, // type declarations
  /^dist\/(.+\/)?\.[^/]*(stamp|hash)$/, // build cache stamps
  /^dist\/(build-info|postinstall-inventory|cli-startup-metadata)\.json$/, // timestamps and file lists
  /^CHANGELOG\.md$/,
  /^docs\//,
  /^cle-vendor\//, // the @openclaw/ai tarball, compared below as installed files
  /^(package|npm-shrinkwrap)\.json$/, // compared field by field below
];
const PACKAGE_FIELDS = ['name', 'version', 'type', 'main', 'bin', 'exports', 'dependencies', 'optionalDependencies', 'engines'];
const SHA256_RE = /^[0-9a-f]{64}$/;
const AI_DIST = 'node_modules/@openclaw/ai/dist';

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const canonical = (value) => JSON.stringify(value, (_key, inner) => (
  inner && typeof inner === 'object' && !Array.isArray(inner)
    ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
    : inner
));

function listFiles(root, dir = '', out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') listFiles(root, rel, out);
    } else if (!IGNORED.some((pattern) => pattern.test(rel))) {
      out.push(rel);
    }
  }
  return out;
}

function dependencyTree(modules, prefix = '', out = new Map()) {
  if (!fs.existsSync(modules)) return out;
  for (const entry of fs.readdirSync(modules)) {
    if (entry.startsWith('.')) continue;
    const names = entry.startsWith('@')
      ? fs.readdirSync(path.join(modules, entry)).map((child) => `${entry}/${child}`)
      : [entry];
    for (const name of names) {
      const manifest = path.join(modules, name, 'package.json');
      if (!fs.existsSync(manifest)) continue;
      const key = `${prefix}node_modules/${name}`;
      out.set(key, readJson(manifest).version);
      dependencyTree(path.join(modules, name, 'node_modules'), `${key}/`, out);
    }
  }
  return out;
}

function compareFiles(expected, actual, label, problems) {
  const want = new Set(listFiles(expected));
  const have = new Set(listFiles(actual));
  for (const file of want) {
    if (!have.has(file)) problems.push(`${label}: missing ${file}`);
    else if (!fs.readFileSync(path.join(expected, file)).equals(fs.readFileSync(path.join(actual, file)))) {
      problems.push(`${label}: changed ${file}`);
    }
  }
  for (const file of have) if (!want.has(file)) problems.push(`${label}: unexpected ${file}`);
  return want.size;
}

function compareCoreFiles(wantRoot, haveRoot, problems) {
  let files = compareFiles(wantRoot, haveRoot, 'openclaw', problems);
  if (!fs.existsSync(path.join(wantRoot, AI_DIST)) || !fs.existsSync(path.join(haveRoot, AI_DIST))) {
    problems.push(`@openclaw/ai: ${AI_DIST} must exist inside both cores`);
  } else {
    files += compareFiles(path.join(wantRoot, AI_DIST), path.join(haveRoot, AI_DIST), '@openclaw/ai', problems);
  }
  return files;
}

function fileIsNonEmpty(file) {
  const stat = fs.existsSync(file) ? fs.statSync(file) : null;
  return Boolean(stat && stat.isFile() && stat.size > 0);
}

function directoryIsNonEmpty(dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return false;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && directoryIsNonEmpty(full)) return true;
    } else if (entry.isFile() && fs.statSync(full).size > 0) {
      return true;
    }
  }
  return false;
}

// Fail-closed check of the K3 patch manifest shipped inside the C.le. core.
// Returns the patch count when the manifest is valid, otherwise null.
function readMigratedPatches(cleRoot, problems) {
  const manifestPath = path.join(cleRoot, 'pinkie-patches.json');
  if (!fs.existsSync(manifestPath)) {
    problems.push('pinkie-patches.json: missing in the C.le. core (--allow-migrated requires a valid manifest)');
    return null;
  }
  let data;
  try {
    data = readJson(manifestPath);
  } catch (err) {
    problems.push(`pinkie-patches.json: invalid JSON (${err.message})`);
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    problems.push('pinkie-patches.json: top level must be an object');
    return null;
  }
  if (data.schema !== 1) {
    problems.push(`pinkie-patches.json: schema must be 1 (got ${JSON.stringify(data.schema)})`);
    return null;
  }
  if (!Array.isArray(data.patches) || data.patches.length === 0) {
    problems.push('pinkie-patches.json: patches must be a non-empty array');
    return null;
  }
  let valid = true;
  data.patches.forEach((entry, index) => {
    const where = `pinkie-patches.json patches[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(`${where}: must be an object`);
      valid = false;
      return;
    }
    if (typeof entry.name !== 'string' || !entry.name.trim()) {
      problems.push(`${where}: name must be a non-empty string`);
      valid = false;
    }
    if (typeof entry.file !== 'string' || !entry.file.trim()) {
      problems.push(`${where}: file must be a non-empty string`);
      valid = false;
    }
    if (typeof entry.sha256 !== 'string' || !SHA256_RE.test(entry.sha256)) {
      problems.push(`${where}: sha256 must be 64 lowercase hex characters`);
      valid = false;
    }
  });
  return valid ? data.patches.length : null;
}

export function compareCores(openclawPrefix, clePrefix, options = {}) {
  const allowMigrated = options.allowMigrated === true;
  const problems = [];
  const wantRoot = path.join(openclawPrefix, 'node_modules/openclaw');
  const haveRoot = path.join(clePrefix, 'node_modules/openclaw');
  const wantPkg = readJson(path.join(wantRoot, 'package.json'));
  const havePkg = readJson(path.join(haveRoot, 'package.json'));
  const wantTree = dependencyTree(path.join(openclawPrefix, 'node_modules'));
  const haveTree = dependencyTree(path.join(clePrefix, 'node_modules'));
  for (const key of new Set([...wantTree.keys(), ...haveTree.keys()])) {
    if (wantTree.get(key) !== haveTree.get(key)) {
      // Once C.le. Core graduates to its own version series (e.g. 2027.1.1),
      // the core package itself and its vendored @openclaw/ai carry havePkg.version
      // while all third-party dependencies remain strictly pinned to upstream.
      const isGraduatedCoreVersion =
        allowMigrated
        && (key === 'node_modules/openclaw' || key === 'node_modules/openclaw/node_modules/@openclaw/ai')
        && wantTree.has(key)
        && typeof havePkg.version === 'string'
        && havePkg.version.trim().length > 0
        && haveTree.get(key) === havePkg.version;
      if (!isGraduatedCoreVersion) {
        problems.push(`dependency ${key}: ${wantTree.get(key) ?? 'absent'} -> ${haveTree.get(key) ?? 'absent'}`);
      }
    }
  }

  for (const field of PACKAGE_FIELDS) {
    if (allowMigrated && field === 'version') {
      if (typeof havePkg.version !== 'string' || !havePkg.version.trim()) {
        problems.push('package.json: changed version');
      }
      continue;
    }
    if (allowMigrated && field === 'dependencies' && wantPkg.dependencies && havePkg.dependencies) {
      const normWant = { ...wantPkg.dependencies };
      const normHave = { ...havePkg.dependencies };
      if (
        typeof normWant['@openclaw/ai'] === 'string'
        && typeof havePkg.version === 'string'
        && normHave['@openclaw/ai'] === havePkg.version
      ) {
        normHave['@openclaw/ai'] = normWant['@openclaw/ai'];
      }
      if (canonical(normWant) !== canonical(normHave)) problems.push(`package.json: changed ${field}`);
      continue;
    }
    if (canonical(wantPkg[field]) !== canonical(havePkg[field])) problems.push(`package.json: changed ${field}`);
  }

  let files;
  let migratedPatches = 0;
  let mode = 'k2-byte';
  if (!allowMigrated) {
    files = compareCoreFiles(wantRoot, haveRoot, problems);
  } else {
    mode = 'k3-migrated';
    files = listFiles(haveRoot).length;
    for (const [label, root] of [['openclaw', wantRoot], ['cle', haveRoot]]) {
      if (!directoryIsNonEmpty(path.join(root, AI_DIST))) {
        problems.push(`@openclaw/ai: ${AI_DIST} must exist and be non-empty inside the ${label} core`);
      }
    }
    if (!fileIsNonEmpty(path.join(haveRoot, 'openclaw.mjs'))) {
      problems.push('cle: openclaw.mjs must exist and be non-empty');
    }
    if (!directoryIsNonEmpty(path.join(haveRoot, 'dist'))) {
      problems.push('cle: dist/ must exist and be non-empty');
    }
    const count = readMigratedPatches(haveRoot, problems);
    if (count === null) {
      // Fail closed: an invalid manifest can never unlock the byte compare skip.
      files = compareCoreFiles(wantRoot, haveRoot, problems);
    } else {
      migratedPatches = count;
    }
  }
  return { dependencies: wantTree.size, files, problems, mode, migratedPatches };
}

function isDirectCliEntry(entryPath) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(entryPath);
  } catch {
    return path.resolve(process.argv[1]) === entryPath;
  }
}

if (isDirectCliEntry(fileURLToPath(import.meta.url))) {
  const arg = (name) => {
    const index = process.argv.indexOf(name);
    if (index < 0 || !process.argv[index + 1]) {
      console.error(`[verify-equivalence] ${name} <dir> is required`);
      process.exit(2);
    }
    return path.resolve(process.argv[index + 1]);
  };
  const result = compareCores(arg('--openclaw-prefix'), arg('--cle-prefix'), {
    allowMigrated: process.argv.includes('--allow-migrated'),
  });
  console.log(`[verify-equivalence] mode=${result.mode} dependencies=${result.dependencies} files=${result.files} migratedPatches=${result.migratedPatches} problems=${result.problems.length}`);
  for (const problem of result.problems.slice(0, 80)) console.log(`  ${problem}`);
  if (result.problems.length) process.exitCode = 1;
}
