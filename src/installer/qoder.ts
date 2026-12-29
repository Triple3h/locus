import { spawnSync } from "node:child_process";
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

export interface QoderInstallOptions {
  binaryPath?: string;
  repoRoot?: string;
  bundleDir?: string;
  bundleOnly?: boolean;
  qoderBin?: string;
}

export interface QoderInstallResult {
  harness: "qoder";
  bundleDir: string;
  files: string[];
  validated: boolean;
  installed: boolean;
  cliOutput?: string;
}

export function generateQoderBundle(
  targetDir: string,
  options: { binaryPath: string; skillContent: string; logoSvg?: string; version?: string },
): string[] {
  const version = options.version ?? PLUGIN_VERSION;

  const pluginJson = {
    name: "wiki-mem",
    displayName: "WikiMem",
    version,
    description:
      "The local-first, anti-bloat memory layer for coding agents — Markdown Fact Cards, curated Wiki Pages, and <20ms deterministic hooks.",
    descriptionZh:
      "面向多端 Coding Agent 的本地 Markdown 记忆层——环境事实卡、跨项目经验页、健康体检与确定性低延迟唤醒。",
    logo: "./assets/logo.svg",
    category: "developer-tools",
    keywords: ["qoder-plugin", "memory", "wiki", "markdown", "mcp-app"],
    skills: "./skills/",
    hooks: "./hooks/hooks.json",
    mcpServers: "./.mcp.json",
  };

  const mcpJson = {
    mcpServers: {
      "wiki-mem": {
        type: "stdio",
        command: "${QODER_PLUGIN_ROOT}/bin/wiki-mem",
        args: ["mcp", "--source", "qoder"],
      },
    },
  };

  const hooksJson = {
    description: "wiki-mem deterministic workspace fact routing and error hint hooks",
    hooks: {
      SessionStart: [
        {
          async: false,
          hooks: [
            {
              type: "command",
              command: "${QODER_PLUGIN_ROOT}/bin/wiki-mem",
              args: ["hook", "--harness", "qoder", "--event", "session-start"],
              name: "wiki-mem-session-start",
              timeout: 3,
            },
          ],
        },
      ],
      PostToolUse: [
        {
          async: false,
          hooks: [
            {
              type: "command",
              command: "${QODER_PLUGIN_ROOT}/bin/wiki-mem",
              args: ["hook", "--harness", "qoder", "--event", "post-tool-use"],
              name: "wiki-mem-post-tool-use",
              timeout: 3,
            },
          ],
        },
      ],
    },
  };

  writeJsonFile(path.join(targetDir, ".qoder-plugin", "plugin.json"), pluginJson);
  writeJsonFile(path.join(targetDir, ".mcp.json"), mcpJson);
  writeJsonFile(path.join(targetDir, "hooks", "hooks.json"), hooksJson);
  writeTextFile(path.join(targetDir, "assets", "logo.svg"), options.logoSvg ?? resolveLogoSvg());
  copyExecutable(options.binaryPath, path.join(targetDir, "bin", "wiki-mem"));
  writeTextFile(path.join(targetDir, "skills", "wiki-mem", "SKILL.md"), options.skillContent);

  return [
    ".qoder-plugin/plugin.json",
    ".mcp.json",
    "hooks/hooks.json",
    "assets/logo.svg",
    "bin/wiki-mem",
    "skills/wiki-mem/SKILL.md",
  ];
}

export function installQoder(options: QoderInstallOptions = {}): QoderInstallResult {
  const binaryPath = resolveBinaryPath(options.binaryPath, options.repoRoot);
  const skillContent = resolveSkillContent(options.repoRoot);
  const logoSvg = resolveLogoSvg(options.repoRoot);
  const bundleDir =
    options.bundleDir ?? path.resolve(options.repoRoot ?? process.cwd(), "dist", "plugins", "qoder");

  const files = generateQoderBundle(bundleDir, { binaryPath, skillContent, logoSvg });

  if (options.bundleOnly) {
    return {
      harness: "qoder",
      bundleDir,
      files,
      validated: false,
      installed: false,
    };
  }

  const qoderBin = options.qoderBin ?? "qoder";
  const validate = spawnSync(qoderBin, ["plugins", "validate", bundleDir], {
    encoding: "utf8",
  });
  if (validate.error) {
    throw new Error(
      `Qoder CLI ('${qoderBin}') not available: ${validate.error.message}. Bundle was still generated at ${bundleDir}.`,
    );
  }
  const validated = validate.status === 0;
  if (!validated) {
    throw new Error(
      `Qoder plugin validation failed:\n${(validate.stdout || "") + (validate.stderr || "")}`,
    );
  }

  const install = spawnSync(qoderBin, ["plugins", "install", bundleDir], {
    encoding: "utf8",
  });
  if (install.status !== 0) {
    throw new Error(
      `Qoder plugin install failed:\n${(install.stdout || "") + (install.stderr || "")}`,
    );
  }

  return {
    harness: "qoder",
    bundleDir,
    files,
    validated: true,
    installed: true,
    cliOutput: `${install.stdout ?? ""}${install.stderr ?? ""}`.trim(),
  };
}
