import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  copyExecutable,
  createTimestampedBackup,
  PLUGIN_VERSION,
  resolveBinaryPath,
  resolveLogoSvg,
  resolveSkillContent,
  writeJsonFile,
  writeTextFile,
} from "./common.js";

export interface CodexInstallOptions {
  binaryPath?: string;
  repoRoot?: string;
  bundleDir?: string;
  bundleOnly?: boolean;
  homeDir?: string;
  wikiDir?: string;
}

export interface CodexInstallResult {
  harness: "codex";
  bundleDir?: string;
  installedBinaryPath?: string;
  skillPath?: string;
  hooksPath?: string;
  hooksChanged?: boolean;
  hooksBackupPath?: string | null;
  configTomlPath?: string;
  configTomlChanged?: boolean;
  configTomlBackupPath?: string | null;
  files: string[];
}

interface CodexHookHandler {
  type?: string;
  command?: string;
  timeout?: number;
  statusMessage?: string;
  [key: string]: unknown;
}

interface CodexHookGroup {
  matcher?: string;
  hooks?: CodexHookHandler[];
  [key: string]: unknown;
}

interface CodexHooksDoc {
  hooks?: Record<string, CodexHookGroup[]>;
  [key: string]: unknown;
}

const WIKI_MEM_HOOK_MARKER = "wiki-mem hook --harness codex";

function isWikiMemGroup(group: CodexHookGroup): boolean {
  if (!Array.isArray(group.hooks)) {
    return false;
  }
  return group.hooks.some(
    (h) =>
      typeof h?.command === "string" &&
      (h.command.includes(WIKI_MEM_HOOK_MARKER) ||
        (typeof h.statusMessage === "string" && h.statusMessage.startsWith("wiki-mem:"))),
  );
}

function shellQuote(arg: string): string {
  if (/^[a-zA-Z0-9_./:-]+$/.test(arg)) {
    return arg;
  }
  return `"${arg.replace(/(["\\$`])/g, "\\$1")}"`;
}

function buildCodexHookGroup(
  binaryPath: string,
  event: "session-start" | "post-tool-use",
): CodexHookGroup {
  return {
    hooks: [
      {
        type: "command",
        command: `${shellQuote(binaryPath)} hook --harness codex --event ${event}`,
        timeout: 3,
        statusMessage:
          event === "session-start"
            ? "wiki-mem: checking workspace facts"
            : "wiki-mem: checking error hints",
      },
    ],
  };
}

export function mergeCodexHooksJson(
  existingRaw: string | null,
  binaryPath: string,
): { content: string; changed: boolean } {
  let doc: CodexHooksDoc = {};
  if (existingRaw && existingRaw.trim().length > 0) {
    const parsed = JSON.parse(existingRaw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Existing Codex hooks.json is not a JSON object.");
    }
    doc = parsed as CodexHooksDoc;
  }

  if (!doc.hooks || typeof doc.hooks !== "object" || Array.isArray(doc.hooks)) {
    doc.hooks = {};
  }

  const upsertEvent = (
    eventKey: "SessionStart" | "PostToolUse",
    cliEvent: "session-start" | "post-tool-use",
  ): void => {
    const existingList = Array.isArray(doc.hooks![eventKey]) ? [...doc.hooks![eventKey]!] : [];
    const desired = buildCodexHookGroup(binaryPath, cliEvent);

    const existingIdx = existingList.findIndex(isWikiMemGroup);
    if (existingIdx >= 0) {
      // Replace existing wiki-mem entry in place, deduplicating any stray duplicates
      const filtered = existingList.filter((g, idx) => idx === existingIdx || !isWikiMemGroup(g));
      const newIdx = filtered.findIndex(isWikiMemGroup);
      filtered[newIdx] = desired;
      doc.hooks![eventKey] = filtered;
    } else {
      existingList.push(desired);
      doc.hooks![eventKey] = existingList;
    }
  };

  upsertEvent("SessionStart", "session-start");
  upsertEvent("PostToolUse", "post-tool-use");

  const nextContent = `${JSON.stringify(doc, null, 2)}\n`;
  const changed = existingRaw !== nextContent;
  return { content: nextContent, changed };
}

export function removeCodexHooksJson(existingRaw: string): { content: string; changed: boolean } {
  const parsed = JSON.parse(existingRaw) as CodexHooksDoc;
  if (!parsed.hooks || typeof parsed.hooks !== "object") {
    return { content: existingRaw, changed: false };
  }
  for (const key of ["SessionStart", "PostToolUse"] as const) {
    const arr = parsed.hooks[key];
    if (Array.isArray(arr)) {
      parsed.hooks[key] = arr.filter((g) => !isWikiMemGroup(g));
    }
  }
  const nextContent = `${JSON.stringify(parsed, null, 2)}\n`;
  return { content: nextContent, changed: nextContent !== existingRaw };
}

function escapeTomlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function mergeCodexMcpToml(
  existingRaw: string,
  binaryPath: string,
): { content: string; changed: boolean } {
  const blockLines = [
    "[mcp_servers.wiki_mem]",
    `command = ${escapeTomlString(binaryPath)}`,
    'args = ["mcp", "--source", "codex"]',
    "startup_timeout_sec = 15",
  ];
  const desiredBlock = blockLines.join("\n");

  const normalized = existingRaw.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const headerRe = /^\s*\[mcp_servers\.(?:wiki_mem|"wiki-mem")\]\s*$/;
  const anyTableRe = /^\s*\[[^\]]+\]\s*$/;

  const startIdx = lines.findIndex((line) => headerRe.test(line));
  let nextContent: string;

  if (startIdx >= 0) {
    let endIdx = lines.length;
    for (let i = startIdx + 1; i < lines.length; i += 1) {
      if (anyTableRe.test(lines[i]!)) {
        endIdx = i;
        break;
      }
    }
    // Preserve trailing blank line separator before next table
    const trailingBlank = endIdx < lines.length ? [""] : [];
    const before = lines.slice(0, startIdx);
    const after = lines.slice(endIdx);
    nextContent = [...before, ...blockLines, ...trailingBlank, ...after]
      .join("\n")
      .replace(/\n*$/, "\n");
  } else {
    const trimmedEnd = normalized.replace(/\n+$/, "");
    nextContent = trimmedEnd.length > 0 ? `${trimmedEnd}\n\n${desiredBlock}\n` : `${desiredBlock}\n`;
  }

  return {
    content: nextContent,
    changed: nextContent !== normalized,
  };
}

export function generateCodexBundle(
  targetDir: string,
  options: { binaryPath: string; skillContent: string; logoSvg?: string; version?: string },
): string[] {
  const version = options.version ?? PLUGIN_VERSION;

  const pluginJson = {
    name: "wiki-mem",
    version,
    description:
      "The local-first, anti-bloat memory layer for coding agents — Markdown Fact Cards, curated Wiki Pages, and <20ms deterministic hooks.",
    skills: "./skills/",
    interface: {
      displayName: "WikiMem",
      shortDescription: "Local-first Markdown Fact Cards & curated Wiki Pages",
      category: "Productivity",
    },
  };

  const mcpJson = {
    mcpServers: {
      "wiki-mem": {
        command: "./bin/wiki-mem",
        args: ["mcp", "--source", "codex"],
      },
    },
  };

  writeJsonFile(path.join(targetDir, ".codex-plugin", "plugin.json"), pluginJson);
  writeJsonFile(path.join(targetDir, "mcp.json"), mcpJson);
  writeTextFile(path.join(targetDir, "assets", "logo.svg"), options.logoSvg ?? resolveLogoSvg());
  copyExecutable(options.binaryPath, path.join(targetDir, "bin", "wiki-mem"));
  writeTextFile(path.join(targetDir, "skills", "wiki-mem", "SKILL.md"), options.skillContent);

  return [
    ".codex-plugin/plugin.json",
    "mcp.json",
    "assets/logo.svg",
    "bin/wiki-mem",
    "skills/wiki-mem/SKILL.md",
  ];
}

export function installCodex(options: CodexInstallOptions = {}): CodexInstallResult {
  const binaryPath = resolveBinaryPath(options.binaryPath, options.repoRoot);
  const skillContent = resolveSkillContent(options.repoRoot);
  const logoSvg = resolveLogoSvg(options.repoRoot);
  const homeDir = options.homeDir ?? os.homedir();
  const wikiDir = options.wikiDir ?? path.join(homeDir, ".wiki-mem");

  let files: string[] = [];
  if (options.bundleDir) {
    files = generateCodexBundle(options.bundleDir, { binaryPath, skillContent, logoSvg });
  }

  if (options.bundleOnly) {
    return {
      harness: "codex",
      bundleDir: options.bundleDir,
      files,
    };
  }

  // Copy stable binary into ~/.wiki-mem/bin/wiki-mem for Codex hooks & MCP
  const installedBinaryPath = path.join(wikiDir, "bin", "wiki-mem");
  copyExecutable(binaryPath, installedBinaryPath);

  // Install shared SKILL.md into ~/.codex/skills/wiki-mem/SKILL.md
  const codexDir = path.join(homeDir, ".codex");
  const skillPath = path.join(codexDir, "skills", "wiki-mem", "SKILL.md");
  writeTextFile(skillPath, skillContent);

  // Idempotently merge ~/.codex/hooks.json with timestamped backup
  const hooksPath = path.join(codexDir, "hooks.json");
  const existingHooks = fs.existsSync(hooksPath) ? fs.readFileSync(hooksPath, "utf8") : null;
  const hooksMerged = mergeCodexHooksJson(existingHooks, installedBinaryPath);
  let hooksBackupPath: string | null = null;
  if (hooksMerged.changed) {
    hooksBackupPath = createTimestampedBackup(hooksPath);
    writeTextFile(hooksPath, hooksMerged.content);
  }

  // Idempotently merge [mcp_servers.wiki_mem] into ~/.codex/config.toml with backup
  const configTomlPath = path.join(codexDir, "config.toml");
  const existingToml = fs.existsSync(configTomlPath)
    ? fs.readFileSync(configTomlPath, "utf8")
    : "";
  const tomlMerged = mergeCodexMcpToml(existingToml, installedBinaryPath);
  let configTomlBackupPath: string | null = null;
  if (tomlMerged.changed) {
    configTomlBackupPath = createTimestampedBackup(configTomlPath);
    writeTextFile(configTomlPath, tomlMerged.content);
  }

  return {
    harness: "codex",
    bundleDir: options.bundleDir,
    installedBinaryPath,
    skillPath,
    hooksPath,
    hooksChanged: hooksMerged.changed,
    hooksBackupPath,
    configTomlPath,
    configTomlChanged: tomlMerged.changed,
    configTomlBackupPath,
    files,
  };
}
