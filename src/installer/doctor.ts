import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runLint } from "../core/lint.js";
import { CODEBUDDY_HOOK_MARKER_RE, type CodebuddyVariant } from "./codebuddy.js";
import { CODEX_MARKETPLACE_NAME, CODEX_PLUGIN_SELECTOR } from "./codex.js";
import { binaryFilename, isWindowsPlatform } from "./common.js";

export type CheckStatus = "ok" | "warn" | "error";

export interface DoctorCheck {
  component: string;
  status: CheckStatus;
  detail: string;
}

export interface DoctorReport {
  rootDir: string;
  ok: boolean;
  checks: DoctorCheck[];
}

const CODEX_HOOK_MARKER_RE = /wiki-mem(?:\.exe)?["']?\s+hook\s+--harness\s+codex/i;

function isExecutable(filePath: string, platform: NodeJS.Platform = process.platform): boolean {
  try {
    if (isWindowsPlatform(platform)) {
      fs.accessSync(filePath, fs.constants.R_OK);
      return fs.statSync(filePath).isFile();
    }
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function hooksJsonContainsMarker(filePath: string, markerRe: RegExp): boolean {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  const raw = fs.readFileSync(filePath, "utf8");
  try {
    const parsed = JSON.parse(raw) as {
      hooks?: Record<string, Array<{ hooks?: Array<{ command?: unknown }> }>>;
    };
    if (parsed?.hooks && typeof parsed.hooks === "object") {
      for (const groups of Object.values(parsed.hooks)) {
        if (!Array.isArray(groups)) continue;
        for (const group of groups) {
          if (!Array.isArray(group?.hooks)) continue;
          for (const handler of group.hooks) {
            if (typeof handler?.command === "string" && markerRe.test(handler.command)) {
              return true;
            }
          }
        }
      }
      return false;
    }
  } catch {
    // Fall back to raw text check if JSON is malformed
  }
  return markerRe.test(raw);
}

function checkCodebuddyVariant(homeDir: string, variant: CodebuddyVariant): DoctorCheck {
  const dirName = variant === "workbuddy" ? ".workbuddy" : ".codebuddy";
  const cfgDir = path.join(homeDir, dirName);
  const mcpPath = path.join(cfgDir, "mcp.json");
  const settingsPath = path.join(cfgDir, "settings.json");
  const skillPath = path.join(cfgDir, "skills", "wiki-mem", "SKILL.md");

  let hasMcp = false;
  if (fs.existsSync(mcpPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(mcpPath, "utf8")) as {
        mcpServers?: Record<string, unknown>;
      };
      hasMcp = Boolean(parsed?.mcpServers && "wiki-mem" in parsed.mcpServers);
    } catch {
      hasMcp = false;
    }
  }

  const hasHooks = hooksJsonContainsMarker(settingsPath, CODEBUDDY_HOOK_MARKER_RE);
  const hasSkill = fs.existsSync(skillPath);

  if (hasMcp && hasHooks && hasSkill) {
    return {
      component: variant,
      status: "ok",
      detail: `Configured in ${cfgDir} (mcp.json, settings.json hooks, skills/wiki-mem/SKILL.md)`,
    };
  }
  if (!hasMcp && !hasHooks && !hasSkill) {
    return {
      component: variant,
      status: "warn",
      detail: `Not installed in ${cfgDir} (run 'wiki-mem install ${variant}')`,
    };
  }
  return {
    component: variant,
    status: "error",
    detail: `Partially installed in ${cfgDir}: mcp=${hasMcp}, hooks=${hasHooks}, skill=${hasSkill}`,
  };
}

export function runDoctor(options: {
  rootDir: string;
  homeDir?: string;
  qoderBin?: string;
  platform?: NodeJS.Platform;
}): DoctorReport {
  const homeDir = options.homeDir ?? os.homedir();
  const platform = options.platform ?? process.platform;
  const binName = binaryFilename(platform);
  const checks: DoctorCheck[] = [];

  // 1. Wiki store health
  if (!fs.existsSync(options.rootDir)) {
    checks.push({
      component: "store",
      status: "warn",
      detail: `Wiki directory does not exist yet: ${options.rootDir} (run 'wiki-mem init')`,
    });
  } else {
    const lint = runLint(options.rootDir);
    const errCount = lint.issues.filter((i) => i.severity === "error").length;
    const warnCount = lint.issues.filter((i) => i.severity === "warn").length;
    checks.push({
      component: "store",
      status: errCount > 0 ? "error" : warnCount > 0 ? "warn" : "ok",
      detail: `${options.rootDir} — facts=${lint.counts.facts}/${lint.limits.maxFacts}, wiki=${lint.counts.wiki}/${lint.limits.maxWiki}, lint errors=${errCount}, warnings=${warnCount}`,
    });
  }

  // 2. Antigravity plugin
  const agyDir = path.join(homeDir, ".gemini", "config", "plugins", "wiki-mem");
  if (!fs.existsSync(agyDir)) {
    checks.push({
      component: "antigravity",
      status: "warn",
      detail: `Not installed at ${agyDir} (run 'wiki-mem install antigravity')`,
    });
  } else {
    const required = [
      "plugin.json",
      "mcp_config.json",
      "hooks.json",
      "rules/AGENTS.md",
      "assets/logo.svg",
      `bin/${binName}`,
      "skills/wiki-mem/SKILL.md",
    ];
    const missing = required.filter((f) => !fs.existsSync(path.join(agyDir, f)));
    const binOk = isExecutable(path.join(agyDir, "bin", binName), platform);
    if (missing.length > 0 || !binOk) {
      checks.push({
        component: "antigravity",
        status: "error",
        detail: `Incomplete plugin at ${agyDir}: missing=[${missing.join(", ")}], binExecutable=${binOk}`,
      });
    } else {
      checks.push({
        component: "antigravity",
        status: "ok",
        detail: `Installed at ${agyDir} (WikiMem manifest, logo, MCP, SessionStart hook, Skill, discovery rule)`,
      });
    }
  }

  // 3. Qoder plugin
  const qoderDir = path.join(homeDir, ".qoder", "plugins");
  const qoderInstalledFile = path.join(qoderDir, "installed_plugins_v2.json");
  const qoderLegacyFile = path.join(qoderDir, "installed_plugins.json");
  let qoderRegistered = false;
  for (const regFile of [qoderInstalledFile, qoderLegacyFile]) {
    if (fs.existsSync(regFile)) {
      try {
        const raw = fs.readFileSync(regFile, "utf8");
        if (raw.includes("wiki-mem")) {
          qoderRegistered = true;
          break;
        }
      } catch {
        // ignore
      }
    }
  }
  const qoderBin = options.qoderBin ?? "qoder";
  const qoderCli = spawnSync(qoderBin, ["--version"], {
    encoding: "utf8",
    shell: isWindowsPlatform(platform) && qoderBin === "qoder",
  });
  const hasQoderCli = !qoderCli.error && qoderCli.status === 0;
  if (qoderRegistered) {
    checks.push({
      component: "qoder",
      status: "ok",
      detail: `Registered in ${qoderDir} (CLI available=${hasQoderCli})`,
    });
  } else {
    checks.push({
      component: "qoder",
      status: "warn",
      detail: `Not installed in Qoder yet (CLI available=${hasQoderCli}; run 'wiki-mem install qoder')`,
    });
  }

  // 4. Codex hooks + native plugin (or legacy standalone skill + MCP)
  const codexDir = path.join(homeDir, ".codex");
  const codexHooksPath = path.join(codexDir, "hooks.json");
  const codexSkillPath = path.join(codexDir, "skills", "wiki-mem", "SKILL.md");
  const codexTomlPath = path.join(codexDir, "config.toml");
  const codexTomlRaw = fs.existsSync(codexTomlPath) ? fs.readFileSync(codexTomlPath, "utf8") : "";

  const hasCodexHooks = hooksJsonContainsMarker(codexHooksPath, CODEX_HOOK_MARKER_RE);

  const codexPluginCacheDir = path.join(codexDir, "plugins", "cache", CODEX_MARKETPLACE_NAME, "wiki-mem");
  const hasNativePluginConfig =
    codexTomlRaw.includes(`[plugins."${CODEX_PLUGIN_SELECTOR}"]`) &&
    fs.existsSync(codexPluginCacheDir);

  const hasCodexSkill = fs.existsSync(codexSkillPath);
  const hasCodexMcp = /\[mcp_servers\.(?:wiki_mem|"wiki-mem")\]/.test(codexTomlRaw);

  if (hasCodexHooks && hasNativePluginConfig) {
    checks.push({
      component: "codex",
      status: "ok",
      detail: `Native plugin ${CODEX_PLUGIN_SELECTOR} installed in ${codexDir} (hooks.json merged, plugin cache + MCP + Skill)`,
    });
  } else if (hasCodexHooks && hasCodexSkill && hasCodexMcp) {
    checks.push({
      component: "codex",
      status: "ok",
      detail: `Configured in ${codexDir} (hooks.json merged, skills/wiki-mem/SKILL.md, config.toml [mcp_servers.wiki_mem])`,
    });
  } else if (!hasCodexHooks && !hasNativePluginConfig && !hasCodexSkill && !hasCodexMcp) {
    checks.push({
      component: "codex",
      status: "warn",
      detail: `Not installed in ${codexDir} (run 'wiki-mem install codex')`,
    });
  } else {
    checks.push({
      component: "codex",
      status: "error",
      detail: `Partially installed in ${codexDir}: hooks=${hasCodexHooks}, nativePlugin=${hasNativePluginConfig}, skill=${hasCodexSkill}, mcp=${hasCodexMcp}`,
    });
  }

  // 5. CodeBuddy Code (~/.codebuddy) and WorkBuddy Code (~/.workbuddy when present)
  checks.push(checkCodebuddyVariant(homeDir, "codebuddy"));
  if (fs.existsSync(path.join(homeDir, ".workbuddy"))) {
    checks.push(checkCodebuddyVariant(homeDir, "workbuddy"));
  }

  return {
    rootDir: options.rootDir,
    ok: !checks.some((c) => c.status === "error"),
    checks,
  };
}
