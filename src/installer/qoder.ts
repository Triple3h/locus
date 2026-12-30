import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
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

export interface QoderInstallOptions {
  binaryPath?: string;
  repoRoot?: string;
  bundleDir?: string;
  bundleOnly?: boolean;
  qoderBin?: string;
  homeDir?: string;
  wikiDir?: string;
  platform?: NodeJS.Platform;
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
  const pluginBinRef = `\${QODER_PLUGIN_ROOT}/bin/${binName}`;

  const pluginJson = {
    name: "locus",
    displayName: "Locus",
    version,
    description:
      "The local-first, anti-bloat memory layer for coding agents — Markdown Fact Cards, curated Wiki Pages, and <20ms deterministic hooks.",
    descriptionZh:
      "面向多端 Coding Agent 的本地 Markdown 记忆层——环境事实卡、跨项目经验页、健康体检与确定性低延迟唤醒。",
    logo: "./assets/logo.svg",
    category: "developer-tools",
    keywords: ["qoder-plugin", "memory", "locus", "markdown", "mcp-app"],
    skills: "./skills/",
    hooks: "./hooks/hooks.json",
    mcpServers: "./.mcp.json",
  };

  const mcpJson = {
    mcpServers: {
      locus: {
        type: "stdio",
        command: pluginBinRef,
        args: ["mcp", "--source", "qoder"],
      },
    },
  };

  const hooksJson = {
    description: "locus deterministic workspace fact routing and error hint hooks",
    hooks: {
      SessionStart: [
        {
          async: false,
          hooks: [
            {
              type: "command",
              command: pluginBinRef,
              args: ["hook", "--harness", "qoder", "--event", "session-start"],
              name: "locus-session-start",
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
              command: pluginBinRef,
              args: ["hook", "--harness", "qoder", "--event", "post-tool-use"],
              name: "locus-post-tool-use",
              timeout: 3,
            },
          ],
        },
      ],
      PostToolUseFailure: [
        {
          async: false,
          hooks: [
            {
              type: "command",
              command: pluginBinRef,
              args: ["hook", "--harness", "qoder", "--event", "post-tool-use-failure"],
              name: "locus-post-tool-use-failure",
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
  copyExecutable(options.binaryPath, path.join(targetDir, "bin", binName), platform);
  writeTextFile(path.join(targetDir, "skills", "locus", "SKILL.md"), options.skillContent);

  return [
    ".qoder-plugin/plugin.json",
    ".mcp.json",
    "hooks/hooks.json",
    "assets/logo.svg",
    `bin/${binName}`,
    "skills/locus/SKILL.md",
  ];
}

export function installQoder(options: QoderInstallOptions = {}): QoderInstallResult {
  const platform = options.platform ?? process.platform;
  const binaryPath = resolveBinaryPath(options.binaryPath, options.repoRoot, platform);
  const skillContent = resolveSkillContent(options.repoRoot);
  const logoSvg = resolveLogoSvg(options.repoRoot);
  const homeDir = options.homeDir ?? os.homedir();
  const wikiDir = options.wikiDir ?? path.join(homeDir, ".locus");
  const bundleDir =
    options.bundleDir ??
    (options.bundleOnly
      ? path.resolve(options.repoRoot ?? process.cwd(), "dist", "plugins", "qoder")
      : path.join(wikiDir, "bundles", "qoder"));

  const files = generateQoderBundle(bundleDir, { binaryPath, skillContent, logoSvg, platform });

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
  const spawnOpts = {
    encoding: "utf8" as const,
    shell: isWindowsPlatform(platform) && qoderBin === "qoder",
  };
  const validate = spawnSync(qoderBin, ["plugins", "validate", bundleDir], spawnOpts);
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

  const install = spawnSync(qoderBin, ["plugins", "install", bundleDir], spawnOpts);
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
