#!/usr/bin/env node
import fs from "node:fs";
import { resolveWikiDir } from "./core/config.js";
import { WikiEngine } from "./core/engine.js";
import type { QueryKind } from "./core/types.js";
import { handleHook, isHarnessName, isHookEventName } from "./hooks/index.js";
import { WikiMcpServer } from "./mcp/server.js";

const VERSION = "0.1.0";

const HELP_TEXT = `wiki-mem v${VERSION} — Lean, auditable, anti-bloat cross-harness agent memory

Usage:
  wiki-mem init [--dir <path>] [--with-examples]
  wiki-mem index [--dir <path>] [--kind fact|wiki|all] [--rebuild] [--json]
  wiki-mem search <query> [--dir <path>] [--kind fact|wiki|all] [--limit <n>] [--json]
  wiki-mem lint [--dir <path>] [--fix-index] [--json]
  wiki-mem hook --harness <qoder|codex|antigravity> --event <session-start|post-tool-use> [--dir <path>]
  wiki-mem mcp [--source <harness>] [--dir <path>]
  wiki-mem --version | --help

Environment:
  WIKI_MEM_DIR     Override default wiki directory (~/.wiki-mem)
  WIKI_MEM_SOURCE  Default source label for MCP audit logs
`;

interface ParsedArgs {
  command?: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const VALUE_FLAGS = new Set(["dir", "kind", "limit", "harness", "event", "source"]);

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

function main(): void {
  const parsed = parseArgv(process.argv.slice(2));

  if (parsed.flags.version) {
    console.log(VERSION);
    return;
  }
  if (parsed.flags.help || !parsed.command) {
    console.log(HELP_TEXT);
    return;
  }

  const rootDir = resolveWikiDir(getStringFlag(parsed.flags, "dir"));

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
    const server = new WikiMcpServer(rootDir, source);
    server.startStdio();
    return;
  }

  const engine = new WikiEngine(rootDir);

  switch (parsed.command) {
    case "init": {
      const withExamples = parsed.flags["with-examples"] === true;
      const res = engine.init({ withExamples });
      if (parsed.flags.json === true) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`Initialized wiki-mem at: ${res.rootDir}`);
        if (res.created.length === 0) {
          console.log("All directories and core files already exist.");
        } else {
          console.log(`Created: ${res.created.join(", ")}`);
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
            `Rebuilt index (${res.docCount} docs, index.md ${res.indexChanged ? "updated" : "unchanged"}).`,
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
        console.log(`No documents found in ${rootDir}`);
      } else {
        for (const doc of docs) {
          console.log(`[${doc.kind}] ${doc.path} — ${doc.title}`);
          if (doc.summary) {
            console.log(`    ${doc.summary}`);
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
        console.log(`No matches for "${query}".`);
      } else {
        for (const r of results) {
          console.log(`[${r.kind}] ${r.path} (${r.title}) [score=${r.score}]`);
          if (r.snippet) {
            console.log(`    ${r.snippet}`);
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
        console.log(`wiki-mem lint (${report.rootDir})`);
        console.log(
          `Counts: facts=${report.counts.facts}/${report.limits.maxFacts}, wiki=${report.counts.wiki}/${report.limits.maxWiki}, raw=${report.counts.raw}`,
        );
        if (report.issues.length === 0) {
          console.log("OK: no issues found.");
        } else {
          for (const issue of report.issues) {
            const prefix = issue.severity.toUpperCase();
            console.log(`- [${prefix}] (${issue.code}) ${issue.message}`);
          }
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

try {
  main();
} catch (err) {
  console.error(`Error: ${(err as Error).message}`);
  process.exitCode = 1;
}
