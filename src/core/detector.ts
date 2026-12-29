import fs from "node:fs";
import path from "node:path";
import { parseFrontmatterHeaderOnly } from "./frontmatter.js";
import { deriveDocId } from "./store.js";
import type { DetectionMatch, DocKind } from "./types.js";

export interface CachedDocTrigger {
  path: string;
  id: string;
  kind: DocKind;
  title: string;
  summary: string;
  tags: string[];
  files: string[];
  deps: string[];
  errorPatterns: string[];
  mtimeMs: number;
  size: number;
}

interface TriggerManifestCache {
  version: number;
  entries: CachedDocTrigger[];
}

interface ScannedWorkspaceDir {
  absDir: string;
  relPrefix: string; // "" for workspace root, e.g. "services/api" for child
  entries: Set<string>;
}

const CACHE_VERSION = 2;
const FRONTMATTER_READ_BYTES = 4096;
const MANIFEST_READ_BYTES = 65536;
const MAX_SCANNED_DIRS = 30;

const IGNORED_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "vendor",
  ".next",
  ".nuxt",
  ".cache",
  ".venv",
  "venv",
  "__pycache__",
  "coverage",
  ".idea",
  ".vscode",
  ".gradle",
  ".terraform",
  "Pods",
]);

const MONOREPO_CONTAINERS = new Set([
  "apps",
  "packages",
  "services",
  "modules",
  "libs",
  "backend",
  "frontend",
  "crates",
  "cmd",
  "plugins",
  "workers",
  "clients",
  "server",
  "web",
  "mobile",
  "projects",
  "tools",
]);

function readFilePrefix(absPath: string, maxBytes: number): string {
  const fd = fs.openSync(absPath, "r");
  try {
    const buf = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

function collectVaultDocs(rootDir: string): Array<{
  relPath: string;
  absPath: string;
  kind: DocKind;
  mtimeMs: number;
  size: number;
}> {
  if (!fs.existsSync(rootDir)) {
    return [];
  }
  const realRoot = fs.realpathSync(rootDir);
  const results: Array<{
    relPath: string;
    absPath: string;
    kind: DocKind;
    mtimeMs: number;
    size: number;
  }> = [];

  function walk(currentAbs: string, relPrefix: string, kind: DocKind): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentAbs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const nextAbs = path.join(currentAbs, entry.name);
      const nextRel = `${relPrefix}/${entry.name}`;
      let realNext: string;
      let stat: fs.Stats;
      try {
        realNext = fs.realpathSync(nextAbs);
        stat = fs.statSync(realNext);
      } catch {
        continue;
      }
      const relToRoot = path.relative(realRoot, realNext);
      if (relToRoot.startsWith("..") || path.isAbsolute(relToRoot)) {
        continue;
      }
      if (stat.isDirectory()) {
        walk(nextAbs, nextRel, kind);
      } else if (stat.isFile() && entry.name.endsWith(".md")) {
        results.push({
          relPath: nextRel,
          absPath: realNext,
          kind,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
        });
      }
    }
  }

  for (const [subDir, kind] of [
    ["facts", "fact"],
    ["wiki", "wiki"],
  ] as const) {
    const startAbs = path.join(realRoot, subDir);
    if (fs.existsSync(startAbs)) {
      walk(startAbs, subDir, kind);
    }
  }

  return results;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((v) => String(v).trim()).filter(Boolean);
}

function parseDocTriggerEntry(file: {
  relPath: string;
  absPath: string;
  kind: DocKind;
  mtimeMs: number;
  size: number;
}): CachedDocTrigger {
  const chunk = readFilePrefix(file.absPath, FRONTMATTER_READ_BYTES);
  const fm = parseFrontmatterHeaderOnly(chunk);
  const id =
    typeof fm.id === "string" && fm.id.trim().length > 0
      ? fm.id.trim()
      : deriveDocId(file.relPath, file.kind);
  const title =
    typeof fm.title === "string" && fm.title.trim().length > 0
      ? fm.title.trim()
      : path.basename(file.relPath, ".md");
  const summary = typeof fm.summary === "string" ? fm.summary.trim() : "";
  const tags = asStringArray(fm.tags);

  let files: string[] = [];
  let deps: string[] = [];
  let errorPatterns: string[] = [];
  if (fm.triggers && typeof fm.triggers === "object" && !Array.isArray(fm.triggers)) {
    const t = fm.triggers as Record<string, unknown>;
    files = asStringArray(t.files);
    deps = asStringArray(t.deps);
    errorPatterns = asStringArray(t.errorPatterns);
  }

  return {
    path: file.relPath,
    id,
    kind: file.kind,
    title,
    summary,
    tags,
    files,
    deps,
    errorPatterns,
    mtimeMs: file.mtimeMs,
    size: file.size,
  };
}

export function loadDocTriggers(rootDir: string): CachedDocTrigger[] {
  if (!fs.existsSync(rootDir)) {
    return [];
  }
  const diskFiles = collectVaultDocs(rootDir);
  if (diskFiles.length === 0) {
    return [];
  }

  const cachePath = path.join(rootDir, ".cache", "triggers.json");
  let cachedMap = new Map<string, CachedDocTrigger>();
  let cacheExactHit = false;

  if (fs.existsSync(cachePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8")) as TriggerManifestCache;
      if (parsed.version === CACHE_VERSION && Array.isArray(parsed.entries)) {
        for (const item of parsed.entries) {
          cachedMap.set(item.path, item);
        }
        if (parsed.entries.length === diskFiles.length) {
          cacheExactHit = diskFiles.every((f) => {
            const c = cachedMap.get(f.relPath);
            return c !== undefined && Math.abs(c.mtimeMs - f.mtimeMs) < 0.5 && c.size === f.size;
          });
        }
      }
    } catch {
      cachedMap = new Map();
    }
  }

  if (cacheExactHit) {
    return diskFiles.map((f) => cachedMap.get(f.relPath)!);
  }

  const entries: CachedDocTrigger[] = diskFiles.map((file) => {
    const cached = cachedMap.get(file.relPath);
    if (cached && Math.abs(cached.mtimeMs - file.mtimeMs) < 0.5 && cached.size === file.size) {
      return cached;
    }
    return parseDocTriggerEntry(file);
  });

  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    const payload: TriggerManifestCache = { version: CACHE_VERSION, entries };
    fs.writeFileSync(cachePath, JSON.stringify(payload), "utf8");
  } catch {
    // Cache persistence is best-effort only
  }

  return entries;
}

export function loadFactTriggers(rootDir: string): CachedDocTrigger[] {
  return loadDocTriggers(rootDir).filter((entry) => entry.kind === "fact");
}

function collectWorkspaceDirs(workspacePaths: string[]): ScannedWorkspaceDir[] {
  const uniqueRoots: string[] = [];
  const seenRoots = new Set<string>();
  for (const ws of workspacePaths) {
    if (!ws || !ws.trim()) {
      continue;
    }
    const resolved = path.resolve(ws);
    if (seenRoots.has(resolved)) {
      continue;
    }
    seenRoots.add(resolved);
    uniqueRoots.push(resolved);
  }

  const scanned: ScannedWorkspaceDir[] = [];

  for (const root of uniqueRoots) {
    if (scanned.length >= MAX_SCANNED_DIRS) {
      break;
    }
    let rootDirents: fs.Dirent[];
    try {
      rootDirents = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }

    scanned.push({
      absDir: root,
      relPrefix: "",
      entries: new Set(rootDirents.map((d) => d.name)),
    });

    // Depth-1 child directories (monorepo support, strictly bounded)
    const childDirs = rootDirents
      .filter(
        (d) =>
          d.isDirectory() &&
          !d.name.startsWith(".") &&
          !IGNORED_DIRS.has(d.name),
      )
      .sort((a, b) => {
        // Prioritize common monorepo container directories
        const aContainer = MONOREPO_CONTAINERS.has(a.name) ? 0 : 1;
        const bContainer = MONOREPO_CONTAINERS.has(b.name) ? 0 : 1;
        if (aContainer !== bContainer) {
          return aContainer - bContainer;
        }
        return a.name.localeCompare(b.name);
      });

    const depth2Candidates: Array<{ absDir: string; relPrefix: string }> = [];

    for (const child of childDirs) {
      if (scanned.length >= MAX_SCANNED_DIRS) {
        break;
      }
      const childAbs = path.join(root, child.name);
      let childDirents: fs.Dirent[];
      try {
        childDirents = fs.readdirSync(childAbs, { withFileTypes: true });
      } catch {
        continue;
      }
      scanned.push({
        absDir: childAbs,
        relPrefix: child.name,
        entries: new Set(childDirents.map((d) => d.name)),
      });

      if (MONOREPO_CONTAINERS.has(child.name)) {
        for (const grand of childDirents) {
          if (
            grand.isDirectory() &&
            !grand.name.startsWith(".") &&
            !IGNORED_DIRS.has(grand.name)
          ) {
            depth2Candidates.push({
              absDir: path.join(childAbs, grand.name),
              relPrefix: `${child.name}/${grand.name}`,
            });
          }
        }
      }
    }

    // Depth-2 child directories inside monorepo containers (e.g. services/api/pom.xml)
    for (const candidate of depth2Candidates) {
      if (scanned.length >= MAX_SCANNED_DIRS) {
        break;
      }
      try {
        const names = fs.readdirSync(candidate.absDir);
        scanned.push({
          absDir: candidate.absDir,
          relPrefix: candidate.relPrefix,
          entries: new Set(names),
        });
      } catch {
        // ignore unreadable dir
      }
    }
  }

  return scanned;
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const regexStr = `^${escaped.replace(/\*/g, ".*").replace(/\?/g, ".")}$`;
  return new RegExp(regexStr);
}

function matchFilePatternInDir(dir: ScannedWorkspaceDir, pattern: string): string | null {
  const clean = pattern.trim().replace(/^\.\//, "");
  if (!clean) {
    return null;
  }

  if (clean.includes("/")) {
    const target = path.join(dir.absDir, clean);
    if (!fs.existsSync(target)) {
      return null;
    }
    return dir.relPrefix ? `${dir.relPrefix}/${clean}` : clean;
  }

  if (clean.includes("*") || clean.includes("?")) {
    const re = globToRegExp(clean);
    for (const name of dir.entries) {
      if (re.test(name)) {
        return dir.relPrefix ? `${dir.relPrefix}/${name}` : name;
      }
    }
    return null;
  }

  if (dir.entries.has(clean)) {
    return dir.relPrefix ? `${dir.relPrefix}/${clean}` : clean;
  }
  return null;
}

function extractDepsFromDir(dir: ScannedWorkspaceDir, out: Set<string>): void {
  // 1. package.json
  if (dir.entries.has("package.json")) {
    try {
      const raw = readFilePrefix(path.join(dir.absDir, "package.json"), MANIFEST_READ_BYTES);
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const field of [
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
      ]) {
        const depsObj = parsed[field];
        if (depsObj && typeof depsObj === "object" && !Array.isArray(depsObj)) {
          for (const pkg of Object.keys(depsObj as Record<string, unknown>)) {
            out.add(pkg.toLowerCase());
          }
        }
      }
    } catch {
      // ignore malformed package.json
    }
  }

  // 2. pom.xml
  if (dir.entries.has("pom.xml")) {
    try {
      const raw = readFilePrefix(path.join(dir.absDir, "pom.xml"), MANIFEST_READ_BYTES);
      const re = /<(?:groupId|artifactId)>\s*([^<\s]+)\s*<\/(?:groupId|artifactId)>/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(raw)) !== null) {
        out.add(m[1]!.toLowerCase());
      }
    } catch {
      // ignore
    }
  }

  // 3. build.gradle / build.gradle.kts
  for (const gradleFile of ["build.gradle", "build.gradle.kts"]) {
    if (dir.entries.has(gradleFile)) {
      try {
        const raw = readFilePrefix(path.join(dir.absDir, gradleFile), MANIFEST_READ_BYTES);
        const re = /['"]([a-zA-Z0-9._-]+:[a-zA-Z0-9._-]+)(?::[^'"]+)?['"]/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(raw)) !== null) {
          out.add(m[1]!.toLowerCase());
        }
      } catch {
        // ignore
      }
    }
  }

  // 4. go.mod
  if (dir.entries.has("go.mod")) {
    try {
      const raw = readFilePrefix(path.join(dir.absDir, "go.mod"), MANIFEST_READ_BYTES);
      const re = /^\s*(?:require\s+)?([a-zA-Z0-9._-]+\.[a-zA-Z0-9._/-]+)\s+v\d/gm;
      let m: RegExpExecArray | null;
      while ((m = re.exec(raw)) !== null) {
        out.add(m[1]!.toLowerCase());
      }
    } catch {
      // ignore
    }
  }

  // 5. pyproject.toml
  if (dir.entries.has("pyproject.toml")) {
    try {
      const raw = readFilePrefix(path.join(dir.absDir, "pyproject.toml"), MANIFEST_READ_BYTES);
      // Quoted PEP 621 deps: "fastapi>=0.110"
      const pepRe = /["']([a-zA-Z0-9][a-zA-Z0-9._-]*)\s*(?:[\[=<>!~;@]|["'])/g;
      let m: RegExpExecArray | null;
      while ((m = pepRe.exec(raw)) !== null) {
        out.add(m[1]!.toLowerCase());
      }
      // Poetry/table keys under [tool.poetry.dependencies] or [project.optional-dependencies]
      const keyRe = /^\s*([a-zA-Z0-9][a-zA-Z0-9._-]*)\s*=\s*(?:["'{]|true|false)/gm;
      while ((m = keyRe.exec(raw)) !== null) {
        out.add(m[1]!.toLowerCase());
      }
    } catch {
      // ignore
    }
  }

  // 6. requirements.txt
  if (dir.entries.has("requirements.txt")) {
    try {
      const raw = readFilePrefix(path.join(dir.absDir, "requirements.txt"), MANIFEST_READ_BYTES);
      for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("-")) {
          continue;
        }
        const m = trimmed.match(/^([a-zA-Z0-9][a-zA-Z0-9._-]*)/);
        if (m) {
          out.add(m[1]!.toLowerCase());
        }
      }
    } catch {
      // ignore
    }
  }

  // 7. Cargo.toml
  if (dir.entries.has("Cargo.toml")) {
    try {
      const raw = readFilePrefix(path.join(dir.absDir, "Cargo.toml"), MANIFEST_READ_BYTES);
      let inDeps = false;
      for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (trimmed.startsWith("[")) {
          inDeps = /^\[(?:dev-|build-)?dependencies(?:\.[^\]]+)?\]/.test(trimmed);
          continue;
        }
        if (inDeps && trimmed && !trimmed.startsWith("#")) {
          const m = trimmed.match(/^([a-zA-Z0-9_-]+)\s*=/);
          if (m) {
            out.add(m[1]!.toLowerCase());
          }
        }
      }
    } catch {
      // ignore
    }
  }
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesDependencyName(installedDep: string, needle: string): boolean {
  const dep = installedDep.toLowerCase();
  const target = needle.trim().toLowerCase();
  if (!target) {
    return false;
  }
  if (dep === target) {
    return true;
  }
  // Token-boundary match so "grpc" matches "@grpc/grpc-js" and "io.grpc:grpc-netty",
  // while "go" never false-positives on "mongodb".
  const boundaryRe = new RegExp(`(?:^|[/@:._-])${escapeRegExp(target)}(?:$|[/@:._-])`);
  return boundaryRe.test(dep);
}

export function detectWorkspaceDocs(
  rootDir: string,
  workspacePaths: string[],
): DetectionMatch[] {
  const triggers = loadDocTriggers(rootDir);
  if (triggers.length === 0) {
    return [];
  }

  const hasAnyFileTrigger = triggers.some((t) => t.files.length > 0);
  const hasAnyDepTrigger = triggers.some((t) => t.deps.length > 0);
  if (!hasAnyFileTrigger && !hasAnyDepTrigger) {
    return [];
  }

  const scannedDirs = collectWorkspaceDirs(workspacePaths);
  if (scannedDirs.length === 0) {
    return [];
  }

  // Lazy dependency extraction: zero manifest reads unless a doc declares triggers.deps
  let workspaceDeps: Set<string> | null = null;
  const getWorkspaceDeps = (): Set<string> => {
    if (workspaceDeps === null) {
      workspaceDeps = new Set<string>();
      for (const dir of scannedDirs) {
        extractDepsFromDir(dir, workspaceDeps);
      }
    }
    return workspaceDeps;
  };

  const matches: DetectionMatch[] = [];
  const matchedIds = new Set<string>();

  for (const doc of triggers) {
    if (matchedIds.has(doc.id)) {
      continue;
    }

    // 1. Check triggers.files across root + shallow monorepo dirs
    if (doc.files.length > 0) {
      let foundFile: string | null = null;
      for (const dir of scannedDirs) {
        for (const pattern of doc.files) {
          const hit = matchFilePatternInDir(dir, pattern);
          if (hit) {
            foundFile = hit;
            break;
          }
        }
        if (foundFile) {
          break;
        }
      }
      if (foundFile) {
        matchedIds.add(doc.id);
        matches.push({
          factId: doc.id,
          docKind: doc.kind,
          path: doc.path,
          title: doc.title,
          summary: doc.summary,
          matchedBy: "file",
          matchedValue: foundFile,
        });
        continue;
      }
    }

    // 2. Check triggers.deps against extracted project dependencies
    if (doc.deps.length > 0) {
      const deps = getWorkspaceDeps();
      let foundDep: string | null = null;
      for (const needle of doc.deps) {
        for (const installed of deps) {
          if (matchesDependencyName(installed, needle)) {
            foundDep = installed;
            break;
          }
        }
        if (foundDep) {
          break;
        }
      }
      if (foundDep) {
        matchedIds.add(doc.id);
        matches.push({
          factId: doc.id,
          docKind: doc.kind,
          path: doc.path,
          title: doc.title,
          summary: doc.summary,
          matchedBy: "dep",
          matchedValue: foundDep,
        });
      }
    }
  }

  return matches;
}

export const detectWorkspaceFacts = detectWorkspaceDocs;

export function detectErrorDocs(rootDir: string, errorText: string): DetectionMatch[] {
  const trimmed = errorText.trim();
  if (!trimmed) {
    return [];
  }

  const triggers = loadDocTriggers(rootDir);
  if (triggers.length === 0) {
    return [];
  }

  const matches: DetectionMatch[] = [];
  const matchedIds = new Set<string>();

  for (const doc of triggers) {
    if (doc.errorPatterns.length === 0 || matchedIds.has(doc.id)) {
      continue;
    }
    for (const pattern of doc.errorPatterns) {
      try {
        const re = new RegExp(pattern, "i");
        if (re.test(trimmed)) {
          matchedIds.add(doc.id);
          matches.push({
            factId: doc.id,
            docKind: doc.kind,
            path: doc.path,
            title: doc.title,
            summary: doc.summary,
            matchedBy: "error",
            matchedValue: pattern,
          });
          break;
        }
      } catch {
        // Invalid regex in user doc must never crash a hook
      }
    }
  }

  return matches;
}

export const detectErrorFacts = detectErrorDocs;

function formatTopicLabel(doc: CachedDocTrigger): string {
  const stem = doc.id.replace(/^fact-/, "").trim();
  if (stem.length > 0 && stem.length <= 28) {
    return stem;
  }
  const base = path.basename(doc.path, ".md");
  return base.length <= 28 ? base : `${base.slice(0, 25)}...`;
}

/**
 * Builds a single ultra-compact (~30-50 token) topic awareness line for balanced recall mode.
 * Returns null (0 tokens) when the Vault is empty or every entry was already surfaced.
 */
export function buildVaultTopicHint(
  rootDir: string,
  options: { excludeIds?: Set<string>; maxChars?: number } = {},
): string | null {
  const docs = loadDocTriggers(rootDir);
  if (docs.length === 0) {
    return null;
  }

  const exclude = options.excludeIds ?? new Set<string>();
  const maxChars = Math.max(80, options.maxChars ?? 240);

  // Prioritize untriggered facts & wiki pages (entries that wouldn't auto-surface via files/deps)
  const remaining = docs.filter((d) => !exclude.has(d.id));
  if (remaining.length === 0) {
    return null;
  }

  remaining.sort((a, b) => {
    const aHasWorkspaceTrigger = a.files.length > 0 || a.deps.length > 0 ? 1 : 0;
    const bHasWorkspaceTrigger = b.files.length > 0 || b.deps.length > 0 ? 1 : 0;
    if (aHasWorkspaceTrigger !== bHasWorkspaceTrigger) {
      return aHasWorkspaceTrigger - bHasWorkspaceTrigger;
    }
    return a.path.localeCompare(b.path);
  });

  const prefix = "[wiki-mem] Vault topics (call mem_search/mem_get only if relevant): ";
  const budget = Math.max(30, maxChars - prefix.length);

  const labels: string[] = [];
  let used = 0;
  let omitted = 0;

  for (let i = 0; i < remaining.length; i += 1) {
    const label = formatTopicLabel(remaining[i]!);
    const sepLen = labels.length === 0 ? 0 : 2;
    const reserveForTail = i < remaining.length - 1 ? 14 : 0;
    if (used + sepLen + label.length + reserveForTail > budget && labels.length > 0) {
      omitted = remaining.length - i;
      break;
    }
    labels.push(label);
    used += sepLen + label.length;
  }

  if (labels.length === 0) {
    return null;
  }

  const tail = omitted > 0 ? ` (+${omitted} more)` : "";
  return `${prefix}${labels.join(", ")}${tail}`;
}
