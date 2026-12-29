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

export type CodebuddyVariant = "codebuddy" | "workbuddy";

export interface CodebuddyInstallOptions {
  binaryPath?: string;
  repoRoot?: string;
  bundleDir?: string;
  bundleOnly?: boolean;
  homeDir?: string;
  wikiDir?: string;
  variant?: CodebuddyVariant | "auto";
  platform?: NodeJS.Platform;
}

export interface CodebuddyTargetInstallResult {
  variant: CodebuddyVariant;
  configDir: string;
  mcpPath: string;
  mcpChanged: boolean;
  mcpBackupPath: string | null;
  settingsPath: string;
  settingsChanged: boolean;
  settingsBackupPath: string | null;
  skillPath: string;
}

export interface CodebuddyInstallResult {
  harness: CodebuddyVariant;
  bundleDir?: string;
  installedBinaryPath?: string;
  targets: CodebuddyTargetInstallResult[];
  files: string[];
}

interface CodebuddyHookHandler {
  type?: string;
  command?: string;
  timeout?: number;
  [key: string]: unknown;
}

interface CodebuddyHookGroup {
  matcher?: string;
  hooks?: CodebuddyHookHandler[];
  [key: string]: unknown;
}

interface CodebuddySettingsDoc {
  hooks?: Record<string, CodebuddyHookGroup[]>;
  [key: string]: unknown;
}

interface CodebuddyMcpDoc {
  mcpServers?: Record<string, unknown>;
  [key: string]: unknown;
}

export const CODEBUDDY_HOOK_MARKER_RE =
  /wiki-mem(?:\.exe)?["']?\s+hook\s+--harness\s+(?:codebuddy|workbuddy)/i;

function isWikiMemCodebuddyGroup(group: CodebuddyHookGroup): boolean {
  if (!Array.isArray(group.hooks)) {
    return false;
  }
  return group.hooks.some(
    (h) => typeof h?.command === "string" && CODEBUDDY_HOOK_MARKER_RE.test(h.command),
  );
}

function buildCodebuddyHookGroup(
  binaryPath: string,
  variant: CodebuddyVariant,
  event: "session-start" | "post-tool-use",
  platform: NodeJS.Platform = process.platform,
): CodebuddyHookGroup {
  return {
    hooks: [
      {
        type: "command",
        command: `${quoteCommandArg(binaryPath, platform)} hook --harness ${variant} --event ${event}`,
        timeout: 5,
      },
    ],
  };
}

export function mergeCodebuddySettingsJson(
  existingRaw: string | null,
  binaryPath: string,
  variant: CodebuddyVariant = "codebuddy",
  platform: NodeJS.Platform = process.platform,
): { content: string; changed: boolean } {
  let doc: CodebuddySettingsDoc = {};
  if (existingRaw && existingRaw.trim().length > 0) {
    const parsed = JSON.parse(existingRaw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Existing ${variant} settings.json is not a JSON object.`);
    }
    doc = parsed as CodebuddySettingsDoc;
  }

  if (!doc.hooks || typeof doc.hooks !== "object" || Array.isArray(doc.hooks)) {
    doc.hooks = {};
  }

  const upsertEvent = (
    eventKey: "SessionStart" | "PostToolUse",
    cliEvent: "session-start" | "post-tool-use",
  ): void => {
    const existingList = Array.isArray(doc.hooks![eventKey]) ? [...doc.hooks![eventKey]!] : [];
    const desired = buildCodebuddyHookGroup(binaryPath, variant, cliEvent, platform);

    const existingIdx = existingList.findIndex(isWikiMemCodebuddyGroup);
    if (existingIdx >= 0) {
      const filtered = existingList.filter(
        (g, idx) => idx === existingIdx || !isWikiMemCodebuddyGroup(g),
      );
      const newIdx = filtered.findIndex(isWikiMemCodebuddyGroup);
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
  return {
    content: nextContent,
    changed: existingRaw !== nextContent,
  };
}

export function removeCodebuddySettingsHooksJson(existingRaw: string): {
  content: string;
  changed: boolean;
} {
  const parsed = JSON.parse(existingRaw) as CodebuddySettingsDoc;
  if (!parsed.hooks || typeof parsed.hooks !== "object") {
    return { content: existingRaw, changed: false };
  }
  for (const key of ["SessionStart", "PostToolUse"] as const) {
    const arr = parsed.hooks[key];
    if (Array.isArray(arr)) {
      parsed.hooks[key] = arr.filter((g) => !isWikiMemCodebuddyGroup(g));
    }
  }
  const nextContent = `${JSON.stringify(parsed, null, 2)}\n`;
  return {
    content: nextContent,
    changed: nextContent !== existingRaw,
  };
}

export function mergeCodebuddyMcpJson(
  existingRaw: string | null,
  binaryPath: string,
  variant: CodebuddyVariant = "codebuddy",
): { content: string; changed: boolean } {
  let doc: CodebuddyMcpDoc = {};
  if (existingRaw && existingRaw.trim().length > 0) {
    const parsed = JSON.parse(existingRaw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Existing ${variant} mcp.json is not a JSON object.`);
    }
    doc = parsed as CodebuddyMcpDoc;
  }

  if (!doc.mcpServers || typeof doc.mcpServers !== "object" || Array.isArray(doc.mcpServers)) {
    doc.mcpServers = {};
  }

  doc.mcpServers["wiki-mem"] = {
    type: "stdio",
    command: binaryPath,
    args: ["mcp", "--source", variant],
  };

  const nextContent = `${JSON.stringify(doc, null, 2)}\n`;
  return {
    content: nextContent,
    changed: existingRaw !== nextContent,
  };
}

export function removeCodebuddyMcpJson(existingRaw: string): {
  content: string;
  changed: boolean;
} {
  const parsed = JSON.parse(existingRaw) as CodebuddyMcpDoc;
  if (!parsed.mcpServers || typeof parsed.mcpServers !== "object") {
    return { content: existingRaw, changed: false };
  }
  if (!("wiki-mem" in parsed.mcpServers)) {
    return { content: existingRaw, changed: false };
  }
  delete parsed.mcpServers["wiki-mem"];
  const nextContent = `${JSON.stringify(parsed, null, 2)}\n`;
  return {
    content: nextContent,
    changed: nextContent !== existingRaw,
  };
}

export function generateCodebuddyBundle(
  targetDir: string,
  options: {
    binaryPath: string;
    skillContent: string;
    logoSvg?: string;
    version?: string;
    platform?: NodeJS.Platform;
  },
): string[] {
  const version = options.version ?? PLUGIN_VERSION;
  const platform = options.platform ?? process.platform;
  const binName = binaryFilename(platform);
  const pluginBinRef = `\${CODEBUDDY_PLUGIN_ROOT}/bin/${binName}`;

  const pluginJson = {
    name: "wiki-mem",
    version,
    description:
      "The local-first, anti-bloat memory layer for coding agents — Markdown Fact Cards, curated Wiki Pages, and <20ms deterministic hooks.",
    author: {
      name: "WikiMem",
    },
    category: "productivity",
    keywords: ["codebuddy-plugin", "workbuddy", "memory", "wiki", "markdown"],
    skills: ["./skills/wiki-mem"],
  };

  const mcpJson = {
    "wiki-mem": {
      type: "stdio",
      command: pluginBinRef,
      args: ["mcp", "--source", "codebuddy"],
    },
  };

  const hooksJson = {
    description: "wiki-mem deterministic workspace fact routing and error hint hooks",
    hooks: {
      SessionStart: [
        {
          hooks: [
            {
              type: "command",
              command: `"${pluginBinRef}" hook --harness codebuddy --event session-start`,
              timeout: 5,
            },
          ],
        },
      ],
      PostToolUse: [
        {
          hooks: [
            {
              type: "command",
              command: `"${pluginBinRef}" hook --harness codebuddy --event post-tool-use`,
              timeout: 5,
            },
          ],
        },
      ],
    },
  };

  writeJsonFile(path.join(targetDir, ".codebuddy-plugin", "plugin.json"), pluginJson);
  writeJsonFile(path.join(targetDir, ".mcp.json"), mcpJson);
  writeJsonFile(path.join(targetDir, "hooks", "hooks.json"), hooksJson);
  writeTextFile(path.join(targetDir, "assets", "logo.svg"), options.logoSvg ?? resolveLogoSvg());
  copyExecutable(options.binaryPath, path.join(targetDir, "bin", binName), platform);
  writeTextFile(path.join(targetDir, "skills", "wiki-mem", "SKILL.md"), options.skillContent);

  return [
    ".codebuddy-plugin/plugin.json",
    ".mcp.json",
    "hooks/hooks.json",
    "assets/logo.svg",
    `bin/${binName}`,
    "skills/wiki-mem/SKILL.md",
  ];
}

function installSingleCodebuddyDir(options: {
  variant: CodebuddyVariant;
  configDir: string;
  installedBinaryPath: string;
  skillContent: string;
  platform: NodeJS.Platform;
}): CodebuddyTargetInstallResult {
  const { variant, configDir, installedBinaryPath, skillContent, platform } = options;

  // 1. Write shared SKILL.md
  const skillPath = path.join(configDir, "skills", "wiki-mem", "SKILL.md");
  writeTextFile(skillPath, skillContent);

  // 2. Losslessly merge mcp.json with timestamped backup
  const mcpPath = path.join(configDir, "mcp.json");
  const existingMcp = fs.existsSync(mcpPath) ? fs.readFileSync(mcpPath, "utf8") : null;
  const mcpMerged = mergeCodebuddyMcpJson(existingMcp, installedBinaryPath, variant);
  let mcpBackupPath: string | null = null;
  if (mcpMerged.changed) {
    mcpBackupPath = createTimestampedBackup(mcpPath);
    writeTextFile(mcpPath, mcpMerged.content);
  }

  // 3. Losslessly merge settings.json hooks with timestamped backup
  const settingsPath = path.join(configDir, "settings.json");
  const existingSettings = fs.existsSync(settingsPath)
    ? fs.readFileSync(settingsPath, "utf8")
    : null;
  const settingsMerged = mergeCodebuddySettingsJson(
    existingSettings,
    installedBinaryPath,
    variant,
    platform,
  );
  let settingsBackupPath: string | null = null;
  if (settingsMerged.changed) {
    settingsBackupPath = createTimestampedBackup(settingsPath);
    writeTextFile(settingsPath, settingsMerged.content);
  }

  return {
    variant,
    configDir,
    mcpPath,
    mcpChanged: mcpMerged.changed,
    mcpBackupPath,
    settingsPath,
    settingsChanged: settingsMerged.changed,
    settingsBackupPath,
    skillPath,
  };
}

export function installCodebuddy(
  options: CodebuddyInstallOptions = {},
): CodebuddyInstallResult {
  const platform = options.platform ?? process.platform;
  const binName = binaryFilename(platform);
  const binaryPath = resolveBinaryPath(options.binaryPath, options.repoRoot, platform);
  const skillContent = resolveSkillContent(options.repoRoot);
  const logoSvg = resolveLogoSvg(options.repoRoot);
  const homeDir = options.homeDir ?? os.homedir();
  const wikiDir = options.wikiDir ?? path.join(homeDir, ".wiki-mem");
  const variant = options.variant ?? "auto";
  const primaryHarness: CodebuddyVariant = variant === "workbuddy" ? "workbuddy" : "codebuddy";

  let files: string[] = [];
  if (options.bundleDir) {
    files = generateCodebuddyBundle(options.bundleDir, {
      binaryPath,
      skillContent,
      logoSvg,
      platform,
    });
  }

  if (options.bundleOnly) {
    return {
      harness: primaryHarness,
      bundleDir: options.bundleDir,
      targets: [],
      files,
    };
  }

  const installedBinaryPath = isWindowsPlatform(platform)
    ? path.win32.join(wikiDir, "bin", binName)
    : path.join(wikiDir, "bin", binName);
  const copyTargetBinaryPath = path.join(wikiDir, "bin", binName);

  // Copy stable binary into ~/.wiki-mem/bin/wiki-mem[.exe]
  copyExecutable(binaryPath, copyTargetBinaryPath, platform);

  const variantsToInstall: CodebuddyVariant[] = [];
  if (variant === "workbuddy") {
    variantsToInstall.push("workbuddy");
  } else if (variant === "codebuddy") {
    variantsToInstall.push("codebuddy");
  } else {
    // "auto": always install into ~/.codebuddy, and also ~/.workbuddy if it already exists
    variantsToInstall.push("codebuddy");
    if (fs.existsSync(path.join(homeDir, ".workbuddy"))) {
      variantsToInstall.push("workbuddy");
    }
  }

  const targets = variantsToInstall.map((v) =>
    installSingleCodebuddyDir({
      variant: v,
      configDir: path.join(homeDir, v === "workbuddy" ? ".workbuddy" : ".codebuddy"),
      installedBinaryPath,
      skillContent,
      platform,
    }),
  );

  return {
    harness: primaryHarness,
    bundleDir: options.bundleDir,
    installedBinaryPath,
    targets,
    files,
  };
}
