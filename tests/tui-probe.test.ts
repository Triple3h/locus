import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WikiEngine } from "../src/core/engine.js";
import { inspectHarnesses } from "../src/installer/doctor.js";
import { runLiveProbe } from "../src/installer/probe.js";
import {
  connectHarnessAction,
  loadConsoleSnapshot,
  resolveEditorCommand,
  toggleRecallModeAction,
} from "../src/tui/actions.js";
import {
  displayWidth,
  padEndDisplay,
  parseKeyBuffer,
  truncateDisplay,
} from "../src/tui/terminal.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix = "wiki-mem-tui-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function makeFakeBinary(dir: string): string {
  const binPath = path.join(dir, "fake-wiki-mem");
  fs.writeFileSync(binPath, "#!/bin/sh\necho '{}'\n", "utf8");
  fs.chmodSync(binPath, 0o755);
  return binPath;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("4-state harness inspection & isolated TUI connect actions", () => {
  test("distinguishes not_detected, available, partial, and connected states across all 5 harnesses", () => {
    const root = makeTempDir();
    const homeDir = path.join(root, "home");
    const wikiDir = path.join(homeDir, ".wiki-mem");
    const binPath = makeFakeBinary(root);
    const repoRoot = path.resolve(import.meta.dir, "..");
    fs.mkdirSync(homeDir, { recursive: true });

    // Empty home: all 5 harnesses should be not_detected
    const initial = inspectHarnesses({
      homeDir,
      qoderBin: "nonexistent-qoder-bin",
      codexBin: "nonexistent-codex-bin",
      platform: "darwin",
    });
    expect(initial.map((h) => h.id)).toEqual([
      "antigravity",
      "codex",
      "qoder",
      "codebuddy",
      "workbuddy",
    ]);
    for (const h of initial) {
      expect(h.state).toBe("not_detected");
      expect(h.detected).toBe(false);
    }

    // Seed host directories: antigravity/codex/workbuddy/qoder available, codebuddy partial
    fs.mkdirSync(path.join(homeDir, ".gemini"), { recursive: true });
    fs.mkdirSync(path.join(homeDir, ".codex"), { recursive: true });
    fs.mkdirSync(path.join(homeDir, ".qoder"), { recursive: true });
    fs.mkdirSync(path.join(homeDir, ".workbuddy"), { recursive: true });
    fs.mkdirSync(path.join(homeDir, ".codebuddy"), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, ".codebuddy", "mcp.json"),
      JSON.stringify({ mcpServers: { "wiki-mem": { command: "wiki-mem" } } }),
      "utf8",
    );

    const detected = inspectHarnesses({
      homeDir,
      qoderBin: "nonexistent-qoder-bin",
      codexBin: "nonexistent-codex-bin",
      platform: "darwin",
    });
    const byId = Object.fromEntries(detected.map((h) => [h.id, h]));
    expect(byId.antigravity?.state).toBe("available");
    expect(byId.codex?.state).toBe("available");
    expect(byId.qoder?.state).toBe("available");
    expect(byId.qoder?.canAutoInstall).toBe(false);
    expect(byId.qoder?.missingPrereq).toBeTruthy();
    expect(byId.codebuddy?.state).toBe("partial");
    expect(byId.codebuddy?.components).toEqual({ mcp: true, hooks: false, skill: false });
    expect(byId.workbuddy?.state).toBe("available");

    // Connecting CodeBuddy via TUI action must NOT implicitly connect WorkBuddy
    const cbRes = connectHarnessAction("codebuddy", {
      rootDir: wikiDir,
      binaryPath: binPath,
      repoRoot,
      homeDir,
      platform: "darwin",
    });
    expect(cbRes.ok).toBe(true);
    expect(cbRes.backups.length).toBeGreaterThanOrEqual(1);

    const afterCb = Object.fromEntries(
      inspectHarnesses({
        homeDir,
        qoderBin: "nonexistent-qoder-bin",
        codexBin: "nonexistent-codex-bin",
        platform: "darwin",
      }).map((h) => [h.id, h]),
    );
    expect(afterCb.codebuddy?.state).toBe("connected");
    expect(afterCb.workbuddy?.state).toBe("available");

    // Connect Antigravity via TUI action
    const agyRes = connectHarnessAction("antigravity", {
      rootDir: wikiDir,
      binaryPath: binPath,
      repoRoot,
      homeDir,
      platform: "darwin",
    });
    expect(agyRes.ok).toBe(true);

    const snap = loadConsoleSnapshot({
      version: "0.2.1",
      rootDir: wikiDir,
      homeDir,
      qoderBin: "nonexistent-qoder-bin",
      codexBin: "nonexistent-codex-bin",
      platform: "darwin",
    });
    expect(snap.initialized).toBe(true);
    expect(snap.harnesses.find((h) => h.id === "antigravity")?.state).toBe("connected");
    expect(snap.harnesses.find((h) => h.id === "codebuddy")?.state).toBe("connected");
    expect(snap.harnesses.find((h) => h.id === "workbuddy")?.state).toBe("available");
  });
});

describe("live probe (Vault + MCP + Hook)", () => {
  test("reports warn for uninitialized Vault and passes all checks once initialized", () => {
    const root = makeTempDir();
    const wikiDir = path.join(root, "vault");
    const emptyCwd = path.join(root, "empty-cwd");
    fs.mkdirSync(emptyCwd, { recursive: true });

    const beforeInit = runLiveProbe({
      rootDir: wikiDir,
      repoRoot: emptyCwd,
      cwd: emptyCwd,
    });
    expect(beforeInit.ok).toBe(true);
    expect(beforeInit.items.find((i) => i.name === "Vault & FTS5")?.status).toBe("warn");
    expect(beforeInit.items.find((i) => i.name === "MCP 协议握手")?.status).toBe("ok");
    expect(beforeInit.items.find((i) => i.name === "Hook 响应探活")?.status).toBe("ok");

    const engine = new WikiEngine(wikiDir);
    engine.init();
    engine.upsert({
      path: "facts/env.md",
      title: "本地环境",
      summary: "测试环境事实卡",
      content: "示例内容",
    });
    engine.rebuildIndex("test");

    const afterInit = runLiveProbe({
      rootDir: wikiDir,
      repoRoot: emptyCwd,
      cwd: emptyCwd,
    });
    expect(afterInit.ok).toBe(true);
    for (const item of afterInit.items) {
      expect(item.status).toBe("ok");
      expect(item.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("TUI helpers, recall toggle & non-TTY CLI guards", () => {
  test("handles CJK display width, padding, truncation, and key parsing", () => {
    expect(displayWidth("WikiMem")).toBe(7);
    expect(displayWidth("中文测试")).toBe(8);
    expect(displayWidth("\x1b[32m● 已接入\x1b[39m")).toBe(8);
    expect(displayWidth(padEndDisplay("中文", 8))).toBe(8);
    expect(truncateDisplay("这是一段很长的中文标题测试", 10)).toBe("这是一段…");

    expect(parseKeyBuffer("\x1b[A").name).toBe("up");
    expect(parseKeyBuffer("\x1b[B").name).toBe("down");
    expect(parseKeyBuffer("\r").name).toBe("enter");
    expect(parseKeyBuffer("\x1b").name).toBe("escape");
    expect(parseKeyBuffer("\x03").name).toBe("ctrl_c");
    expect(parseKeyBuffer("h")).toEqual({ name: "char", char: "h", raw: "h" });
  });

  test("toggles recallMode and resolves editor commands per platform", () => {
    const root = makeTempDir();
    const wikiDir = path.join(root, "vault");
    new WikiEngine(wikiDir).init();

    expect(toggleRecallModeAction(wikiDir)).toBe("strict");
    expect(toggleRecallModeAction(wikiDir)).toBe("balanced");

    const custom = resolveEditorCommand("/tmp/a.md", "darwin", { VISUAL: 'code --wait' });
    expect(custom.command).toBe("code");
    expect(custom.args).toEqual(["--wait", "/tmp/a.md"]);

    const macFallback = resolveEditorCommand("/tmp/a.md", "darwin", {});
    expect(macFallback.command).toBe("open");

    const winFallback = resolveEditorCommand("C:\\a.md", "win32", {});
    expect(winFallback.command).toBe("cmd");
    expect(winFallback.args).toEqual(["/c", "start", "", "C:\\a.md"]);
  });

  test("CLI never hangs in non-TTY: bare wiki-mem prints help and wiki-mem ui exits 1", () => {
    const repoRoot = path.resolve(import.meta.dir, "..");
    const cliEntry = path.join(repoRoot, "src", "cli.ts");

    const bare = spawnSync(process.execPath, ["run", cliEntry], {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 5000,
    });
    expect(bare.status).toBe(0);
    expect(bare.stdout).toContain("wiki-mem [ui|tui|console]");

    const explicitUi = spawnSync(process.execPath, ["run", cliEntry, "ui"], {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 5000,
    });
    expect(explicitUi.status).toBe(1);
    expect(explicitUi.stderr).toContain("TTY");
  });
});
