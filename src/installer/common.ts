import fs from "node:fs";
import path from "node:path";

export const PLUGIN_VERSION = "0.1.0";

export const DEFAULT_SKILL_MD = `---
name: wiki-mem
description: Use the local wiki-mem Markdown knowledge base (~/.wiki-mem/) for deterministic environment facts (internal Maven/npm/Docker registries, proxies, test endpoints) and verified cross-project lessons. Trigger when looking up environment config or cross-project pitfalls, when the user asks to record/update/forget memory, or when linting/pruning the memory wiki. Do NOT use for temporary session handoffs (use the handoff skill) or routine single-repo coding.
---

# wiki-mem Discipline

\`wiki-mem\` is a lean, auditable, local-first Markdown memory store (\`~/.wiki-mem/\`) shared across harnesses via 5 deterministic MCP tools: \`mem_index\`, \`mem_search\`, \`mem_get\`, \`mem_upsert\`, and \`mem_delete\`.

## 1. Strict Boundaries (Anti-Bloat)

| Content | Destination |
| :--- | :--- |
| Deterministic local environment facts (internal Maven/npm/Docker mirrors, proxies, cert paths, test hosts) | \`wiki-mem\` -> \`facts/*.md\` (with \`triggers\`) |
| Verified, non-obvious cross-project pitfalls (passes the 2-times rule, with \`invalidate_when\`) | \`wiki-mem\` -> \`wiki/*.md\` |
| Repo-specific build/architecture conventions | That repo's \`AGENTS.md\` (NOT \`wiki-mem\`) |
| Temporary task state for switching harnesses mid-task | Separate \`handoff\` skill (NEVER store in \`wiki-mem\`) |

## 2. Query Discipline (Progressive Disclosure)

- When a \`SessionStart\` or \`PostToolUse\` hook points to a specific file (e.g. \`facts/maven.md\`), call \`mem_get\` on that exact path only if the current task actually needs it.
- When troubleshooting environment issues, internal registries, or cross-project quirks, call \`mem_index\` or \`mem_search\` first, then \`mem_get\` only the 1-2 relevant pages.
- Do **not** search \`wiki/\` during routine coding, greenfield design, or creative brainstorming.

## 3. Ingest Discipline (Merge Over Fragment)

- Only call \`mem_upsert\` when the user explicitly asks to remember/update something, or approves recording a verified cross-project pitfall (2-times rule).
- Always call \`mem_index\` or \`mem_search\` before writing and prefer updating an existing page over creating fragments.
- Require \`meta.triggers\` on \`facts/*.md\`, \`meta.invalidate_when\` on \`wiki/*.md\`, and keep pages <= 120 lines.

## 4. Lint & Pruning Discipline

- When asked to clean or audit memory, review \`wiki-mem lint\` and \`mem_index\`, propose a concrete delete/merge list, and execute \`mem_upsert\` / \`mem_delete\` only after user approval.
`;

export const DEFAULT_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128" fill="none">
  <rect x="12" y="12" width="104" height="104" rx="24" fill="#0F172A"/>
  <rect x="13" y="13" width="102" height="102" rx="23" stroke="#334155" stroke-width="2"/>
  <rect x="34" y="29" width="60" height="66" rx="10" fill="#1E293B" stroke="#475569" stroke-width="2.5"/>
  <path d="M28 45C28 39.4772 32.4772 35 38 35H58L65 42H90C95.5228 42 100 46.4772 100 52V89C100 94.5228 95.5228 99 90 99H38C32.4772 99 28 94.5228 28 89V45Z" fill="#F8FAFC"/>
  <rect x="36" y="42" width="18" height="5" rx="2.5" fill="#10B981"/>
  <rect x="38" y="57" width="38" height="5" rx="2.5" fill="#0F172A"/>
  <rect x="38" y="68" width="50" height="4.5" rx="2.25" fill="#64748B"/>
  <rect x="38" y="79" width="32" height="4.5" rx="2.25" fill="#94A3B8"/>
  <circle cx="84" cy="81" r="6" fill="#10B981"/>
  <circle cx="84" cy="81" r="2.2" fill="#F8FAFC"/>
</svg>
`;

export function resolveLogoSvg(repoRoot?: string): string {
  const candidates: string[] = [];
  if (repoRoot) {
    candidates.push(path.join(repoRoot, "shared", "assets", "logo.svg"));
  }
  candidates.push(path.resolve(process.cwd(), "shared", "assets", "logo.svg"));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, "utf8");
    }
  }
  return DEFAULT_LOGO_SVG;
}

export function resolveSkillContent(repoRoot?: string): string {
  const candidates: string[] = [];
  if (repoRoot) {
    candidates.push(path.join(repoRoot, "shared", "skills", "wiki-mem", "SKILL.md"));
  }
  candidates.push(path.resolve(process.cwd(), "shared", "skills", "wiki-mem", "SKILL.md"));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, "utf8");
    }
  }
  return DEFAULT_SKILL_MD;
}

export function resolveBinaryPath(explicitBin?: string, repoRoot?: string): string {
  if (explicitBin) {
    const resolved = path.resolve(explicitBin);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Specified binary does not exist: ${resolved}`);
    }
    return resolved;
  }

  const candidates: string[] = [];
  if (repoRoot) {
    candidates.push(path.join(repoRoot, "dist", "wiki-mem"));
  }
  candidates.push(path.resolve(process.cwd(), "dist", "wiki-mem"));

  // If invoked via compiled standalone binary, process.execPath itself is wiki-mem
  const execBase = path.basename(process.execPath).toLowerCase();
  if (execBase === "wiki-mem" || execBase === "wiki-mem.exe") {
    candidates.push(process.execPath);
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }

  throw new Error(
    "Compiled 'dist/wiki-mem' binary not found. Run 'bun run build' first or pass --bin <path>.",
  );
}

export function copyExecutable(src: string, dest: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const realSrc = fs.realpathSync(src);
  const realDestDir = fs.realpathSync(path.dirname(dest));
  const resolvedDest = path.join(realDestDir, path.basename(dest));
  if (realSrc !== resolvedDest) {
    fs.copyFileSync(src, dest);
  }
  fs.chmodSync(dest, 0o755);
}

export function writeJsonFile(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export function writeTextFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

export function createTimestampedBackup(filePath: string): string | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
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
  const backupPath = `${filePath}.bak-wiki-mem-${stamp}`;
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}
