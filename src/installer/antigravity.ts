import os from "node:os";
import path from "node:path";
import {
  copyExecutable,
  PLUGIN_VERSION,
  resolveBinaryPath,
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
  options: { binaryPath: string; skillContent: string; version?: string },
): string[] {
  const version = options.version ?? PLUGIN_VERSION;

  // Strictly whitelisted top-level fields per Antigravity plugin.json schema
  const pluginJson = {
    name: "wiki-mem",
    displayName: "Wiki Memory",
    version,
    description:
      "Lean, auditable cross-harness Markdown wiki and deterministic workspace fact routing.",
    suggestedPrompts: [
      "查看当前 wiki-mem 中已记录的环境配置与经验目录",
      "将刚才排查出的环境配置或跨项目暗坑整理并录入 wiki-mem",
      "对我的 wiki-mem 知识库执行一次 Lint 体检，找出过期或重复条目",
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
  copyExecutable(options.binaryPath, path.join(targetDir, "bin", "wiki-mem"));
  writeTextFile(path.join(targetDir, "skills", "wiki-mem", "SKILL.md"), options.skillContent);

  return [
    "plugin.json",
    "mcp_config.json",
    "hooks.json",
    "bin/wiki-mem",
    "skills/wiki-mem/SKILL.md",
  ];
}

export function installAntigravity(
  options: AntigravityInstallOptions = {},
): AntigravityInstallResult {
  const binaryPath = resolveBinaryPath(options.binaryPath, options.repoRoot);
  const skillContent = resolveSkillContent(options.repoRoot);
  const homeDir = options.homeDir ?? os.homedir();

  let files: string[] = [];
  if (options.bundleDir) {
    files = generateAntigravityBundle(options.bundleDir, { binaryPath, skillContent });
  }

  let installedDir: string | undefined;
  if (!options.bundleOnly) {
    installedDir =
      options.targetPluginDir ?? path.join(homeDir, ".gemini", "config", "plugins", "wiki-mem");
    files = generateAntigravityBundle(installedDir, { binaryPath, skillContent });
  }

  return {
    harness: "antigravity",
    bundleDir: options.bundleDir,
    installedDir,
    files,
  };
}
