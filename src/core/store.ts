import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeDefaultConfig } from "./config.js";
import { parseMarkdown, renderMarkdown } from "./frontmatter.js";
import type {
  DeleteResult,
  DocFrontmatter,
  DocKind,
  FactTriggers,
  QueryKind,
  UpsertInput,
  WikiDoc,
} from "./types.js";

export class PathSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathSecurityError";
  }
}

const KNOWN_FRONTMATTER_KEYS = new Set([
  "id",
  "kind",
  "title",
  "summary",
  "tags",
  "triggers",
  "invalidate_when",
  "verified_at",
  "updated_at",
]);

export function formatIsoDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function normalizeSafeRelPath(relPath: string): string {
  if (!relPath || typeof relPath !== "string") {
    throw new PathSecurityError("Path must be a non-empty string.");
  }
  if (relPath.includes("\0")) {
    throw new PathSecurityError("Path contains null byte.");
  }
  const trimmed = relPath.trim();
  if (trimmed.length === 0) {
    throw new PathSecurityError("Path must not be blank.");
  }
  if (trimmed.startsWith("/") || trimmed.startsWith("\\") || /^[a-zA-Z]:/.test(trimmed)) {
    throw new PathSecurityError(`Absolute paths are not allowed: ${relPath}`);
  }

  const posixPath = trimmed.replace(/\\/g, "/");
  const segments = posixPath.split("/");
  const cleanSegments: string[] = [];
  for (const seg of segments) {
    if (seg === "" || seg === "." || seg === "..") {
      throw new PathSecurityError(`Invalid path segment in: ${relPath}`);
    }
    cleanSegments.push(seg);
  }
  return cleanSegments.join("/");
}

function resolveRealRoot(rootDir: string): string {
  const absRoot = path.resolve(rootDir);
  return fs.existsSync(absRoot) ? fs.realpathSync(absRoot) : absRoot;
}

function assertInsideRoot(rootDir: string, normalizedRelPath: string): string {
  const realRoot = resolveRealRoot(rootDir);
  const absTarget = path.resolve(realRoot, normalizedRelPath);
  const rel = path.relative(realRoot, absTarget);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new PathSecurityError(`Path escapes wiki root: ${normalizedRelPath}`);
  }

  // Walk existing path prefix to ensure no symlink escapes rootDir
  let cursor = realRoot;
  const parts = normalizedRelPath.split("/");
  for (const part of parts) {
    cursor = path.join(cursor, part);
    if (!fs.existsSync(cursor)) {
      break;
    }
    const realCursor = fs.realpathSync(cursor);
    const cursorRel = path.relative(realRoot, realCursor);
    if (cursorRel.startsWith("..") || path.isAbsolute(cursorRel)) {
      throw new PathSecurityError(`Symlink escapes wiki root: ${normalizedRelPath}`);
    }
  }

  return absTarget;
}

export function assertWritableDocPath(relPath: string): { normalized: string; kind: DocKind } {
  const normalized = normalizeSafeRelPath(relPath);
  const parts = normalized.split("/");
  const top = parts[0];
  if (top !== "facts" && top !== "wiki") {
    throw new PathSecurityError(
      `Writes are only permitted under facts/ or wiki/: ${normalized}`,
    );
  }
  if (parts.length < 2) {
    throw new PathSecurityError(`Path must name a Markdown file under ${top}/: ${normalized}`);
  }
  for (const part of parts) {
    if (part.startsWith(".")) {
      throw new PathSecurityError(`Hidden path segments are not permitted: ${normalized}`);
    }
  }
  const filename = parts[parts.length - 1]!;
  if (!filename.endsWith(".md") || filename === ".md") {
    throw new PathSecurityError(`Document path must end with .md: ${normalized}`);
  }
  return {
    normalized,
    kind: top === "facts" ? "fact" : "wiki",
  };
}

export function assertReadablePath(relPath: string): string {
  const normalized = normalizeSafeRelPath(relPath);
  if (normalized === "index.md" || normalized === "log.md") {
    return normalized;
  }
  const parts = normalized.split("/");
  const top = parts[0];
  if (top !== "facts" && top !== "wiki" && top !== "raw") {
    throw new PathSecurityError(
      `Reads are only permitted for facts/, wiki/, raw/, index.md, or log.md: ${normalized}`,
    );
  }
  for (const part of parts) {
    if (part.startsWith(".")) {
      throw new PathSecurityError(`Hidden path segments cannot be read: ${normalized}`);
    }
  }
  if (parts.length < 2) {
    throw new PathSecurityError(`Path must reference a file: ${normalized}`);
  }
  return normalized;
}

export function deriveDocId(relPath: string, kind: DocKind): string {
  const withoutDir = relPath.replace(/^(facts|wiki)\//, "").replace(/\.md$/i, "");
  const slug = withoutDir
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = slug || "untitled";
  if (kind === "fact" && !base.startsWith("fact-")) {
    return `fact-${base}`;
  }
  return base;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((item) => String(item).trim()).filter(Boolean);
}

function parseTriggers(value: unknown): FactTriggers | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const obj = value as Record<string, unknown>;
  const files = asStringArray(obj.files);
  const deps = asStringArray(obj.deps);
  const errorPatterns = asStringArray(obj.errorPatterns);
  if (files.length === 0 && deps.length === 0 && errorPatterns.length === 0) {
    return undefined;
  }
  const triggers: FactTriggers = {};
  if (files.length > 0) {
    triggers.files = files;
  }
  if (deps.length > 0) {
    triggers.deps = deps;
  }
  if (errorPatterns.length > 0) {
    triggers.errorPatterns = errorPatterns;
  }
  return triggers;
}

function extractExtra(fm: Record<string, unknown>): Record<string, string | string[]> | undefined {
  const extra: Record<string, string | string[]> = {};
  for (const [key, val] of Object.entries(fm)) {
    if (KNOWN_FRONTMATTER_KEYS.has(key)) {
      continue;
    }
    if (typeof val === "string" && val.trim().length > 0) {
      extra[key] = val.trim();
    } else if (Array.isArray(val)) {
      const arr = asStringArray(val);
      if (arr.length > 0) {
        extra[key] = arr;
      }
    }
  }
  return Object.keys(extra).length > 0 ? extra : undefined;
}

function extractHeadingTitle(body: string): string | undefined {
  const match = body.match(/^#\s+(.+)$/m);
  return match?.[1]?.trim();
}

export function parseWikiDocFromContent(
  relPath: string,
  raw: string,
  mtimeMs: number,
): WikiDoc {
  const normalized = normalizeSafeRelPath(relPath);
  const inferredKind: DocKind = normalized.startsWith("facts/") ? "fact" : "wiki";
  const parsed = parseMarkdown(raw);
  const fm = parsed.frontmatter;

  const rawKind = asString(fm.kind);
  const kind: DocKind = rawKind === "fact" || rawKind === "wiki" ? rawKind : inferredKind;
  const id = asString(fm.id) ?? deriveDocId(normalized, kind);
  const title =
    asString(fm.title) ??
    extractHeadingTitle(parsed.body) ??
    path.basename(normalized, ".md");
  const summary = asString(fm.summary) ?? "";
  const tags = asStringArray(fm.tags);
  const triggers = parseTriggers(fm.triggers);
  const invalidateWhen = asString(fm.invalidate_when);
  const verifiedAt = asString(fm.verified_at);
  const updatedAt = asString(fm.updated_at);
  const extra = extractExtra(fm);
  const lineCount = raw.length === 0 ? 0 : raw.replace(/\r\n/g, "\n").split("\n").length;

  return {
    path: normalized,
    id,
    kind,
    title,
    summary,
    tags,
    triggers,
    invalidateWhen,
    verifiedAt,
    updatedAt,
    extra,
    body: parsed.body,
    raw,
    lineCount,
    mtimeMs,
  };
}

function walkMarkdownFiles(rootDir: string, subDir: string, realRoot: string): string[] {
  const startAbs = path.join(realRoot, subDir);
  if (!fs.existsSync(startAbs)) {
    return [];
  }
  const results: string[] = [];

  function walk(currentAbs: string, relPrefix: string): void {
    const entries = fs.readdirSync(currentAbs, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const nextAbs = path.join(currentAbs, entry.name);
      const nextRel = `${relPrefix}/${entry.name}`;
      let realNext: string;
      try {
        realNext = fs.realpathSync(nextAbs);
      } catch {
        continue;
      }
      const relToRoot = path.relative(realRoot, realNext);
      if (relToRoot.startsWith("..") || path.isAbsolute(relToRoot)) {
        continue;
      }
      const stat = fs.statSync(realNext);
      if (stat.isDirectory()) {
        walk(nextAbs, nextRel);
      } else if (stat.isFile() && entry.name.endsWith(".md")) {
        results.push(nextRel);
      }
    }
  }

  walk(startAbs, subDir);
  return results;
}

export function listDocs(rootDir: string, kind: QueryKind = "all"): WikiDoc[] {
  if (!fs.existsSync(rootDir)) {
    return [];
  }
  const realRoot = resolveRealRoot(rootDir);
  const dirs: string[] =
    kind === "fact" ? ["facts"] : kind === "wiki" ? ["wiki"] : ["facts", "wiki"];

  const docs: WikiDoc[] = [];
  for (const dir of dirs) {
    const relPaths = walkMarkdownFiles(rootDir, dir, realRoot);
    for (const relPath of relPaths) {
      const absPath = path.join(realRoot, relPath);
      const stat = fs.statSync(absPath);
      const raw = fs.readFileSync(absPath, "utf8");
      docs.push(parseWikiDocFromContent(relPath, raw, stat.mtimeMs));
    }
  }

  docs.sort((a, b) => a.path.localeCompare(b.path));
  return docs;
}

export interface RawFileInfo {
  path: string;
  sizeBytes: number;
  mtimeMs: number;
}

export function listRawFiles(rootDir: string): RawFileInfo[] {
  const rawDir = path.join(rootDir, "raw");
  if (!fs.existsSync(rawDir)) {
    return [];
  }
  const realRoot = resolveRealRoot(rootDir);
  const results: RawFileInfo[] = [];

  function walk(dir: string, relPrefix: string): void {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const nextAbs = path.join(dir, entry.name);
      const nextRel = `${relPrefix}/${entry.name}`;
      let realNext: string;
      try {
        realNext = fs.realpathSync(nextAbs);
      } catch {
        continue;
      }
      const relToRoot = path.relative(realRoot, realNext);
      if (relToRoot.startsWith("..") || path.isAbsolute(relToRoot)) {
        continue;
      }
      const stat = fs.statSync(realNext);
      if (stat.isDirectory()) {
        walk(nextAbs, nextRel);
      } else if (stat.isFile()) {
        results.push({
          path: nextRel,
          sizeBytes: stat.size,
          mtimeMs: stat.mtimeMs,
        });
      }
    }
  }

  walk(rawDir, "raw");
  return results;
}

export function countRawFiles(rootDir: string): number {
  return listRawFiles(rootDir).length;
}

export function getDoc(rootDir: string, relPath: string): WikiDoc | null {
  const { normalized } = assertWritableDocPath(relPath);
  const absPath = assertInsideRoot(rootDir, normalized);
  if (!fs.existsSync(absPath)) {
    return null;
  }
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) {
    return null;
  }
  const raw = fs.readFileSync(absPath, "utf8");
  return parseWikiDocFromContent(normalized, raw, stat.mtimeMs);
}

export function readAllowedFile(
  rootDir: string,
  relPath: string,
): { path: string; content: string } | null {
  const normalized = assertReadablePath(relPath);
  const absPath = assertInsideRoot(rootDir, normalized);
  if (!fs.existsSync(absPath)) {
    return null;
  }
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) {
    return null;
  }
  return {
    path: normalized,
    content: fs.readFileSync(absPath, "utf8"),
  };
}

export function writeDocFile(
  rootDir: string,
  input: UpsertInput,
): { doc: WikiDoc; action: "created" | "updated" } {
  const { normalized, kind } = assertWritableDocPath(input.path);
  const absPath = assertInsideRoot(rootDir, normalized);

  const existed = fs.existsSync(absPath);
  const existingDoc = existed ? getDoc(rootDir, normalized) : null;
  const today = formatIsoDate();

  // If caller accidentally passed content with frontmatter, strip it cleanly
  const parsedContent = parseMarkdown(input.content);
  const cleanBody = parsedContent.hasFrontmatter ? parsedContent.body : input.content;

  const frontmatter: DocFrontmatter = {
    id: input.meta?.id?.trim() || existingDoc?.id || deriveDocId(normalized, kind),
    kind,
    title: input.title.trim(),
    summary: input.summary.trim(),
    tags: input.meta?.tags ?? existingDoc?.tags,
    triggers: input.meta?.triggers ?? existingDoc?.triggers,
    invalidate_when:
      kind === "wiki"
        ? (input.meta?.invalidate_when ?? existingDoc?.invalidateWhen)
        : undefined,
    verified_at:
      kind === "wiki"
        ? (input.meta?.verified_at ?? today)
        : input.meta?.verified_at,
    updated_at: input.meta?.updated_at ?? today,
    extra: input.meta?.extra ?? existingDoc?.extra,
  };

  const rendered = renderMarkdown(frontmatter, cleanBody);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, rendered, "utf8");

  const stat = fs.statSync(absPath);
  const doc = parseWikiDocFromContent(normalized, rendered, stat.mtimeMs);
  return {
    doc,
    action: existed ? "updated" : "created",
  };
}

export function softDeleteDocFile(
  rootDir: string,
  relPath: string,
  reason: string,
): DeleteResult {
  const { normalized } = assertWritableDocPath(relPath);
  const absPath = assertInsideRoot(rootDir, normalized);
  if (!fs.existsSync(absPath)) {
    throw new Error(`Document not found: ${normalized}`);
  }

  const trashDir = path.join(rootDir, ".trash");
  fs.mkdirSync(trashDir, { recursive: true });

  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");
  const nonce = crypto.randomBytes(3).toString("hex");
  const flatName = normalized.replace(/\//g, "__");
  const trashFileName = `${stamp}-${nonce}__${flatName}`;
  const trashAbs = path.join(trashDir, trashFileName);

  fs.renameSync(absPath, trashAbs);

  return {
    path: normalized,
    trashPath: `.trash/${trashFileName}`,
    reason: reason.trim() || "deleted",
  };
}

export function pruneTrash(rootDir: string, retentionDays: number): number {
  const trashDir = path.join(rootDir, ".trash");
  if (!fs.existsSync(trashDir)) {
    return 0;
  }
  const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const entry of fs.readdirSync(trashDir, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const full = path.join(trashDir, entry.name);
    const stat = fs.statSync(full);
    if (stat.mtimeMs < cutoffMs) {
      fs.unlinkSync(full);
      removed += 1;
    }
  }
  return removed;
}

const EXAMPLE_MAVEN_FACT = `---
id: fact-maven
kind: fact
title: Internal Maven Repository & Build Config (Example)
summary: Example template for internal Nexus mirror, settings.xml path, and offline build flags
triggers:
  files: ["pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle"]
  errorPatterns: ["Could not transfer artifact", "PKIX path building failed", "UnknownHostException.*maven"]
updated_at: ${formatIsoDate()}
---

# Internal Maven Repository & Build Config

Replace this example with your actual internal Maven configuration:

- Nexus mirror: \`https://nexus.internal.example/repository/maven-public/\`
- Settings file: \`~/.m2/settings-corp.xml\`
- Common build command: \`mvn -s ~/.m2/settings-corp.xml test\`
`;

export function initStore(
  rootDir: string,
  options: { withExamples?: boolean } = {},
): { rootDir: string; created: string[] } {
  const created: string[] = [];
  const dirs = ["facts", "wiki", "raw", ".cache", ".trash"];
  fs.mkdirSync(rootDir, { recursive: true });

  for (const dir of dirs) {
    const abs = path.join(rootDir, dir);
    if (!fs.existsSync(abs)) {
      fs.mkdirSync(abs, { recursive: true });
      created.push(`${dir}/`);
    }
  }

  if (writeDefaultConfig(rootDir, false)) {
    created.push("config.json");
  }

  const logPath = path.join(rootDir, "log.md");
  if (!fs.existsSync(logPath)) {
    fs.writeFileSync(
      logPath,
      "# wiki-mem Audit Log\n\nAppend-only mutation history.\n\n",
      "utf8",
    );
    created.push("log.md");
  }

  if (options.withExamples) {
    const examplePath = path.join(rootDir, "facts", "maven.md");
    if (!fs.existsSync(examplePath)) {
      fs.writeFileSync(examplePath, EXAMPLE_MAVEN_FACT, "utf8");
      created.push("facts/maven.md");
    }
  }

  return { rootDir, created };
}
