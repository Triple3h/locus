import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runLint } from "../core/lint.js";
import { CODEX_MARKETPLACE_NAME, CODEX_PLUGIN_SELECTOR } from "./codex.js";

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

function isExecutable(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function runDoctor(options: {
  rootDir: string;
  homeDir?: string;
  qoderBin?: string;
}): DoctorReport {
  const homeDir = options.homeDir ?? os.homedir();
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
      "assets/logo.svg",
      "bin/wiki-mem",
      "skills/wiki-mem/SKILL.md",
    ];
    const missing = required.filter((f) => !fs.existsSync(path.join(agyDir, f)));
    const binOk = isExecutable(path.join(agyDir, "bin", "wiki-mem"));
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
        detail: `Installed at ${agyDir} (WikiMem manifest, logo, MCP, SessionStart hook, Skill)`,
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
  const qoderCli = spawnSync(options.qoderBin ?? "qoder", ["--version"], {
    encoding: "utf8",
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

  const hasCodexHooks =
    fs.existsSync(codexHooksPath) &&
    fs.readFileSync(codexHooksPath, "utf8").includes("wiki-mem hook --harness codex");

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

  return {
    rootDir: options.rootDir,
    ok: !checks.some((c) => c.status === "error"),
    checks,
  };
}
