/**
 * Pinkie image-access patch.
 *
 * Adds an early-return allowlist check to OpenClaw's
 * `assertLocalMediaAllowed()` so local files under common user
 * directories (~/Desktop, ~/Downloads, ~/Documents, ~/.workbuddy,
 * ~/WorkBuddy, and the user's explicit ~/.openclaw/workspace* directories)
 * can be displayed inside the control UI without
 * tripping "Outside allowed folders" (`path-not-allowed`).
 *
 * The patch is idempotent (guarded by a marker comment) and version-
 * checked: if the upstream code layout changes, the script refuses to
 * patch rather than silently corrupting the bundle.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const marker = "/* pinkie-image-access:v4 */";
const legacyMarker = "/* pinkie-image-access:v1 */";
const previousMarker = "/* pinkie-image-access:v2 */";
const v3Marker = "/* pinkie-image-access:v3 */";

/* v4: a project folder the user bound (project-scope bindings.json) is where
   碧琪 builds and screenshots the work. v3 only allowed Desktop / Downloads /
   Documents / workspaces, so a project at e.g. ~/Projects/shop or D:\\work could
   be written and screenshotted but not looked at: the image tool refused the
   screenshot, the delivery check kept saying "the page was never viewed", and
   the tier ran to its continuation limit (11-11 hy4free ladder-r7, L3-a / L6).
   Bound roots are read on every check (bindings change while the gateway runs),
   cached by the file's mtime. project-scope already refuses the home folder,
   drive roots and its own state folder as a project root. */
const v3RootsHead = "function _pinkieResolveExtraMediaRoots() {\n  if (_pinkieExtraMediaRoots) return _pinkieExtraMediaRoots;\n";
const v4RootsHead = "function _pinkieStaticMediaRoots() {\n  if (_pinkieExtraMediaRoots) return _pinkieExtraMediaRoots;\n";
const projectRootsHelpers = `let _pinkieProjectRootsCache;
function _pinkieProjectRoots() {
  const home = (os && typeof os.homedir === "function") ? os.homedir() : (process.env.HOME || process.env.USERPROFILE || "");
  const stateRoot = process.env.PINKIE_STATE_ROOT || path.join(home, "Library/Application Support/SuperPinkie");
  const file = path.join(stateRoot, "project-scope", "bindings.json");
  let mtime = -1;
  try { mtime = fsSync.statSync(file).mtimeMs; } catch { return []; }
  if (_pinkieProjectRootsCache && _pinkieProjectRootsCache.file === file && _pinkieProjectRootsCache.mtime === mtime) return _pinkieProjectRootsCache.roots;
  let roots = [];
  try {
    const data = JSON.parse(fsSync.readFileSync(file, "utf8"));
    roots = Object.values(data || {}).flatMap((entry) => {
      const root = entry && typeof entry.root === "string" ? path.resolve(entry.root) : "";
      if (!root || root === path.parse(root).root || root === path.resolve(home)) return [];
      return [root];
    });
  } catch {}
  roots = [...new Set(roots)];
  _pinkieProjectRootsCache = { file, mtime, roots };
  return roots;
}
function _pinkieResolveExtraMediaRoots() {
  return [..._pinkieStaticMediaRoots(), ..._pinkieProjectRoots()];
}
`;

function toV4(text) {
  if (text.split(v3RootsHead).length !== 2) throw new Error("图片白名单 v3 结构已变化，未覆盖");
  return text.replace(v3Marker, marker).replace(v3RootsHead, projectRootsHelpers + v4RootsHead);
}

/**
 * Header injected at the very top of the patched dist file.
 * Imports `os` and the synchronous directory reader. The source module already
 * imports `path` and `fs/promises`; this separate reader is used only once to
 * enumerate specific workspace directories, never the whole state directory.
 */
function hasBuiltinBinding(text, name, module) {
  const pattern = new RegExp(`^\\s*import\\s+(?:${name}\\b|\\*\\s+as\\s+${name}\\b)[^;\\n]*\\sfrom\\s*["'](?:node:)?${module}["']`, "m");
  return pattern.test(text);
}

function headerFor(text, version = marker) {
  return version + "\n" + (hasBuiltinBinding(text, "os", "os") ? "" : 'import os from "node:os";\n')
    + (hasBuiltinBinding(text, "fsSync", "fs") ? "" : 'import fsSync from "node:fs";\n');
}

// Old envelopes injected these imports unconditionally. Remove only our exact
// prefix, then rebuild it against the original imports (including v3 upgrades).
function normalizeHeader(text, version) {
  let body = text.slice(version.length).replace(/^\n/, "");
  body = body.replace(/^import os from "node:os";\n/, "");
  body = body.replace(/^import fsSync from "node:fs";\n/, "");
  return headerFor(body, version) + body;
}

/**
 * Helper functions injected near the top of the file. They expose:
 *   _pinkieResolveExtraMediaRoots(): returns exact absolute media roots, cached.
 *   _pinkiePathIsUnderRoots(p, roots): pure membership test.
 * Designed to be tiny and side-effect free — runs once per call.
 */
const helpers = `
let _pinkieExtraMediaRoots;
function _pinkieWorkspaceRoots(home) {
  const stateDir = path.resolve(path.join(home, ".openclaw"));
  let entries = [];
  try { entries = fsSync.readdirSync(stateDir, { withFileTypes: true }); } catch {}
  return entries.flatMap((entry) => {
    /* Do not allow ~/.openclaw itself: it holds settings and credentials.
       Only real workspace directories get a display-media exception. */
    if (!entry.isDirectory() || !/^workspace(?:-[a-z0-9][a-z0-9._-]*)?$/i.test(entry.name)) return [];
    try { return [path.resolve(stateDir, entry.name)]; } catch { return []; }
  });
}
function _pinkieResolveExtraMediaRoots() {
  if (_pinkieExtraMediaRoots) return _pinkieExtraMediaRoots;
  const home = (os && typeof os.homedir === "function")
    ? os.homedir()
    : (process.env.HOME || process.env.USERPROFILE || "");
  const candidates = ["Desktop", "Downloads", "Documents", ".workbuddy", "WorkBuddy"];
  const list = [];
  for (const p of candidates) {
    try {
      const abs = path.resolve(path.join(home, p));
      if (abs && abs !== path.parse(abs).root) list.push(abs);
    } catch {}
  }
  _pinkieExtraMediaRoots = [...new Set([...list, ..._pinkieWorkspaceRoots(home)])];
  return _pinkieExtraMediaRoots;
}
function _pinkiePathIsUnderRoots(mediaPath, roots) {
  if (!mediaPath || !roots || !roots.length) return false;
  let resolved;
  try { resolved = path.resolve(mediaPath); } catch { return false; }
  const sep = path.sep;
  for (const root of roots) {
    if (resolved === root) return true;
    if (resolved.startsWith(root + sep)) return true;
  }
  return false;
}
`;

/**
 * Throw if the snippet matches more than once — protects against silently
 * patching the wrong location after an upstream reshape.
 */
function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2) {
    throw new Error("OpenClaw 图片白名单代码结构已变化，未覆盖: " + from.slice(0, 90));
  }
  return text.replace(from, to);
}

/**
 * Apply the transform to a single dist file's source.
 * Returns the new source (or the original if already patched).
 */
export function transform(original) {
  if (original.startsWith(marker)) return normalizeHeader(original, marker);
  if (original.startsWith(v3Marker)) return toV4(normalizeHeader(original, v3Marker));

  /* v2 had the right exact workspace list but only applied it to callers that
     omitted localRoots. Control UI supplies an agent-scoped root array, so its
     media endpoint still rejected a valid workspace-project path. Retain the
     same narrow roots, but apply them before either default or explicit root
     resolution. */
  if (original.includes(previousMarker)) {
    const oldCheck = '\tif (localRoots === void 0 && _pinkiePathIsUnderRoots(mediaPath, _pinkieResolveExtraMediaRoots())) return;\n';
    const newCheck = '\tif (_pinkiePathIsUnderRoots(mediaPath, _pinkieResolveExtraMediaRoots())) return;\n';
    return toV4(normalizeHeader(original
      .replace(previousMarker, v3Marker)
      .replace(oldCheck, newCheck), v3Marker));
  }
  let text = original;

  /* v1 ran in real installs but did not include ~/.openclaw/workspace-*.
     Remove only our own v1 envelope, then apply the v2 transform cleanly. */
  if (text.includes(legacyMarker)) {
    const doc = "/** Verifies that a local media path is managed inbound media or lives under allowed roots. */\n";
    const helperStart = "let _pinkieExtraMediaRoots;\n";
    text = text.replace(legacyMarker + '\nimport os from "node:os";\n', "");
    const start = text.indexOf(helperStart);
    const end = text.indexOf(doc, start);
    if (start < 0 || end < 0) throw new Error("旧版图片白名单代码结构已变化，未覆盖");
    text = text.slice(0, start) + text.slice(end);
    text = text.replace(
      '\tif (localRoots === void 0 && _pinkiePathIsUnderRoots(mediaPath, _pinkieResolveExtraMediaRoots())) return;\n',
      ""
    );
  }

  // Inject helper functions right before the assertLocalMediaAllowed
  // declaration. We anchor on the doc-comment + signature so this
  // stays stable across cosmetic reshuffles.
  const anchorFrom =
    "/** Verifies that a local media path is managed inbound media or lives under allowed roots. */\n" +
    "async function assertLocalMediaAllowed(";
  const anchorTo =
    helpers.trimStart() +
    "/** Verifies that a local media path is managed inbound media or lives under allowed roots. */\n" +
    "async function assertLocalMediaAllowed(";
  text = replaceOnce(text, anchorFrom, anchorTo);

  // Add only exact user workspace directories. This must happen for both
  // default and agent-scoped roots: Control UI supplies the latter even though
  // the agent is deliberately allowed to render its own project output.
  // OpenClaw 2026.9 moved some callers into resolveLocalMediaBoundary, so
  // retain that path too and leave its realpath/boundary checks intact.
  const inboundFrom =
    '\tif (await resolveInboundMediaReference(mediaPath).catch(() => null)) return;\n';
  const inboundTo =
    '\tif (await resolveInboundMediaReference(mediaPath).catch(() => null)) return;\n' +
    '\tif (_pinkiePathIsUnderRoots(mediaPath, _pinkieResolveExtraMediaRoots())) return;\n';
  const boundaryFrom =
    '\tconst roots = localRoots ?? getDefaultLocalRootsCore();\n' +
    '\tconst resolved = await resolveLocalMediaPathForContainment(mediaPath);\n';
  const boundaryTo =
    '\tconst roots = [...(localRoots ?? getDefaultLocalRootsCore()), ..._pinkieResolveExtraMediaRoots()];\n' +
    '\tconst resolved = await resolveLocalMediaPathForContainment(mediaPath);\n';
  // 2026.10: the managed-reference lookup is wrapped in try/catch and the
  // defaults come from getDefaultMediaLocalRoots(). Keep the inbound branch as
  // is (it already narrows to the physical file) and widen only the boundary
  // roots, which is what the Control UI's agent-scoped roots are compared to.
  const currentInboundFrom =
    '\tlet inboundReference;\n' +
    '\ttry {\n' +
    '\t\tinboundReference = await resolveInboundMediaReference(mediaPath);\n';
  const currentInboundTo =
    '\tif (_pinkiePathIsUnderRoots(mediaPath, _pinkieResolveExtraMediaRoots())) return {\n' +
    '\t\trejectHardlinks: false,\n' +
    '\t\troots: [path.dirname(path.resolve(mediaPath))]\n' +
    '\t};\n' +
    currentInboundFrom;
  const currentBoundaryFrom =
    '\tconst roots = localRoots ?? getDefaultMediaLocalRoots();\n' +
    '\tconst resolved = await resolveLocalMediaPathForContainment(mediaPath);\n';
  const currentBoundaryTo =
    '\tconst roots = [...(localRoots ?? getDefaultMediaLocalRoots()), ..._pinkieResolveExtraMediaRoots()];\n' +
    '\tconst resolved = await resolveLocalMediaPathForContainment(mediaPath);\n';
  // Every known caller shape is widened, not just the first one found: the
  // managed-reference lookup and the default-root boundary are separate paths.
  const shapes = [];
  if (text.split(inboundFrom).length === 2) shapes.push([inboundFrom, inboundTo]);
  if (text.split(currentInboundFrom).length === 2) shapes.push([currentInboundFrom, currentInboundTo]);
  if (text.split(boundaryFrom).length === 2) shapes.push([boundaryFrom, boundaryTo]);
  if (text.split(currentBoundaryFrom).length === 2) shapes.push([currentBoundaryFrom, currentBoundaryTo]);
  for (const [from, to] of shapes) text = text.replace(from, to);
  if (!shapes.length) throw new Error("OpenClaw 图片白名单代码结构已变化，未覆盖: inbound/boundary roots");

  return toV4(headerFor(text, v3Marker) + text);
}

/**
 * Discover the dist/local-media-access-*.js file inside an OpenClaw
 * install, apply the patch atomically, and back up the original.
 */
export function apply(root, { backupRoot } = {}) {
  const dist = path.join(root, "dist");
  // 2026.10 emits .mjs bundles (one is only a re-export shim), 2026.7 used
  // .js; pick the single chunk that actually implements the boundary
  // (2026.10: resolveLocalMediaBoundary, 2026.7: assertLocalMediaAllowed).
  const candidates = fs.readdirSync(dist)
    .filter((n) => n.startsWith("local-media-access-") && /\.m?js$/.test(n))
    .filter((n) => {
      const source = fs.readFileSync(path.join(dist, n), "utf8");
      return source.includes(marker)
        || /function resolveLocalMediaBoundary\(/u.test(source)
        || /function assertLocalMediaAllowed\(/u.test(source);
    });
  if (candidates.length !== 1) {
    throw new Error("无法唯一确认 local-media-access 模块: " + candidates.join(", "));
  }
  const file = path.join(dist, candidates[0]);
  const original = fs.readFileSync(file, "utf8");
  const next = transform(original);
  if (original === next) return { changed: false };

  // Validate that nothing else is mid-write before we touch the file.
  if (fs.readFileSync(file, "utf8") !== original) {
    throw new Error("local-media-access 模块正在被更新，未覆盖");
  }

  const backup =
    backupRoot ||
    path.join(
      os.homedir(),
      "Library/Application Support/SuperPinkie/backups",
      "image-access-" + Date.now()
    );
  fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
  fs.copyFileSync(file, path.join(backup, candidates[0]));

  fs.writeFileSync(file, next);
  return { changed: true, backup, file: candidates[0] };
}

// CLI entry — mirrors apply-context-budget.mjs so apply-theme.sh can
// drive it the same way (OPENCLAW_ROOT env var, single JSON line out).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let root = process.env.OPENCLAW_ROOT;
  if (!root) {
    const entries = execFileSync(
      process.platform === "win32" ? "where" : "which",
      ["openclaw"],
      { encoding: "utf8" }
    ).trim().split(/\r?\n/);
    for (const entry of entries) {
      const dir = path.dirname(fs.realpathSync(entry));
      root = [dir, path.join(dir, "node_modules/openclaw")].find((candidate) =>
        fs.existsSync(path.join(candidate, "dist"))
      );
      if (root) break;
    }
  }
  if (!root) throw new Error("无法找到 OpenClaw 包目录，请明确设置 OPENCLAW_ROOT");
  console.log(JSON.stringify(apply(root, {
    backupRoot: process.env.PINKIE_PATCH_BACKUP_ROOT || undefined,
  })));
}
