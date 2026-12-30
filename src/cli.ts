#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { loadConfig, resolveWikiDir } from "./core/config.js";
import { WikiEngine } from "./core/engine.js";
import type { QueryKind } from "./core/types.js";
import { handleHook, isHarnessName, isHookEventName } from "./hooks/index.js";
import { installAntigravity } from "./installer/antigravity.js";
import { installCodebuddy } from "./installer/codebuddy.js";
import { installCodex } from "./installer/codex.js";
import { runDoctor } from "./installer/doctor.js";
import { installQoder } from "./installer/qoder.js";
import { WikiMcpServer } from "./mcp/server.js";
import { runTuiConsole } from "./tui/console.js";

const VERSION = "0.2.1";

const HELP_TEXT = `WikiMem (wiki-mem) v${VERSION}
The local-first, anti-bloat memory layer for coding agents.

Usage:
  wiki-mem [ui|tui|console] [--dir <path>] [--bin <path>]   (opens interactive TUI in TTY)
  wiki-mem status [--dir <path>] [--json]
  wiki-mem init [--dir <path>] [--with-examples] [--json]
  wiki-mem index [--dir <path>] [--kind fact|wiki|all] [--rebuild] [--json]
  wiki-mem search <query> [--dir <path>] [--kind fact|wiki|all] [--limit <n>] [--json]
  wiki-mem lint [--dir <path>] [--fix-index] [--json]
  wiki-mem install <antigravity|qoder|codex|codebuddy|workbuddy|all> [--bin <path>] [--bundle-only] [--dir <path>] [--json]
  wiki-mem doctor [--dir <path>] [--json]
  wiki-mem mcp [--source <harness>] [--ui | --no-ui] [--dir <path>]
  wiki-mem hook --harness <qoder|codex|antigravity|codebuddy|workbuddy> --event <session-start|post-tool-use> [--dir <path>]
  wiki-mem --version | --help

Environment:
  WIKI_MEM_DIR     Override Vault path (default: ~/.wiki-mem)
  WIKI_MEM_SOURCE  Default source label recorded in log.md for MCP writes
`;

interface ParsedArgs {
  command?: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const VALUE_FLAGS = new Set(["dir", "kind", "limit", "harness", "event", "source", "bin"]);

function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      if (eqIdx !== -1) {
        flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      } else {
        const key = arg.slice(2);
        if (VALUE_FLAGS.has(key) && i + 1 < argv.length) {
          flags[key] = argv[i + 1]!;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === "-h") {
      flags.help = true;
    } else if (arg === "-v") {
      flags.version = true;
    } else {
      positionals.push(arg);
    }
  }

  const [command, ...rest] = positionals;
  return { command, positionals: rest, flags };
}

function getStringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === "string" ? val : undefined;
}

function parseKindFlag(raw?: string): QueryKind {
  if (!raw || raw === "all") {
    return "all";
  }
  if (raw === "fact" || raw === "wiki") {
    return raw;
  }
  throw new Error(`Invalid --kind '${raw}'. Expected one of: fact, wiki, all.`);
}

function readStdinSync(): string {
  if (process.stdin.isTTY) {
    return "";
  }
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function statusGlyph(status: "ok" | "warn" | "error"): string {
  if (status === "ok") {
    return "✓";
  }
  if (status === "warn") {
    return "!";
  }
  return "×";
}

function readLastAuditEntry(rootDir: string): string | null {
  const logPath = path.join(rootDir, "log.md");
  if (!fs.existsSync(logPath)) {
    return null;
  }
  const lines = fs
    .readFileSync(logPath, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("["));
  return lines.length > 0 ? lines[lines.length - 1]! : null;
}

function renderCapacityBar(current: number, limit: number, width = 12): string {
  const ratio = limit > 0 ? Math.min(1, current / limit) : 0;
  const filled = Math.round(ratio * width);
  return `[${"#".repeat(filled)}${".".repeat(width - filled)}]`;
}

async function main(): Promise<void> {
  const parsed = parseArgv(process.argv.slice(2));

  if (parsed.flags.version) {
    console.log(VERSION);
    return;
  }
  if (parsed.flags.help) {
    console.log(HELP_TEXT);
    return;
  }

  const rootDir = resolveWikiDir(getStringFlag(parsed.flags, "dir"));
  const isInteractiveTty = Boolean(process.stdin.isTTY && process.stdout.isTTY);

  if (!parsed.command) {
    if (isInteractiveTty) {
      await runTuiConsole({
        version: VERSION,
        rootDir,
        binaryPath: getStringFlag(parsed.flags, "bin"),
        repoRoot: process.cwd(),
      });
      return;
    }
    console.log(HELP_TEXT);
    return;
  }

  if (parsed.command === "ui" || parsed.command === "tui" || parsed.command === "console") {
    if (!isInteractiveTty) {
      console.error(
        "Interactive TUI console requires a TTY terminal. Use 'wiki-mem status', 'wiki-mem doctor', or 'wiki-mem install <harness>' in non-interactive shells.",
      );
      process.exitCode = 1;
      return;
    }
    await runTuiConsole({
      version: VERSION,
      rootDir,
      binaryPath: getStringFlag(parsed.flags, "bin"),
      repoRoot: process.cwd(),
    });
    return;
  }

  if (parsed.command === "hook") {
    const harness = getStringFlag(parsed.flags, "harness") ?? "";
    const event = getStringFlag(parsed.flags, "event") ?? "";
    if (!isHarnessName(harness) || !isHookEventName(event)) {
      // Fail-open for hook invocations
      process.stdout.write("{}\n");
      return;
    }
    const stdin = readStdinSync();
    const out = handleHook(harness, event, stdin, rootDir);
    process.stdout.write(`${out}\n`);
    return;
  }

  if (parsed.command === "mcp") {
    const source =
      getStringFlag(parsed.flags, "source") ?? process.env.WIKI_MEM_SOURCE ?? "mcp";
    const enableUi =
      parsed.flags["no-ui"] === true
        ? false
        : parsed.flags.ui === true
          ? true
          : undefined;
    const server = new WikiMcpServer(rootDir, source, { enableUi });
    server.startStdio();
    return;
  }

  const engine = new WikiEngine(rootDir);

  switch (parsed.command) {
    case "status": {
      const initialized = fs.existsSync(rootDir);
      const config = loadConfig(rootDir);
      const lint = initialized ? engine.lint() : null;
      const doctor = runDoctor({ rootDir });
      const ftsReady = fs.existsSync(engine.fts.getDbPath());
      const lastAudit = readLastAuditEntry(rootDir);
      const harnessChecks = doctor.checks.filter((c) => c.component !== "store");

      const payload = {
        version: VERSION,
        vault: rootDir,
        initialized,
        recallMode: config.recallMode,
        counts: lint?.counts ?? { facts: 0, wiki: 0, raw: 0 },
        limits: lint?.limits ?? { maxFacts: 20, maxWiki: 60, maxLinesPerDoc: 120, staleDays: 90 },
        ftsCacheReady: ftsReady,
        lintIssues: lint?.issues.length ?? 0,
        lastAudit,
        harnesses: harnessChecks,
      };

      if (parsed.flags.json === true) {
        console.log(JSON.stringify(payload, null, 2));
      } else {
        console.log(`WikiMem v${VERSION} — Local-First Agent Memory`);
        console.log(`Vault      ${rootDir} ${initialized ? "✓" : "! (not initialized — run 'wiki-mem init')"}`);
        if (lint) {
          console.log(
            `Facts      ${renderCapacityBar(lint.counts.facts, lint.limits.maxFacts)} ${lint.counts.facts}/${lint.limits.maxFacts}`,
          );
          console.log(
            `Wiki       ${renderCapacityBar(lint.counts.wiki, lint.limits.maxWiki)} ${lint.counts.wiki}/${lint.limits.maxWiki}  (Raw: ${lint.counts.raw})`,
          );
          console.log(
            `Recall     ${config.recallMode} (maxTopicHintChars=${config.maxTopicHintChars}) · FTS5 ${ftsReady ? "✓ ready" : "! cold"} · Lint issues: ${lint.issues.length}`,
          );
        }
        const harnessSummary = harnessChecks
          .map((c) => `${c.component} ${statusGlyph(c.status)}`)
          .join("   ");
        console.log(`Harnesses  ${harnessSummary}`);
        if (lastAudit) {
          console.log(`Last Log   ${lastAudit}`);
        }
      }
      return;
    }

    case "init": {
      const withExamples = parsed.flags["with-examples"] === true;
      const res = engine.init({ withExamples });
      if (parsed.flags.json === true) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`✓ WikiMem Vault ready: ${res.rootDir}`);
        if (res.created.length === 0) {
          console.log("  All Vault directories and core files already exist.");
        } else {
          console.log(`  Created: ${res.created.join(", ")}`);
        }
      }
      return;
    }

    case "index": {
      const kind = parseKindFlag(getStringFlag(parsed.flags, "kind"));
      if (parsed.flags.rebuild === true) {
        const res = engine.rebuildIndex("cli");
        if (parsed.flags.json === true) {
          console.log(JSON.stringify(res, null, 2));
        } else {
          console.log(
            `✓ Vault index rebuilt (${res.docCount} docs, index.md ${res.indexChanged ? "updated" : "unchanged"}).`,
          );
        }
        return;
      }

      const docs = engine.list(kind).map((d) => ({
        id: d.id,
        kind: d.kind,
        path: d.path,
        title: d.title,
        summary: d.summary,
        tags: d.tags,
      }));
      if (parsed.flags.json === true) {
        console.log(JSON.stringify(docs, null, 2));
      } else if (docs.length === 0) {
        console.log(`Vault Index (${rootDir}) — empty. Add Fact Cards to facts/ or Wiki Pages to wiki/.`);
      } else {
        console.log(`Vault Index (${docs.length} entries)`);
        for (const doc of docs) {
          const badge = doc.kind === "fact" ? "FACT" : "WIKI";
          console.log(`  [${badge}] ${doc.path} — ${doc.title}`);
          if (doc.summary) {
            console.log(`         ${doc.summary}`);
          }
        }
      }
      return;
    }

    case "search": {
      const query = parsed.positionals.join(" ").trim();
      if (!query) {
        console.error("Usage: wiki-mem search <query> [--kind fact|wiki|all] [--limit N] [--json]");
        process.exitCode = 1;
        return;
      }
      const kind = parseKindFlag(getStringFlag(parsed.flags, "kind"));
      const rawLimit = getStringFlag(parsed.flags, "limit");
      const limit = rawLimit ? Number(rawLimit) : 10;
      const results = engine.search(query, kind, Number.isFinite(limit) ? limit : 10);

      if (parsed.flags.json === true) {
        console.log(JSON.stringify(results, null, 2));
      } else if (results.length === 0) {
        console.log(`No matches in Vault for "${query}".`);
      } else {
        console.log(`Search "${query}" (${results.length} matches)`);
        for (const r of results) {
          const badge = r.kind === "fact" ? "FACT" : "WIKI";
          const staleBadge = r.stale ? " [STALE]" : "";
          console.log(`  [${badge}]${staleBadge} ${r.path} — ${r.title} (score=${r.score})`);
          if (r.invalidate_when) {
            console.log(`         invalidate_when: ${r.invalidate_when}`);
          }
          if (r.snippet) {
            console.log(`         ${r.snippet}`);
          }
        }
      }
      return;
    }

    case "lint": {
      const fixIndex = parsed.flags["fix-index"] === true;
      const report = engine.lint({ fixIndex });
      if (parsed.flags.json === true) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`WikiMem Lint (${report.rootDir})`);
        console.log(
          `  Facts ${report.counts.facts}/${report.limits.maxFacts} · Wiki ${report.counts.wiki}/${report.limits.maxWiki} · Raw ${report.counts.raw}`,
        );
        if (report.issues.length === 0) {
          console.log("  ✓ Vault is healthy — no issues found.");
        } else {
          for (const issue of report.issues) {
            const glyph =
              issue.severity === "error" ? "×" : issue.severity === "warn" ? "!" : "·";
            console.log(`  ${glyph} [${issue.code}] ${issue.message}`);
          }
        }
      }
      if (!report.ok) {
        process.exitCode = 1;
      }
      return;
    }

    case "install": {
      const target = parsed.positionals[0] ?? "all";
      const validTargets = ["antigravity", "qoder", "codex", "codebuddy", "workbuddy", "all"];
      if (!validTargets.includes(target)) {
        console.error(
          `Invalid install target '${target}'. Expected: antigravity, qoder, codex, codebuddy, workbuddy, or all.`,
        );
        process.exitCode = 1;
        return;
      }
      const binaryPath = getStringFlag(parsed.flags, "bin");
      const bundleOnly = parsed.flags["bundle-only"] === true;
      const repoRoot = process.cwd();
      const targets =
        target === "all"
          ? (["antigravity", "qoder", "codex", "codebuddy"] as const)
          : ([target] as const);

      // Ensure wiki store exists on real install (empty clean structure, no fake facts)
      if (!bundleOnly) {
        engine.init({ source: "installer" });
      }

      const results: unknown[] = [];
      for (const t of targets) {
        if (t === "antigravity") {
          results.push(
            installAntigravity({
              binaryPath,
              repoRoot,
              bundleDir: bundleOnly
                ? path.join(repoRoot, "dist", "plugins", "antigravity")
                : undefined,
              bundleOnly,
            }),
          );
        } else if (t === "qoder") {
          try {
            results.push(
              installQoder({
                binaryPath,
                repoRoot,
                bundleDir: bundleOnly
                  ? path.join(repoRoot, "dist", "plugins", "qoder")
                  : undefined,
                bundleOnly,
                wikiDir: rootDir,
              }),
            );
          } catch (err) {
            // In `install all`, gracefully skip Qoder if its CLI isn't present on this machine
            if (target === "all") {
              results.push({
                harness: "qoder",
                skipped: true,
                reason: (err as Error).message,
              });
            } else {
              throw err;
            }
          }
        } else if (t === "codex") {
          results.push(
            installCodex({
              binaryPath,
              repoRoot,
              bundleDir: bundleOnly ? path.join(repoRoot, "dist", "plugins", "codex") : undefined,
              bundleOnly,
              wikiDir: rootDir,
            }),
          );
        } else if (t === "codebuddy" || t === "workbuddy") {
          results.push(
            installCodebuddy({
              binaryPath,
              repoRoot,
              bundleDir: bundleOnly
                ? path.join(repoRoot, "dist", "plugins", "codebuddy")
                : undefined,
              bundleOnly,
              wikiDir: rootDir,
              variant: t === "workbuddy" ? "workbuddy" : "auto",
            }),
          );
        }
      }

      if (parsed.flags.json === true) {
        console.log(JSON.stringify(results, null, 2));
      } else {
        for (const r of results as Array<Record<string, unknown>>) {
          if (r.skipped === true) {
            console.log(`[${String(r.harness)}] skipped (${String(r.reason ?? "unavailable")})`);
            continue;
          }
          console.log(`[${String(r.harness)}] bundle=${String(r.bundleDir ?? "-")}`);
          if (r.installedDir) {
            console.log(`  installed: ${String(r.installedDir)}`);
          }
          if (r.installed === true) {
            console.log(`  qoder installed: ok`);
          }
          if (r.hooksPath) {
            if (r.mode === "native-plugin") {
              console.log(
                `  codex plugin: ${String(r.pluginSelector)} (marketplace=${String(r.marketplaceDir)})`,
              );
            }
            console.log(
              `  codex hooks:  ${String(r.hooksPath)} (changed=${String(r.hooksChanged)}, backup=${String(r.hooksBackupPath ?? "none")})`,
            );
            if (r.mode === "native-plugin") {
              const cleaned = r.legacyCleaned as
                | { removedStandaloneMcp?: boolean; removedStandaloneSkill?: boolean }
                | undefined;
              if (cleaned?.removedStandaloneMcp || cleaned?.removedStandaloneSkill) {
                console.log(
                  `  codex clean:  removed legacy standalone mcp=${String(cleaned.removedStandaloneMcp)}, skill=${String(cleaned.removedStandaloneSkill)}`,
                );
              }
            } else {
              console.log(
                `  codex mcp:    ${String(r.configTomlPath)} (changed=${String(r.configTomlChanged)}, backup=${String(r.configTomlBackupPath ?? "none")})`,
              );
              console.log(`  codex skill:  ${String(r.skillPath)}`);
            }
          }
          if (Array.isArray(r.targets)) {
            for (const tgt of r.targets as Array<Record<string, unknown>>) {
              const v = String(tgt.variant);
              console.log(
                `  ${v} mcp:      ${String(tgt.mcpPath)} (changed=${String(tgt.mcpChanged)}, backup=${String(tgt.mcpBackupPath ?? "none")})`,
              );
              console.log(
                `  ${v} hooks:    ${String(tgt.settingsPath)} (changed=${String(tgt.settingsChanged)}, backup=${String(tgt.settingsBackupPath ?? "none")})`,
              );
              console.log(`  ${v} skill:    ${String(tgt.skillPath)}`);
            }
          }
        }
      }
      return;
    }

    case "doctor": {
      const report = runDoctor({ rootDir });
      if (parsed.flags.json === true) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`WikiMem Doctor (${report.rootDir})`);
        for (const check of report.checks) {
          console.log(`  ${statusGlyph(check.status)} ${check.component.padEnd(12)} ${check.detail}`);
        }
      }
      if (!report.ok) {
        process.exitCode = 1;
      }
      return;
    }

    default: {
      console.error(`Unknown command: ${parsed.command}\n`);
      console.error(HELP_TEXT);
      process.exitCode = 1;
    }
  }
}

main().catch((err) => {
  console.error(`Error: ${(err as Error).message}`);
  process.exitCode = 1;
});
