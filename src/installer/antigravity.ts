import os from "node:os";
import path from "node:path";
import {
  copyExecutable,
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
}

export interface AntigravityInstallResult {
  harness: "antigravity";
  bundleDir?: string;
  installedDir?: string;
  files: string[];
}

export function generateAntigravityBundle(
  targetDir: string,
  options: { binaryPath: string; skillContent: string; logoSvg?: string; version?: string },
): string[] {
  const version = options.version ?? PLUGIN_VERSION;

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

  // Antigravity expands ${PLUGIN_ROOT} in args/env, not in command;
  // invoke via /usr/bin/env so the binary path stays portable and expanded.
  const mcpConfig = {
    mcpServers: {
      "wiki-mem": {
        command: "/usr/bin/env",
        args: ["${PLUGIN_ROOT}/bin/wiki-mem", "mcp", "--source", "antigravity"],
      },
    },
  };

  // Phase 1 Antigravity: only SessionStart (PostToolUse only supports overwriteResult)
  const hooksJson = {
    "wiki-mem-facts": {
      SessionStart: [
        {
          type: "command",
          command: "./bin/wiki-mem hook --harness antigravity --event session-start",
          timeout: 5,
        },
      ],
    },
  };

  writeJsonFile(path.join(targetDir, "plugin.json"), pluginJson);
  writeJsonFile(path.join(targetDir, "mcp_config.json"), mcpConfig);
  writeJsonFile(path.join(targetDir, "hooks.json"), hooksJson);
  writeTextFile(path.join(targetDir, "assets", "logo.svg"), options.logoSvg ?? resolveLogoSvg());
  copyExecutable(options.binaryPath, path.join(targetDir, "bin", "wiki-mem"));
  writeTextFile(path.join(targetDir, "skills", "wiki-mem", "SKILL.md"), options.skillContent);

  return [
    "plugin.json",
    "mcp_config.json",
    "hooks.json",
    "assets/logo.svg",
    "bin/wiki-mem",
    "skills/wiki-mem/SKILL.md",
  ];
}

export function installAntigravity(
  options: AntigravityInstallOptions = {},
): AntigravityInstallResult {
  const binaryPath = resolveBinaryPath(options.binaryPath, options.repoRoot);
  const skillContent = resolveSkillContent(options.repoRoot);
  const logoSvg = resolveLogoSvg(options.repoRoot);
  const homeDir = options.homeDir ?? os.homedir();

  let files: string[] = [];
  if (options.bundleDir) {
    files = generateAntigravityBundle(options.bundleDir, { binaryPath, skillContent, logoSvg });
  }

  let installedDir: string | undefined;
  if (!options.bundleOnly) {
    installedDir =
      options.targetPluginDir ?? path.join(homeDir, ".gemini", "config", "plugins", "wiki-mem");
    files = generateAntigravityBundle(installedDir, { binaryPath, skillContent, logoSvg });
  }

  return {
    harness: "antigravity",
    bundleDir: options.bundleDir,
    installedDir,
    files,
  };
}
