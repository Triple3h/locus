import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runLint } from "../core/lint.js";
import { CODEBUDDY_HOOK_MARKER_RE, type CodebuddyVariant } from "./codebuddy.js";
import { CODEX_MARKETPLACE_NAME, CODEX_PLUGIN_SELECTOR } from "./codex.js";
import { binaryFilename, isWindowsPlatform } from "./common.js";

export type CheckStatus = "ok" | "warn" | "error";
export type HarnessId = "antigravity" | "codex" | "qoder" | "codebuddy" | "workbuddy";
export type HarnessConnectionState = "connected" | "partial" | "available" | "not_detected";

export interface HarnessInspection {
  id: HarnessId;
  label: string;
  state: HarnessConnectionState;
  detected: boolean;
  configDir: string;
  detail: string;
  postInstallHint: string;
  canAutoInstall: boolean;
  missingPrereq?: string;
  components: {
    mcp: boolean;
    hooks: boolean;
    skill: boolean;
    binary?: boolean;
  };
}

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

function commandAvailable(
  bin: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
): boolean {
  const res = spawnSync(bin, args, {
    encoding: "utf8",
    timeout: 2000,
    shell: isWindowsPlatform(platform) && !path.isAbsolute(bin) && !bin.includes(path.sep),
  });
  return !res.error && res.status === 0;
}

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

function inspectCodebuddyVariant(
  homeDir: string,
  variant: CodebuddyVariant,
): HarnessInspection {
  const dirName = variant === "workbuddy" ? ".workbuddy" : ".codebuddy";
  const label = variant === "workbuddy" ? "WorkBuddy Code" : "CodeBuddy Code";
  const cfgDir = path.join(homeDir, dirName);
  const detected = fs.existsSync(cfgDir);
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

  let state: HarnessConnectionState;
  let detail: string;
  if (hasMcp && hasHooks && hasSkill) {
    state = "connected";
    detail = `已配置 MCP、Hooks 与 Skill（${cfgDir}）`;
  } else if (hasMcp || hasHooks || hasSkill) {
    state = "partial";
    detail = `配置不完整：mcp=${hasMcp ? "✓" : "×"} hooks=${hasHooks ? "✓" : "×"} skill=${hasSkill ? "✓" : "×"}`;
  } else if (detected) {
    state = "available";
    detail = `检测到 ${cfgDir}，尚未接入 WikiMem`;
  } else {
    state = "not_detected";
    detail = `未检测到 ${cfgDir}`;
  }

  return {
    id: variant,
    label,
    state,
    detected,
    configDir: cfgDir,
    detail,
    postInstallHint: `重启 ${label} 会话以加载最新 MCP 与 Hooks。`,
    canAutoInstall: true,
    components: {
      mcp: hasMcp,
      hooks: hasHooks,
      skill: hasSkill,
    },
  };
}

export function inspectHarnesses(options: {
  homeDir?: string;
  qoderBin?: string;
  codexBin?: string;
  platform?: NodeJS.Platform;
} = {}): HarnessInspection[] {
  const homeDir = options.homeDir ?? os.homedir();
  const platform = options.platform ?? process.platform;
  const binName = binaryFilename(platform);
  const results: HarnessInspection[] = [];

  // 1. Antigravity
  const geminiDir = path.join(homeDir, ".gemini");
  const agyDir = path.join(geminiDir, "config", "plugins", "wiki-mem");
  const agyDetected = fs.existsSync(geminiDir);
  const agyHasMcp = fs.existsSync(path.join(agyDir, "mcp_config.json"));
  const agyHasHooks = fs.existsSync(path.join(agyDir, "hooks.json"));
  const agyHasSkill = fs.existsSync(path.join(agyDir, "skills", "wiki-mem", "SKILL.md"));
  const agyBinOk = isExecutable(path.join(agyDir, "bin", binName), platform);
  const agyRequired = [
    "plugin.json",
    "mcp_config.json",
    "hooks.json",
    "rules/AGENTS.md",
    "assets/logo.svg",
    `bin/${binName}`,
    "skills/wiki-mem/SKILL.md",
  ];
  const agyMissing = agyRequired.filter((f) => !fs.existsSync(path.join(agyDir, f)));

  let agyState: HarnessConnectionState;
  let agyDetail: string;
  if (fs.existsSync(agyDir) && agyMissing.length === 0 && agyBinOk) {
    agyState = "connected";
    agyDetail = `插件已安装（MCP、SessionStart Hook、Skill、规则、图标）`;
  } else if (fs.existsSync(agyDir)) {
    agyState = "partial";
    agyDetail = `插件不完整：missing=[${agyMissing.join(", ")}] binExecutable=${agyBinOk}`;
  } else if (agyDetected) {
    agyState = "available";
    agyDetail = `检测到 ${geminiDir}，尚未安装 WikiMem 插件`;
  } else {
    agyState = "not_detected";
    agyDetail = `未检测到 ${geminiDir}`;
  }

  results.push({
    id: "antigravity",
    label: "Antigravity",
    state: agyState,
    detected: agyDetected,
    configDir: agyDir,
    detail: agyDetail,
    postInstallHint: "如 Antigravity 正在运行，重启或在插件面板重新加载即可生效。",
    canAutoInstall: true,
    components: {
      mcp: agyHasMcp,
      hooks: agyHasHooks,
      skill: agyHasSkill,
      binary: agyBinOk,
    },
  });

  // 2. Codex
  const codexDir = path.join(homeDir, ".codex");
  const codexBin = options.codexBin ?? "codex";
  const hasCodexCli = commandAvailable(codexBin, ["--version"], platform);
  const codexDetected = fs.existsSync(codexDir) || hasCodexCli;
  const codexHooksPath = path.join(codexDir, "hooks.json");
  const codexSkillPath = path.join(codexDir, "skills", "wiki-mem", "SKILL.md");
  const codexTomlPath = path.join(codexDir, "config.toml");
  const codexTomlRaw = fs.existsSync(codexTomlPath) ? fs.readFileSync(codexTomlPath, "utf8") : "";

  const hasCodexHooks = hooksJsonContainsMarker(codexHooksPath, CODEX_HOOK_MARKER_RE);
  const codexPluginCacheDir = path.join(
    codexDir,
    "plugins",
    "cache",
    CODEX_MARKETPLACE_NAME,
    "wiki-mem",
  );
  const hasNativePluginConfig =
    codexTomlRaw.includes(`[plugins."${CODEX_PLUGIN_SELECTOR}"]`) &&
    fs.existsSync(codexPluginCacheDir);
  const hasCodexSkill = hasNativePluginConfig || fs.existsSync(codexSkillPath);
  const hasCodexMcp =
    hasNativePluginConfig || /\[mcp_servers\.(?:wiki_mem|"wiki-mem")\]/.test(codexTomlRaw);

  let codexState: HarnessConnectionState;
  let codexDetail: string;
  if (hasCodexHooks && hasNativePluginConfig) {
    codexState = "connected";
    codexDetail = `原生插件 ${CODEX_PLUGIN_SELECTOR} + hooks.json 已配置`;
  } else if (hasCodexHooks && hasCodexSkill && hasCodexMcp) {
    codexState = "connected";
    codexDetail = `独立模式已配置（hooks.json + config.toml + Skill）`;
  } else if (hasCodexHooks || hasNativePluginConfig || hasCodexSkill || hasCodexMcp) {
    codexState = "partial";
    codexDetail = `配置不完整：hooks=${hasCodexHooks ? "✓" : "×"} mcp=${hasCodexMcp ? "✓" : "×"} skill=${hasCodexSkill ? "✓" : "×"}`;
  } else if (codexDetected) {
    codexState = "available";
    codexDetail = `检测到 Codex（CLI=${hasCodexCli ? "✓" : "×"}），尚未接入 WikiMem`;
  } else {
    codexState = "not_detected";
    codexDetail = `未检测到 ${codexDir} 或 codex CLI`;
  }

  results.push({
    id: "codex",
    label: "Codex",
    state: codexState,
    detected: codexDetected,
    configDir: codexDir,
    detail: codexDetail,
    postInstallHint: "重启 Codex；首次执行本地 Hook 若弹出信任提示，点击允许即可。",
    canAutoInstall: true,
    components: {
      mcp: hasCodexMcp,
      hooks: hasCodexHooks,
      skill: hasCodexSkill,
    },
  });

  // 3. Qoder
  const qoderRootDir = path.join(homeDir, ".qoder");
  const qoderDir = path.join(qoderRootDir, "plugins");
  const qoderInstalledFile = path.join(qoderDir, "installed_plugins_v2.json");
  const qoderLegacyFile = path.join(qoderDir, "installed_plugins.json");
  let qoderRegistered = false;
  for (const regFile of [qoderInstalledFile, qoderLegacyFile]) {
    if (fs.existsSync(regFile)) {
      try {
        if (fs.readFileSync(regFile, "utf8").includes("wiki-mem")) {
          qoderRegistered = true;
          break;
        }
      } catch {
        // ignore
      }
    }
  }
  const qoderBin = options.qoderBin ?? "qoder";
  const hasQoderCli = commandAvailable(qoderBin, ["--version"], platform);
  const qoderDetected = fs.existsSync(qoderRootDir) || hasQoderCli;

  let qoderState: HarnessConnectionState;
  let qoderDetail: string;
  if (qoderRegistered) {
    qoderState = "connected";
    qoderDetail = `已注册到 Qoder 插件列表（CLI=${hasQoderCli ? "✓" : "×"}）`;
  } else if (qoderDetected) {
    qoderState = "available";
    qoderDetail = hasQoderCli
      ? `检测到 Qoder CLI，尚未安装 WikiMem 插件`
      : `检测到 ${qoderRootDir}，但未找到 qoder CLI`;
  } else {
    qoderState = "not_detected";
    qoderDetail = `未检测到 ${qoderRootDir} 或 qoder CLI`;
  }

  results.push({
    id: "qoder",
    label: "Qoder",
    state: qoderState,
    detected: qoderDetected,
    configDir: qoderDir,
    detail: qoderDetail,
    postInstallHint: "重启 Qoder 桌面端或新建 CLI 会话即可启用插件与侧边栏 Vault。",
    canAutoInstall: hasQoderCli,
    missingPrereq: hasQoderCli
      ? undefined
      : "当前 PATH 未检测到 qoder CLI；请先安装 Qoder CLI，或使用 'wiki-mem install qoder --bundle-only' 导出插件包。",
    components: {
      mcp: qoderRegistered,
      hooks: qoderRegistered,
      skill: qoderRegistered,
    },
  });

  // 4. CodeBuddy & 5. WorkBuddy
  results.push(inspectCodebuddyVariant(homeDir, "codebuddy"));
  results.push(inspectCodebuddyVariant(homeDir, "workbuddy"));

  return results;
}
