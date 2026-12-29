import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  binaryFilename,
  copyExecutable,
  createTimestampedBackup,
  isWindowsPlatform,
  PLUGIN_VERSION,
  quoteCommandArg,
  resolveBinaryPath,
  resolveLogoSvg,
  resolveSkillContent,
  writeJsonFile,
  writeTextFile,
} from "./common.js";

export const CODEX_MARKETPLACE_NAME = "wiki-mem-local";
export const CODEX_PLUGIN_SELECTOR = `wiki-mem@${CODEX_MARKETPLACE_NAME}`;

export interface CodexInstallOptions {
  binaryPath?: string;
  repoRoot?: string;
  bundleDir?: string;
  bundleOnly?: boolean;
  homeDir?: string;
  wikiDir?: string;
  codexBin?: string;
  platform?: NodeJS.Platform;
}

export interface CodexInstallResult {
  harness: "codex";
  mode?: "native-plugin" | "legacy-standalone";
  bundleDir?: string;
  marketplaceDir?: string;
  pluginSelector?: string;
  installedBinaryPath?: string;
  skillPath?: string;
  hooksPath?: string;
  hooksChanged?: boolean;
  hooksBackupPath?: string | null;
  configTomlPath?: string;
  configTomlChanged?: boolean;
  configTomlBackupPath?: string | null;
  legacyCleaned?: {
    removedStandaloneMcp: boolean;
    removedStandaloneSkill: boolean;
  };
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

const WIKI_MEM_HOOK_MARKER_RE = /wiki-mem(?:\.exe)?["']?\s+hook\s+--harness\s+codex/i;

function isWikiMemGroup(group: CodexHookGroup): boolean {
  if (!Array.isArray(group.hooks)) {
    return false;
  }
  return group.hooks.some(
    (h) =>
      typeof h?.command === "string" &&
      (WIKI_MEM_HOOK_MARKER_RE.test(h.command) ||
        (typeof h.statusMessage === "string" && h.statusMessage.startsWith("wiki-mem:"))),
  );
}

function buildCodexHookGroup(
  binaryPath: string,
  event: "session-start" | "post-tool-use",
  platform: NodeJS.Platform = process.platform,
): CodexHookGroup {
  return {
    hooks: [
      {
        type: "command",
        command: `${quoteCommandArg(binaryPath, platform)} hook --harness codex --event ${event}`,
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
  platform: NodeJS.Platform = process.platform,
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
    const desired = buildCodexHookGroup(binaryPath, cliEvent, platform);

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

export function removeCodexMcpToml(existingRaw: string): { content: string; changed: boolean } {
  const normalized = existingRaw.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const headerRe = /^\s*\[mcp_servers\.(?:wiki_mem|"wiki-mem")\]\s*$/;
  const anyTableRe = /^\s*\[[^\]]+\]\s*$/;

  const startIdx = lines.findIndex((line) => headerRe.test(line));
  if (startIdx < 0) {
    return { content: existingRaw, changed: false };
  }

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (anyTableRe.test(lines[i]!)) {
      endIdx = i;
      break;
    }
  }

  const before = lines.slice(0, startIdx);
  while (before.length > 0 && before[before.length - 1]!.trim() === "") {
    before.pop();
  }
  const after = lines.slice(endIdx);
  while (after.length > 0 && after[0]!.trim() === "") {
    after.shift();
  }

  let nextContent: string;
  if (before.length === 0 && after.length === 0) {
    nextContent = "";
  } else if (before.length === 0) {
    nextContent = `${after.join("\n").replace(/\n*$/, "")}\n`;
  } else if (after.length === 0) {
    nextContent = `${before.join("\n").replace(/\n*$/, "")}\n`;
  } else {
    nextContent = `${before.join("\n")}\n\n${after.join("\n").replace(/\n*$/, "")}\n`;
  }

  return {
    content: nextContent,
    changed: nextContent !== normalized,
  };
}

export function generateCodexBundle(
  targetDir: string,
  options: {
    binaryPath: string;
    mcpCommandPath?: string;
    skillContent: string;
    logoSvg?: string;
    version?: string;
    platform?: NodeJS.Platform;
  },
): string[] {
  const version = options.version ?? PLUGIN_VERSION;
  const platform = options.platform ?? process.platform;
  const binName = binaryFilename(platform);
  const defaultMcpCommand = isWindowsPlatform(platform) ? ".\\bin\\wiki-mem.exe" : "./bin/wiki-mem";
  const mcpCommand = options.mcpCommandPath ?? defaultMcpCommand;

  const pluginJson = {
    name: "wiki-mem",
    version,
    description:
      "The local-first, anti-bloat memory layer for coding agents — Markdown Fact Cards, curated Wiki Pages, and <20ms deterministic hooks.",
    author: {
      name: "WikiMem",
    },
    skills: "./skills/",
    mcpServers: "./.mcp.json",
    interface: {
      displayName: "WikiMem",
      shortDescription: "Local-first Markdown Fact Cards & curated Wiki Pages",
      longDescription:
        "The local-first, anti-bloat memory layer for coding agents — deterministic Fact Cards, curated cross-project Wiki Pages, interactive Vault UI, and <20ms hooks.",
      developerName: "WikiMem",
      category: "Productivity",
      capabilities: ["Read", "Write"],
      defaultPrompt: [
        "浏览我的 WikiMem 记忆库目录（Fact Cards 与 Wiki Pages）",
        "打开 WikiMem Vault 面板查看或整理记忆",
        "对 WikiMem 记忆库做一次体检（Lint），列出过期、超长或可合并的页面",
      ],
      brandColor: "#188038",
      composerIcon: "./assets/logo.svg",
      logo: "./assets/logo.svg",
    },
  };

  const mcpJson = {
    mcpServers: {
      wiki_mem: {
        command: mcpCommand,
        args: ["mcp", "--source", "codex"],
        startup_timeout_sec: 15,
      },
    },
  };

  writeJsonFile(path.join(targetDir, ".codex-plugin", "plugin.json"), pluginJson);
  writeJsonFile(path.join(targetDir, ".mcp.json"), mcpJson);
  writeTextFile(path.join(targetDir, "assets", "logo.svg"), options.logoSvg ?? resolveLogoSvg());
  copyExecutable(options.binaryPath, path.join(targetDir, "bin", binName), platform);
  writeTextFile(path.join(targetDir, "skills", "wiki-mem", "SKILL.md"), options.skillContent);

  return [
    ".codex-plugin/plugin.json",
    ".mcp.json",
    "assets/logo.svg",
    `bin/${binName}`,
    "skills/wiki-mem/SKILL.md",
  ];
}

export function generateCodexMarketplace(
  marketplaceDir: string,
  options: {
    binaryPath: string;
    mcpCommandPath: string;
    skillContent: string;
    logoSvg?: string;
    version?: string;
    platform?: NodeJS.Platform;
  },
): string[] {
  const marketplaceJson = {
    name: CODEX_MARKETPLACE_NAME,
    interface: {
      displayName: "WikiMem Local",
    },
    plugins: [
      {
        name: "wiki-mem",
        source: {
          source: "local",
          path: "./plugins/wiki-mem",
        },
        policy: {
          installation: "AVAILABLE",
          authentication: "ON_INSTALL",
        },
        category: "Productivity",
      },
    ],
  };

  writeJsonFile(
    path.join(marketplaceDir, ".agents", "plugins", "marketplace.json"),
    marketplaceJson,
  );
  const pluginFiles = generateCodexBundle(path.join(marketplaceDir, "plugins", "wiki-mem"), {
    binaryPath: options.binaryPath,
    mcpCommandPath: options.mcpCommandPath,
    skillContent: options.skillContent,
    logoSvg: options.logoSvg,
    version: options.version,
    platform: options.platform,
  });

  return [
    ".agents/plugins/marketplace.json",
    ...pluginFiles.map((f) => `plugins/wiki-mem/${f}`),
  ];
}

function tryInstallNativeCodexPlugin(
  codexBin: string,
  marketplaceDir: string,
  homeDir: string,
  platform: NodeJS.Platform = process.platform,
): { ok: boolean; error?: string } {
  const env = {
    ...process.env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    CODEX_HOME: path.join(homeDir, ".codex"),
  };
  const spawnOpts = {
    encoding: "utf8" as const,
    env,
    shell:
      isWindowsPlatform(platform) &&
      (codexBin === "codex" || /\.(?:cmd|bat)$/i.test(codexBin)),
  };

  const probe = spawnSync(codexBin, ["plugin", "--help"], spawnOpts);
  if (probe.error || probe.status !== 0) {
    return {
      ok: false,
      error: probe.error?.message ?? (probe.stderr || probe.stdout || "codex plugin CLI unavailable"),
    };
  }

  const addMp = spawnSync(codexBin, ["plugin", "marketplace", "add", marketplaceDir], spawnOpts);
  const mpOut = `${addMp.stdout ?? ""}${addMp.stderr ?? ""}`;
  if (addMp.status !== 0 && !/already/i.test(mpOut)) {
    return { ok: false, error: `codex plugin marketplace add failed: ${mpOut.trim()}` };
  }

  // Remove any previously cached version so reinstall picks up fresh SKILL.md / manifest / assets
  spawnSync(codexBin, ["plugin", "remove", CODEX_PLUGIN_SELECTOR], spawnOpts);

  const addPlugin = spawnSync(codexBin, ["plugin", "add", CODEX_PLUGIN_SELECTOR], spawnOpts);
  if (addPlugin.status !== 0) {
    const out = `${addPlugin.stdout ?? ""}${addPlugin.stderr ?? ""}`.trim();
    return { ok: false, error: `codex plugin add failed: ${out}` };
  }

  return { ok: true };
}

export function installCodex(options: CodexInstallOptions = {}): CodexInstallResult {
  const platform = options.platform ?? process.platform;
  const binName = binaryFilename(platform);
  const binaryPath = resolveBinaryPath(options.binaryPath, options.repoRoot, platform);
  const skillContent = resolveSkillContent(options.repoRoot);
  const logoSvg = resolveLogoSvg(options.repoRoot);
  const homeDir = options.homeDir ?? os.homedir();
  const wikiDir = options.wikiDir ?? path.join(homeDir, ".wiki-mem");
  const installedBinaryPath = isWindowsPlatform(platform)
    ? path.win32.join(wikiDir, "bin", binName)
    : path.join(wikiDir, "bin", binName);
  const copyTargetBinaryPath = path.join(wikiDir, "bin", binName);

  let files: string[] = [];
  if (options.bundleDir) {
    files = generateCodexBundle(options.bundleDir, {
      binaryPath,
      skillContent,
      logoSvg,
      platform,
    });
  }

  if (options.bundleOnly) {
    return {
      harness: "codex",
      bundleDir: options.bundleDir,
      files,
    };
  }

  // Copy stable binary into ~/.wiki-mem/bin/wiki-mem[.exe] for Codex hooks & plugin MCP
  copyExecutable(binaryPath, copyTargetBinaryPath, platform);

  const codexDir = path.join(homeDir, ".codex");

  // Always idempotently merge ~/.codex/hooks.json with timestamped backup
  const hooksPath = path.join(codexDir, "hooks.json");
  const existingHooks = fs.existsSync(hooksPath) ? fs.readFileSync(hooksPath, "utf8") : null;
  const hooksMerged = mergeCodexHooksJson(existingHooks, installedBinaryPath, platform);
  let hooksBackupPath: string | null = null;
  if (hooksMerged.changed) {
    hooksBackupPath = createTimestampedBackup(hooksPath);
    writeTextFile(hooksPath, hooksMerged.content);
  }

  // Materialize stable local marketplace at ~/.wiki-mem/codex-marketplace/
  const marketplaceDir = path.join(wikiDir, "codex-marketplace");
  generateCodexMarketplace(marketplaceDir, {
    binaryPath,
    mcpCommandPath: installedBinaryPath,
    skillContent,
    logoSvg,
    platform,
  });

  const configTomlPath = path.join(codexDir, "config.toml");
  const skillPath = path.join(codexDir, "skills", "wiki-mem", "SKILL.md");

  // Try official native Codex plugin registration via `codex plugin`
  const codexBin = options.codexBin ?? "codex";
  const nativeInstall = tryInstallNativeCodexPlugin(codexBin, marketplaceDir, homeDir, platform);

  if (nativeInstall.ok) {
    // Clean up legacy standalone [mcp_servers.wiki_mem] and ~/.codex/skills/wiki-mem to avoid duplicates
    let configTomlChanged = false;
    let configTomlBackupPath: string | null = null;
    let removedStandaloneMcp = false;
    if (fs.existsSync(configTomlPath)) {
      const existingToml = fs.readFileSync(configTomlPath, "utf8");
      const removed = removeCodexMcpToml(existingToml);
      if (removed.changed) {
        configTomlBackupPath = createTimestampedBackup(configTomlPath);
        writeTextFile(configTomlPath, removed.content);
        configTomlChanged = true;
        removedStandaloneMcp = true;
      }
    }

    let removedStandaloneSkill = false;
    const standaloneSkillDir = path.join(codexDir, "skills", "wiki-mem");
    if (fs.existsSync(standaloneSkillDir)) {
      fs.rmSync(standaloneSkillDir, { recursive: true, force: true });
      removedStandaloneSkill = true;
    }

    return {
      harness: "codex",
      mode: "native-plugin",
      bundleDir: options.bundleDir,
      marketplaceDir,
      pluginSelector: CODEX_PLUGIN_SELECTOR,
      installedBinaryPath,
      hooksPath,
      hooksChanged: hooksMerged.changed,
      hooksBackupPath,
      configTomlPath,
      configTomlChanged,
      configTomlBackupPath,
      legacyCleaned: {
        removedStandaloneMcp,
        removedStandaloneSkill,
      },
      files,
    };
  }

  // Fallback when `codex` CLI is unavailable (e.g. headless/isolated environments): standalone skill + config.toml MCP
  writeTextFile(skillPath, skillContent);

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
    mode: "legacy-standalone",
    bundleDir: options.bundleDir,
    marketplaceDir,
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
