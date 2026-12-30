import os from "node:os";
import path from "node:path";
import { DISCOVERY_REMINDER } from "../discovery.js";
import {
  binaryFilename,
  copyExecutable,
  isWindowsPlatform,
  PLUGIN_VERSION,
  resolveBinaryPath,
  resolveLogoSvg,
  resolveSkillContent,
  writeJsonFile,
  writeTextFile,
} from "./common.js";

export interface AntigravityInstallOptions {
  binaryPath?: string;
  repoRoot?: string;
  bundleDir?: string;
  targetPluginDir?: string;
  bundleOnly?: boolean;
  homeDir?: string;
  platform?: NodeJS.Platform;
}

export interface AntigravityInstallResult {
  harness: "antigravity";
  bundleDir?: string;
  installedDir?: string;
  files: string[];
}

export function generateAntigravityBundle(
  targetDir: string,
  options: {
    binaryPath: string;
    skillContent: string;
    logoSvg?: string;
    version?: string;
    platform?: NodeJS.Platform;
    mcpCommandPath?: string;
  },
): string[] {
  const version = options.version ?? PLUGIN_VERSION;
  const platform = options.platform ?? process.platform;
  const win = isWindowsPlatform(platform);
  const binName = binaryFilename(platform);

  // Strictly whitelisted top-level fields per Antigravity plugin.json schema
  const pluginJson = {
    name: "wiki-mem",
    displayName: "WikiMem",
    version,
    logo: "assets/logo.svg",
    description:
      "The local-first, anti-bloat memory layer for coding agents — Markdown Fact Cards, curated Wiki Pages, and <20ms deterministic hooks.",
    suggestedPrompts: [
      "浏览我的 WikiMem 记忆库目录（Fact Cards 与 Wiki Pages）",
      "把刚才排查出的环境配置或跨项目暗坑整理成一张 Fact Card 或 Wiki Page",
      "对 WikiMem 记忆库做一次体检（Lint），列出过期、超长或可合并的页面",
    ],
  };

  // Antigravity expands ${PLUGIN_ROOT} in args/env, not in command.
  // On POSIX, invoke via /usr/bin/env for portability.
  // On Windows, prefer direct absolute installed path (zero shell overhead) and
  // fall back to cmd.exe /c only for portable --bundle-only exports.
  const mcpServerEntry = win
    ? options.mcpCommandPath
      ? {
          command: options.mcpCommandPath,
          args: ["mcp", "--source", "antigravity"],
        }
      : {
          command: "cmd.exe",
          args: ["/c", "${PLUGIN_ROOT}\\bin\\wiki-mem.exe", "mcp", "--source", "antigravity"],
        }
    : {
        command: "/usr/bin/env",
        args: ["${PLUGIN_ROOT}/bin/wiki-mem", "mcp", "--source", "antigravity"],
      };

  const mcpConfig = {
    mcpServers: {
      "wiki-mem": mcpServerEntry,
    },
  };

  // Phase 1 Antigravity: only SessionStart (PostToolUse only supports overwriteResult)
  const hookCommand = win
    ? ".\\bin\\wiki-mem.exe hook --harness antigravity --event session-start"
    : "./bin/wiki-mem hook --harness antigravity --event session-start";

  const hooksJson = {
    "wiki-mem-facts": {
      SessionStart: [
        {
          type: "command",
          command: hookCommand,
          timeout: 5,
        },
      ],
    },
  };

  writeJsonFile(path.join(targetDir, "plugin.json"), pluginJson);
  writeJsonFile(path.join(targetDir, "mcp_config.json"), mcpConfig);
  writeJsonFile(path.join(targetDir, "hooks.json"), hooksJson);
  writeTextFile(path.join(targetDir, "rules", "AGENTS.md"), DISCOVERY_REMINDER + "\n");
  writeTextFile(path.join(targetDir, "assets", "logo.svg"), options.logoSvg ?? resolveLogoSvg());
  copyExecutable(options.binaryPath, path.join(targetDir, "bin", binName), platform);
  writeTextFile(path.join(targetDir, "skills", "wiki-mem", "SKILL.md"), options.skillContent);

  return [
    "plugin.json",
    "mcp_config.json",
    "hooks.json",
    "rules/AGENTS.md",
    "assets/logo.svg",
    `bin/${binName}`,
    "skills/wiki-mem/SKILL.md",
  ];
}

export function installAntigravity(
  options: AntigravityInstallOptions = {},
): AntigravityInstallResult {
  const platform = options.platform ?? process.platform;
  const binaryPath = resolveBinaryPath(options.binaryPath, options.repoRoot, platform);
  const skillContent = resolveSkillContent(options.repoRoot);
  const logoSvg = resolveLogoSvg(options.repoRoot);
  const homeDir = options.homeDir ?? os.homedir();
  const binName = binaryFilename(platform);

  let files: string[] = [];
  if (options.bundleDir) {
    files = generateAntigravityBundle(options.bundleDir, {
      binaryPath,
      skillContent,
      logoSvg,
      platform,
    });
  }

  let installedDir: string | undefined;
  if (!options.bundleOnly) {
    installedDir =
      options.targetPluginDir ?? path.join(homeDir, ".gemini", "config", "plugins", "wiki-mem");
    const mcpCommandPath = isWindowsPlatform(platform)
      ? path.win32.join(installedDir, "bin", binName)
      : undefined;
    files = generateAntigravityBundle(installedDir, {
      binaryPath,
      skillContent,
      logoSvg,
      platform,
      mcpCommandPath,
    });
  }

  return {
    harness: "antigravity",
    bundleDir: options.bundleDir,
    installedDir,
    files,
  };
}
