import fs from "node:fs";
import path from "node:path";
import { parseFrontmatterHeaderOnly } from "./frontmatter.js";
import { deriveDocId } from "./store.js";
import type { DetectionMatch } from "./types.js";

interface CachedFactTrigger {
  path: string;
  id: string;
  title: string;
  summary: string;
  files: string[];
  errorPatterns: string[];
  mtimeMs: number;
  size: number;
}

interface TriggerManifestCache {
  version: number;
  entries: CachedFactTrigger[];
}

const CACHE_VERSION = 1;
const FRONTMATTER_READ_BYTES = 4096;

function readHeaderChunk(absPath: string): string {
  const fd = fs.openSync(absPath, "r");
  try {
    const buf = Buffer.alloc(FRONTMATTER_READ_BYTES);
    const bytesRead = fs.readSync(fd, buf, 0, FRONTMATTER_READ_BYTES, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

function collectFactFiles(rootDir: string): Array<{
  relPath: string;
  absPath: string;
  mtimeMs: number;
  size: number;
}> {
  const factsDir = path.join(rootDir, "facts");
  if (!fs.existsSync(factsDir)) {
    return [];
  }
  const realRoot = fs.realpathSync(rootDir);
  const results: Array<{ relPath: string; absPath: string; mtimeMs: number; size: number }> = [];

  function walk(currentAbs: string, relPrefix: string): void {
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
        walk(nextAbs, nextRel);
      } else if (stat.isFile() && entry.name.endsWith(".md")) {
        results.push({
          relPath: nextRel,
          absPath: realNext,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
        });
      }
    }
  }

  walk(factsDir, "facts");
  return results;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((v) => String(v).trim()).filter(Boolean);
}

function parseFactTriggerEntry(file: {
  relPath: string;
  absPath: string;
  mtimeMs: number;
  size: number;
}): CachedFactTrigger {
  const chunk = readHeaderChunk(file.absPath);
  const fm = parseFrontmatterHeaderOnly(chunk);
  const id =
    typeof fm.id === "string" && fm.id.trim().length > 0
      ? fm.id.trim()
      : deriveDocId(file.relPath, "fact");
  const title =
    typeof fm.title === "string" && fm.title.trim().length > 0
      ? fm.title.trim()
      : path.basename(file.relPath, ".md");
  const summary = typeof fm.summary === "string" ? fm.summary.trim() : "";

  let files: string[] = [];
  let errorPatterns: string[] = [];
  if (fm.triggers && typeof fm.triggers === "object" && !Array.isArray(fm.triggers)) {
    const t = fm.triggers as Record<string, unknown>;
    files = asStringArray(t.files);
    errorPatterns = asStringArray(t.errorPatterns);
  }

  return {
    path: file.relPath,
    id,
    title,
    summary,
    files,
    errorPatterns,
    mtimeMs: file.mtimeMs,
    size: file.size,
  };
}

export function loadFactTriggers(rootDir: string): CachedFactTrigger[] {
  if (!fs.existsSync(rootDir)) {
    return [];
  }
  const diskFiles = collectFactFiles(rootDir);
  if (diskFiles.length === 0) {
    return [];
  }

  const cachePath = path.join(rootDir, ".cache", "triggers.json");
  let cachedMap = new Map<string, CachedFactTrigger>();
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

  const entries: CachedFactTrigger[] = diskFiles.map((file) => {
    const cached = cachedMap.get(file.relPath);
    if (cached && Math.abs(cached.mtimeMs - file.mtimeMs) < 0.5 && cached.size === file.size) {
      return cached;
    }
    return parseFactTriggerEntry(file);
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

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const regexStr = `^${escaped.replace(/\*/g, ".*").replace(/\?/g, ".")}$`;
  return new RegExp(regexStr);
}

function matchWorkspaceFilePattern(
  wsDir: string,
  rootEntryNames: Set<string>,
  pattern: string,
): string | null {
  const clean = pattern.trim().replace(/^\.\//, "");
  if (!clean) {
    return null;
  }

  // Subpath check (e.g., ".github/workflows" or "gradle/wrapper/gradle-wrapper.properties")
  if (clean.includes("/")) {
    const target = path.join(wsDir, clean);
    return fs.existsSync(target) ? clean : null;
  }

  // Simple root-level wildcard glob (e.g., "*.csproj", "build.gradle*")
  if (clean.includes("*") || clean.includes("?")) {
    const re = globToRegExp(clean);
    for (const name of rootEntryNames) {
      if (re.test(name)) {
        return name;
      }
    }
    return null;
  }

  // Exact filename lookup in O(1)
  return rootEntryNames.has(clean) ? clean : null;
}

export function detectWorkspaceFacts(
  rootDir: string,
  workspacePaths: string[],
): DetectionMatch[] {
  const triggers = loadFactTriggers(rootDir);
  if (triggers.length === 0) {
    return [];
  }

  // Deduplicate existing workspace directories and read their root entries once
  const uniqueDirs: string[] = [];
  const seenDirs = new Set<string>();
  for (const ws of workspacePaths) {
    if (!ws || !ws.trim()) {
      continue;
    }
    const resolved = path.resolve(ws);
    if (seenDirs.has(resolved)) {
      continue;
    }
    seenDirs.add(resolved);
    uniqueDirs.push(resolved);
  }

  const dirEntries = new Map<string, Set<string>>();
  for (const dir of uniqueDirs) {
    try {
      const names = fs.readdirSync(dir);
      dirEntries.set(dir, new Set(names));
    } catch {
      // Unreadable or non-existent workspace directory -> skip
    }
  }

  if (dirEntries.size === 0) {
    return [];
  }

  const matches: DetectionMatch[] = [];
  const matchedIds = new Set<string>();

  for (const fact of triggers) {
    if (fact.files.length === 0 || matchedIds.has(fact.id)) {
      continue;
    }
    let foundFile: string | null = null;
    for (const [dir, entrySet] of dirEntries) {
      for (const pattern of fact.files) {
        const hit = matchWorkspaceFilePattern(dir, entrySet, pattern);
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
      matchedIds.add(fact.id);
      matches.push({
        factId: fact.id,
        path: fact.path,
        title: fact.title,
        summary: fact.summary,
        matchedBy: "file",
        matchedValue: foundFile,
      });
    }
  }

  return matches;
}

export function detectErrorFacts(rootDir: string, errorText: string): DetectionMatch[] {
  const trimmed = errorText.trim();
  if (!trimmed) {
    return [];
  }

  const triggers = loadFactTriggers(rootDir);
  if (triggers.length === 0) {
    return [];
  }

  const matches: DetectionMatch[] = [];
  const matchedIds = new Set<string>();

  for (const fact of triggers) {
    if (fact.errorPatterns.length === 0 || matchedIds.has(fact.id)) {
      continue;
    }
    for (const pattern of fact.errorPatterns) {
      try {
        const re = new RegExp(pattern, "i");
        if (re.test(trimmed)) {
          matchedIds.add(fact.id);
          matches.push({
            factId: fact.id,
            path: fact.path,
            title: fact.title,
            summary: fact.summary,
            matchedBy: "error",
            matchedValue: pattern,
          });
          break;
        }
      } catch {
        // Invalid regex in user fact file must never crash a hook
      }
    }
  }

  return matches;
}
