import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig, updateConfig } from "../core/config.js";
import { WikiEngine } from "../core/engine.js";
import type { LintReport, RecallMode, WikiConfig } from "../core/types.js";
import { installAntigravity } from "../installer/antigravity.js";
import { installCodebuddy } from "../installer/codebuddy.js";
import { installCodex } from "../installer/codex.js";
import {
  type HarnessId,
  type HarnessInspection,
  inspectHarnesses,
} from "../installer/doctor.js";
import { installQoder } from "../installer/qoder.js";

export interface ConsoleSnapshot {
  version: string;
  rootDir: string;
  initialized: boolean;
  config: WikiConfig;
  counts: { facts: number; wiki: number; raw: number };
  limits: { maxFacts: number; maxWiki: number; maxLinesPerDoc: number; staleDays: number };
  ftsReady: boolean;
  lint: LintReport | null;
  harnesses: HarnessInspection[];
  lastAudit: string | null;
}

export interface ConnectActionResult {
  ok: boolean;
  harness: HarnessId;
  headline: string;
  details: string[];
  backups: string[];
  postInstallHint?: string;
  error?: string;
}

export interface EditorCommandSpec {
  command: string;
  args: string[];
  shell: boolean;
  label: string;
}

export interface OpenEditorResult {
  ok: boolean;
  editorLabel: string;
  rebuiltIndex: boolean;
  error?: string;
}

function readLastAuditEntry(rootDir: string): string | null {
  const logPath = path.join(rootDir, "log.md");
  if (!fs.existsSync(logPath)) {
    return null;
  }
  const lines = fs
    .readFileSync(logPath, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("["));
  return lines.length > 0 ? lines[lines.length - 1]! : null;
}

export function loadConsoleSnapshot(options: {
  version: string;
  rootDir: string;
  homeDir?: string;
  qoderBin?: string;
  codexBin?: string;
  platform?: NodeJS.Platform;
}): ConsoleSnapshot {
  const initialized = fs.existsSync(options.rootDir);
  const config = loadConfig(options.rootDir);
  const engine = new WikiEngine(options.rootDir);
  const lint = initialized ? engine.lint() : null;
  const ftsReady = fs.existsSync(engine.fts.getDbPath());
  const harnesses = inspectHarnesses({
    homeDir: options.homeDir,
    qoderBin: options.qoderBin,
    codexBin: options.codexBin,
    platform: options.platform,
  });

  return {
    version: options.version,
    rootDir: options.rootDir,
    initialized,
    config,
    counts: lint?.counts ?? { facts: 0, wiki: 0, raw: 0 },
    limits: lint?.limits ?? {
      maxFacts: config.maxFacts,
      maxWiki: config.maxWiki,
      maxLinesPerDoc: config.maxLinesPerDoc,
      staleDays: config.staleDays,
    },
    ftsReady,
    lint,
    harnesses,
    lastAudit: readLastAuditEntry(options.rootDir),
  };
}

export function connectHarnessAction(
  harness: HarnessId,
  options: {
    rootDir: string;
    binaryPath?: string;
    repoRoot?: string;
    homeDir?: string;
    qoderBin?: string;
    codexBin?: string;
    platform?: NodeJS.Platform;
  },
): ConnectActionResult {
  const engine = new WikiEngine(options.rootDir);
  const repoRoot = options.repoRoot ?? process.cwd();
  const homeDir = options.homeDir ?? os.homedir();
  const platform = options.platform ?? process.platform;

  try {
    // Ensure Vault exists cleanly before wiring a harness
    engine.init({ source: "tui" });

    if (harness === "antigravity") {
      const res = installAntigravity({
        binaryPath: options.binaryPath,
        repoRoot,
        homeDir,
        platform,
      });
      return {
        ok: true,
        harness,
        headline: "Antigravity 插件已接入并就绪",
        details: [
          `插件目录：${res.installedDir ?? "-"}`,
          `写入文件：${res.files.length} 个（plugin.json、mcp_config.json、hooks.json、Skill、规则、二进制）`,
        ],
        backups: [],
        postInstallHint: "如 Antigravity 正在运行，重启或在插件面板重新加载即可生效。",
      };
    }

    if (harness === "codex") {
      const res = installCodex({
        binaryPath: options.binaryPath,
        repoRoot,
        homeDir,
        wikiDir: options.rootDir,
        codexBin: options.codexBin,
        platform,
      });
      const backups: string[] = [];
      if (res.hooksBackupPath) backups.push(res.hooksBackupPath);
      if (res.configTomlBackupPath) backups.push(res.configTomlBackupPath);

      const details: string[] = [];
      if (res.mode === "native-plugin") {
        details.push(`接入模式：Codex 原生插件（${res.pluginSelector}）`);
        if (res.legacyCleaned?.removedStandaloneMcp || res.legacyCleaned?.removedStandaloneSkill) {
          details.push("已自动清理旧版独立 MCP/Skill 配置，避免重复注册");
        }
      } else {
        details.push(`接入模式：独立配置（hooks.json + config.toml + Skill）`);
      }
      if (res.hooksPath) {
        details.push(`Hooks：${res.hooksPath}（${res.hooksChanged ? "已更新" : "已是最新"}）`);
      }

      return {
        ok: true,
        harness,
        headline: "Codex 已接入并就绪",
        details,
        backups,
        postInstallHint: "重启 Codex；首次触发本地 Hook 若弹出信任提示，点击允许即可。",
      };
    }

    if (harness === "qoder") {
      const res = installQoder({
        binaryPath: options.binaryPath,
        repoRoot,
        homeDir,
        wikiDir: options.rootDir,
        qoderBin: options.qoderBin,
        platform,
      });
      return {
        ok: true,
        harness,
        headline: "Qoder 插件已校验并安装",
        details: [
          `插件包：${res.bundleDir}`,
          res.cliOutput ? `CLI 输出：${res.cliOutput}` : "qoder plugins install 执行成功",
        ],
        backups: [],
        postInstallHint: "重启 Qoder 桌面端或新建 CLI 会话即可启用插件与侧边栏 Vault。",
      };
    }

    // Explicitly pass variant so connecting CodeBuddy does NOT implicitly mutate WorkBuddy
    const res = installCodebuddy({
      binaryPath: options.binaryPath,
      repoRoot,
      homeDir,
      wikiDir: options.rootDir,
      variant: harness,
      platform,
    });
    const backups: string[] = [];
    const details: string[] = [];
    for (const tgt of res.targets) {
      if (tgt.mcpBackupPath) backups.push(tgt.mcpBackupPath);
      if (tgt.settingsBackupPath) backups.push(tgt.settingsBackupPath);
      details.push(`MCP：${tgt.mcpPath}（${tgt.mcpChanged ? "已更新" : "已是最新"}）`);
      details.push(`Hooks：${tgt.settingsPath}（${tgt.settingsChanged ? "已更新" : "已是最新"}）`);
      details.push(`Skill：${tgt.skillPath}`);
    }
    const label = harness === "workbuddy" ? "WorkBuddy Code" : "CodeBuddy Code";
    return {
      ok: true,
      harness,
      headline: `${label} 已接入并就绪`,
      details,
      backups,
      postInstallHint: `重启 ${label} 会话即可加载最新 MCP 与 Hooks。`,
    };
  } catch (err) {
    return {
      ok: false,
      harness,
      headline: `${harness} 接入失败`,
      details: [],
      backups: [],
      error: (err as Error).message,
    };
  }
}

export function toggleRecallModeAction(rootDir: string): RecallMode {
  const current = loadConfig(rootDir);
  const next: RecallMode = current.recallMode === "balanced" ? "strict" : "balanced";
  updateConfig(rootDir, { recallMode: next });
  return next;
}

function splitCommandLine(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) {
    tokens.push(current);
  }
  return tokens;
}

export function resolveEditorCommand(
  absPath: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): EditorCommandSpec {
  const configured = env.VISUAL?.trim() || env.EDITOR?.trim();
  if (configured) {
    const parts = splitCommandLine(configured);
    const command = parts[0]!;
    const args = [...parts.slice(1), absPath];
    return { command, args, shell: false, label: configured };
  }

  if (platform === "darwin") {
    return { command: "open", args: [absPath], shell: false, label: "open (macOS 默认应用)" };
  }
  if (platform === "win32") {
    return { command: "cmd", args: ["/c", "start", "", absPath], shell: false, label: "Windows 默认应用" };
  }
  return { command: "vi", args: [absPath], shell: false, label: "vi" };
}

export function openMemoryInEditor(
  rootDir: string,
  relPath: string,
  options: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv } = {},
): OpenEditorResult {
  const absPath = path.resolve(rootDir, relPath);
  if (!fs.existsSync(absPath)) {
    return {
      ok: false,
      editorLabel: "-",
      rebuiltIndex: false,
      error: `文件不存在：${absPath}`,
    };
  }

  const beforeMtime = fs.statSync(absPath).mtimeMs;
  const spec = resolveEditorCommand(absPath, options.platform, options.env);
  const res = spawnSync(spec.command, spec.args, {
    stdio: "inherit",
    shell: spec.shell,
  });

  if (res.error) {
    return {
      ok: false,
      editorLabel: spec.label,
      rebuiltIndex: false,
      error: res.error.message,
    };
  }

  let rebuiltIndex = false;
  if (fs.existsSync(absPath)) {
    const afterMtime = fs.statSync(absPath).mtimeMs;
    if (afterMtime !== beforeMtime) {
      new WikiEngine(rootDir).rebuildIndex("tui");
      rebuiltIndex = true;
    }
  }

  return {
    ok: true,
    editorLabel: spec.label,
    rebuiltIndex,
  };
}
