import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WikiEngine } from "../src/core/engine.js";
import { installAntigravity } from "../src/installer/antigravity.js";
import {
  installCodebuddy,
  mergeCodebuddyMcpJson,
  mergeCodebuddySettingsJson,
  removeCodebuddyMcpJson,
  removeCodebuddySettingsHooksJson,
} from "../src/installer/codebuddy.js";
import {
  CODEX_MARKETPLACE_NAME,
  CODEX_PLUGIN_SELECTOR,
  installCodex,
  mergeCodexHooksJson,
  mergeCodexMcpToml,
  removeCodexHooksJson,
  removeCodexMcpToml,
} from "../src/installer/codex.js";
import { resolveLogoSvg, resolveSkillContent } from "../src/installer/common.js";
import { runDoctor } from "../src/installer/doctor.js";
import { installQoder } from "../src/installer/qoder.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix = "wiki-mem-inst-"): string {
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

describe("Codex lossless hooks.json & config.toml mergers", () => {
  test("merges wiki-mem into existing Orca hooks.json idempotently without clobbering", () => {
    const existing = JSON.stringify(
      {
        hooks: {
          SessionStart: [
            {
              hooks: [
                {
                  type: "command",
                  command: ": orca-agent-hook-form=2; /bin/sh orca.sh",
                  timeout: 10,
                  statusMessage: "Reporting status to Orca",
                },
              ],
            },
          ],
          PostToolUse: [
            {
              hooks: [
                {
                  type: "command",
                  command: ": orca-agent-hook-form=2; /bin/sh orca.sh",
                  timeout: 10,
                  statusMessage: "Reporting status to Orca",
                },
              ],
            },
          ],
          Stop: [
            {
              hooks: [
                {
                  type: "command",
                  command: ": orca-agent-hook-form=2; /bin/sh orca.sh",
                  timeout: 10,
                  statusMessage: "Reporting status to Orca",
                },
              ],
            },
          ],
        },
      },
      null,
      2,
    );

    const first = mergeCodexHooksJson(existing, "/Users/test/.wiki-mem/bin/wiki-mem");
    expect(first.changed).toBe(true);
    const parsed = JSON.parse(first.content);
    expect(parsed.hooks.SessionStart.length).toBe(2);
    expect(parsed.hooks.SessionStart[0].hooks[0].statusMessage).toBe("Reporting status to Orca");
    expect(parsed.hooks.SessionStart[1].hooks[0].command).toContain(
      "/Users/test/.wiki-mem/bin/wiki-mem hook --harness codex --event session-start",
    );
    expect(parsed.hooks.PostToolUse.length).toBe(2);
    expect(parsed.hooks.Stop.length).toBe(1);

    // Second merge with same binary is strictly idempotent
    const second = mergeCodexHooksJson(first.content, "/Users/test/.wiki-mem/bin/wiki-mem");
    expect(second.changed).toBe(false);
    expect(second.content).toBe(first.content);

    // Updating binary path replaces in place without creating duplicates
    const updated = mergeCodexHooksJson(first.content, "/opt/bin/wiki-mem");
    expect(updated.changed).toBe(true);
    const parsedUpdated = JSON.parse(updated.content);
    expect(parsedUpdated.hooks.SessionStart.length).toBe(2);
    expect(parsedUpdated.hooks.SessionStart[1].hooks[0].command).toContain("/opt/bin/wiki-mem");

    // Clean removal restores only Orca hooks
    const removed = removeCodexHooksJson(updated.content);
    expect(removed.changed).toBe(true);
    const parsedRemoved = JSON.parse(removed.content);
    expect(parsedRemoved.hooks.SessionStart.length).toBe(1);
    expect(parsedRemoved.hooks.PostToolUse.length).toBe(1);
    expect(parsedRemoved.hooks.SessionStart[0].hooks[0].statusMessage).toBe(
      "Reporting status to Orca",
    );
  });

  test("merges [mcp_servers.wiki_mem] into config.toml idempotently and preserves sibling tables", () => {
    const existing = `[mcp_servers.magpie]
url = "http://127.0.0.1:3425/mcp/magpie/hub/codex"

[mcp_servers.node_repl]
command = "/usr/local/bin/node_repl"
`;
    const first = mergeCodexMcpToml(existing, "/Users/test/.wiki-mem/bin/wiki-mem");
    expect(first.changed).toBe(true);
    expect(first.content).toContain('[mcp_servers.magpie]');
    expect(first.content).toContain('[mcp_servers.node_repl]');
    expect(first.content).toContain('[mcp_servers.wiki_mem]');
    expect(first.content).toContain('command = "/Users/test/.wiki-mem/bin/wiki-mem"');

    const second = mergeCodexMcpToml(first.content, "/Users/test/.wiki-mem/bin/wiki-mem");
    expect(second.changed).toBe(false);

    const updated = mergeCodexMcpToml(first.content, "/opt/wiki-mem");
    expect(updated.changed).toBe(true);
    expect(updated.content.match(/\[mcp_servers\.wiki_mem\]/g)?.length).toBe(1);
    expect(updated.content).toContain('command = "/opt/wiki-mem"');

    const removed = removeCodexMcpToml(updated.content);
    expect(removed.changed).toBe(true);
    expect(removed.content).not.toContain("[mcp_servers.wiki_mem]");
    expect(removed.content).toContain("[mcp_servers.magpie]");
    expect(removed.content).toContain("[mcp_servers.node_repl]");
  });
});

describe("harness bundle generators, isolated install & doctor", () => {
  test("generates compliant Antigravity, Qoder, and Codex bundles and verifies with doctor", () => {
    const root = makeTempDir();
    const homeDir = path.join(root, "home");
    const wikiDir = path.join(homeDir, ".wiki-mem");
    const distDir = path.join(root, "dist");
    const binPath = makeFakeBinary(root);
    const repoRoot = path.resolve(import.meta.dir, "..");

    new WikiEngine(wikiDir).init();

    // Seed existing Codex hooks.json and config.toml to verify backups
    fs.mkdirSync(path.join(homeDir, ".codex"), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, ".codex", "hooks.json"),
      JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ command: "orca" }] }] } }),
      "utf8",
    );
    fs.writeFileSync(
      path.join(homeDir, ".codex", "config.toml"),
      '[mcp_servers.magpie]\nurl = "http://localhost"\n',
      "utf8",
    );

    // 1. Antigravity (explicit POSIX platform)
    const agy = installAntigravity({
      binaryPath: binPath,
      repoRoot,
      bundleDir: path.join(distDir, "antigravity"),
      homeDir,
      platform: "darwin",
    });
    const agyPluginJson = JSON.parse(
      fs.readFileSync(path.join(agy.installedDir!, "plugin.json"), "utf8"),
    );
    const allowedTopLevel = new Set([
      "name",
      "displayName",
      "version",
      "description",
      "suggestedPrompts",
      "logo",
      "author",
      "homepage",
      "repository",
      "disabled",
    ]);
    for (const key of Object.keys(agyPluginJson)) {
      expect(allowedTopLevel.has(key)).toBe(true);
    }
    expect(agyPluginJson.displayName).toBe("WikiMem");
    expect(agyPluginJson.logo).toBe("assets/logo.svg");
    expect(fs.existsSync(path.join(agy.installedDir!, "assets", "logo.svg"))).toBe(true);
    expect(agy.files).toContain("rules/AGENTS.md");
    const rule = fs.readFileSync(path.join(agy.installedDir!, "rules", "AGENTS.md"), "utf8");
    expect(rule.trim().split("\n")).toHaveLength(2);
    expect(rule).toContain("WikiMem");
    expect(rule).toContain("request or approval");
    expect(fs.readFileSync(path.join(agy.bundleDir!, "rules", "AGENTS.md"), "utf8")).toBe(rule);
    const agyHooks = JSON.parse(
      fs.readFileSync(path.join(agy.installedDir!, "hooks.json"), "utf8"),
    );
    expect(agyHooks["wiki-mem-facts"].SessionStart.length).toBe(1);
    expect(agyHooks["wiki-mem-facts"].PostToolUse).toBeUndefined();

    const agyMcp = JSON.parse(
      fs.readFileSync(path.join(agy.installedDir!, "mcp_config.json"), "utf8"),
    );
    expect(agyMcp.mcpServers["wiki-mem"].command).toBe("/usr/bin/env");
    expect(agyMcp.mcpServers["wiki-mem"].args[0]).toBe("${PLUGIN_ROOT}/bin/wiki-mem");

    // 2. Qoder bundle-only
    const qoder = installQoder({
      binaryPath: binPath,
      repoRoot,
      bundleDir: path.join(distDir, "qoder"),
      bundleOnly: true,
      platform: "darwin",
    });
    expect(fs.existsSync(path.join(qoder.bundleDir, ".qoder-plugin", "plugin.json"))).toBe(true);
    expect(fs.existsSync(path.join(qoder.bundleDir, ".mcp.json"))).toBe(true);
    expect(fs.existsSync(path.join(qoder.bundleDir, "hooks", "hooks.json"))).toBe(true);
    const qoderPluginJson = JSON.parse(
      fs.readFileSync(path.join(qoder.bundleDir, ".qoder-plugin", "plugin.json"), "utf8"),
    );
    expect(qoderPluginJson.logo).toBe("./assets/logo.svg");
    expect(qoderPluginJson.keywords).toContain("mcp-app");
    expect(qoderPluginJson.mcpServers).toBe("./.mcp.json");

    // 3. Codex full isolated install (fallback when codex CLI is absent)
    const codex = installCodex({
      binaryPath: binPath,
      repoRoot,
      bundleDir: path.join(distDir, "codex"),
      homeDir,
      wikiDir,
      codexBin: "nonexistent-codex-bin",
      platform: "darwin",
    });
    expect(codex.mode).toBe("legacy-standalone");
    expect(codex.hooksChanged).toBe(true);
    expect(codex.hooksBackupPath).toBeTruthy();
    expect(fs.existsSync(codex.hooksBackupPath!)).toBe(true);
    expect(codex.configTomlChanged).toBe(true);
    expect(codex.configTomlBackupPath).toBeTruthy();
    expect(fs.existsSync(codex.skillPath!)).toBe(true);
    expect(
      fs.existsSync(path.join(wikiDir, "codex-marketplace", ".agents", "plugins", "marketplace.json")),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(wikiDir, "codex-marketplace", "plugins", "wiki-mem", ".mcp.json")),
    ).toBe(true);

    // 4. Doctor checks isolated homeDir
    const doc = runDoctor({
      rootDir: wikiDir,
      homeDir,
      qoderBin: "nonexistent-qoder-bin",
      platform: "darwin",
    });
    expect(doc.ok).toBe(true);
    const byComp = Object.fromEntries(doc.checks.map((c) => [c.component, c.status]));
    expect(byComp.store).toBe("ok");
    expect(byComp.antigravity).toBe("ok");
    expect(byComp.codex).toBe("ok");
    expect(byComp.qoder).toBe("warn");
  });

  test("installs Codex as a native plugin via codex CLI and cleans up legacy standalone MCP/Skill", () => {
    const root = makeTempDir();
    const homeDir = path.join(root, "home");
    const wikiDir = path.join(homeDir, ".wiki-mem");
    const binPath = makeFakeBinary(root);
    const repoRoot = path.resolve(import.meta.dir, "..");
    new WikiEngine(wikiDir).init();

    // Seed legacy standalone Codex MCP + Skill
    fs.mkdirSync(path.join(homeDir, ".codex", "skills", "wiki-mem"), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, ".codex", "skills", "wiki-mem", "SKILL.md"),
      "legacy skill",
      "utf8",
    );
    fs.writeFileSync(
      path.join(homeDir, ".codex", "config.toml"),
      `[mcp_servers.magpie]\nurl = "http://localhost"\n\n[mcp_servers.wiki_mem]\ncommand = "/old/wiki-mem"\nargs = ["mcp"]\n`,
      "utf8",
    );

    // Fake `codex` CLI simulating `plugin marketplace add`, `plugin remove`, and `plugin add`
    const isWin = process.platform === "win32";
    const fakeCodex = path.join(root, isWin ? "fake-codex.cmd" : "fake-codex");
    if (isWin) {
      fs.writeFileSync(
        fakeCodex,
        `@echo off\r\n` +
          `if "%1"=="plugin" if "%2"=="--help" exit /b 0\r\n` +
          `if "%1"=="plugin" if "%2"=="marketplace" if "%3"=="add" (\r\n` +
          `  >> "%CODEX_HOME%\\config.toml" echo.\r\n` +
          `  >> "%CODEX_HOME%\\config.toml" echo [marketplaces.${CODEX_MARKETPLACE_NAME}]\r\n` +
          `  >> "%CODEX_HOME%\\config.toml" echo source_type = "local"\r\n` +
          `  exit /b 0\r\n` +
          `)\r\n` +
          `if "%1"=="plugin" if "%2"=="remove" exit /b 0\r\n` +
          `if "%1"=="plugin" if "%2"=="add" (\r\n` +
          `  mkdir "%CODEX_HOME%\\plugins\\cache\\${CODEX_MARKETPLACE_NAME}\\wiki-mem\\0.2.1" 2>nul\r\n` +
          `  >> "%CODEX_HOME%\\config.toml" echo.\r\n` +
          `  >> "%CODEX_HOME%\\config.toml" echo [plugins."${CODEX_PLUGIN_SELECTOR}"]\r\n` +
          `  >> "%CODEX_HOME%\\config.toml" echo enabled = true\r\n` +
          `  exit /b 0\r\n` +
          `)\r\n` +
          `exit /b 1\r\n`,
        "utf8",
      );
    } else {
      fs.writeFileSync(
        fakeCodex,
        `#!/bin/sh
if [ "$1" = "plugin" ] && [ "$2" = "--help" ]; then
  exit 0
fi
if [ "$1" = "plugin" ] && [ "$2" = "marketplace" ] && [ "$3" = "add" ]; then
  printf '\\n[marketplaces.${CODEX_MARKETPLACE_NAME}]\\nsource_type = "local"\\nsource = "%s"\\n' "$4" >> "$CODEX_HOME/config.toml"
  exit 0
fi
if [ "$1" = "plugin" ] && [ "$2" = "remove" ]; then
  exit 0
fi
if [ "$1" = "plugin" ] && [ "$2" = "add" ]; then
  mkdir -p "$CODEX_HOME/plugins/cache/${CODEX_MARKETPLACE_NAME}/wiki-mem/0.2.1"
  printf '\\n[plugins."${CODEX_PLUGIN_SELECTOR}"]\\nenabled = true\\n' >> "$CODEX_HOME/config.toml"
  exit 0
fi
exit 1
`,
        "utf8",
      );
      fs.chmodSync(fakeCodex, 0o755);
    }

    const res = installCodex({
      binaryPath: binPath,
      repoRoot,
      homeDir,
      wikiDir,
      codexBin: fakeCodex,
    });
    expect(res.mode).toBe("native-plugin");
    expect(res.pluginSelector).toBe(CODEX_PLUGIN_SELECTOR);
    expect(res.legacyCleaned).toEqual({
      removedStandaloneMcp: true,
      removedStandaloneSkill: true,
    });
    expect(fs.existsSync(path.join(homeDir, ".codex", "skills", "wiki-mem"))).toBe(false);

    const toml = fs.readFileSync(path.join(homeDir, ".codex", "config.toml"), "utf8");
    expect(toml).toContain("[mcp_servers.magpie]");
    expect(toml).not.toContain("[mcp_servers.wiki_mem]");
    expect(toml).toContain(`[plugins."${CODEX_PLUGIN_SELECTOR}"]`);

    const doctor = runDoctor({ rootDir: wikiDir, homeDir, qoderBin: "nonexistent-qoder-bin" });
    const codexCheck = doctor.checks.find((c) => c.component === "codex");
    expect(codexCheck?.status).toBe("ok");
    expect(codexCheck?.detail).toContain("Native plugin");
  });

  test("losslessly merges CodeBuddy & WorkBuddy configs, auto-detects ~/.workbuddy, and verifies with doctor", () => {
    const root = makeTempDir();
    const homeDir = path.join(root, "home");
    const wikiDir = path.join(homeDir, ".wiki-mem");
    const distDir = path.join(root, "dist");
    const binPath = makeFakeBinary(root);
    const repoRoot = path.resolve(import.meta.dir, "..");
    new WikiEngine(wikiDir).init();

    // Seed existing ~/.codebuddy and ~/.workbuddy configs (like real host with magpie + tokentracker)
    for (const [dirName, source] of [
      [".codebuddy", "codebuddy"],
      [".workbuddy", "workbuddy"],
    ] as const) {
      const dir = path.join(homeDir, dirName);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, "mcp.json"),
        JSON.stringify(
          {
            mcpServers: {
              magpie: { type: "http", url: `http://127.0.0.1:3425/mcp/magpie/hub/${source}` },
            },
          },
          null,
          2,
        ),
        "utf8",
      );
      fs.writeFileSync(
        path.join(dir, "settings.json"),
        JSON.stringify(
          {
            enabledPlugins: { "docx@codebuddy-plugins-official": true },
            hooks: {
              SessionEnd: [
                { hooks: [{ type: "command", command: `notify.cjs --source=${source}` }] },
              ],
            },
          },
          null,
          2,
        ),
        "utf8",
      );
    }

    // Unit-check lossless merger & removal helpers
    const existingSettings = fs.readFileSync(path.join(homeDir, ".codebuddy", "settings.json"), "utf8");
    const merged1 = mergeCodebuddySettingsJson(existingSettings, "/opt/bin/wiki-mem", "codebuddy", "darwin");
    expect(merged1.changed).toBe(true);
    const merged2 = mergeCodebuddySettingsJson(merged1.content, "/opt/bin/wiki-mem", "codebuddy", "darwin");
    expect(merged2.changed).toBe(false);
    const removedHooks = removeCodebuddySettingsHooksJson(merged1.content);
    expect(removedHooks.changed).toBe(true);
    const parsedRemovedHooks = JSON.parse(removedHooks.content);
    expect(parsedRemovedHooks.hooks.SessionEnd.length).toBe(1);
    expect(parsedRemovedHooks.hooks.SessionStart.length).toBe(0);

    const existingMcp = fs.readFileSync(path.join(homeDir, ".codebuddy", "mcp.json"), "utf8");
    const mcpMerged1 = mergeCodebuddyMcpJson(existingMcp, "/opt/bin/wiki-mem", "codebuddy");
    expect(mcpMerged1.changed).toBe(true);
    const mcpMerged2 = mergeCodebuddyMcpJson(mcpMerged1.content, "/opt/bin/wiki-mem", "codebuddy");
    expect(mcpMerged2.changed).toBe(false);
    const removedMcp = removeCodebuddyMcpJson(mcpMerged1.content);
    expect(removedMcp.changed).toBe(true);
    expect(JSON.parse(removedMcp.content).mcpServers.magpie).toBeDefined();
    expect(JSON.parse(removedMcp.content).mcpServers["wiki-mem"]).toBeUndefined();

    // Auto install should configure BOTH ~/.codebuddy and ~/.workbuddy plus optional bundle
    const res = installCodebuddy({
      binaryPath: binPath,
      repoRoot,
      bundleDir: path.join(distDir, "codebuddy"),
      homeDir,
      wikiDir,
      variant: "auto",
    });
    expect(res.targets.map((t) => t.variant)).toEqual(["codebuddy", "workbuddy"]);
    expect(fs.existsSync(path.join(distDir, "codebuddy", ".codebuddy-plugin", "plugin.json"))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(distDir, "codebuddy", "hooks", "hooks.json"))).toBe(true);

    for (const target of res.targets) {
      expect(target.mcpChanged).toBe(true);
      expect(target.mcpBackupPath).toBeTruthy();
      expect(target.settingsChanged).toBe(true);
      expect(target.settingsBackupPath).toBeTruthy();
      expect(fs.existsSync(target.skillPath)).toBe(true);

      const mcp = JSON.parse(fs.readFileSync(target.mcpPath, "utf8"));
      expect(mcp.mcpServers.magpie).toBeDefined();
      expect(mcp.mcpServers["wiki-mem"].args).toEqual(["mcp", "--source", target.variant]);

      const settings = JSON.parse(fs.readFileSync(target.settingsPath, "utf8"));
      expect(settings.enabledPlugins["docx@codebuddy-plugins-official"]).toBe(true);
      expect(settings.hooks.SessionEnd.length).toBe(1);
      expect(settings.hooks.SessionStart.length).toBe(1);
      expect(settings.hooks.PostToolUse.length).toBe(1);
      expect(settings.hooks.SessionStart[0].hooks[0].command).toContain(
        `--harness ${target.variant} --event session-start`,
      );
    }

    // Re-running is strictly idempotent
    const secondRun = installCodebuddy({
      binaryPath: binPath,
      repoRoot,
      homeDir,
      wikiDir,
      variant: "auto",
    });
    for (const target of secondRun.targets) {
      expect(target.mcpChanged).toBe(false);
      expect(target.settingsChanged).toBe(false);
    }

    // Doctor reports both codebuddy and workbuddy as ok
    const doctor = runDoctor({ rootDir: wikiDir, homeDir, qoderBin: "nonexistent-qoder-bin" });
    const byComp = Object.fromEntries(doctor.checks.map((c) => [c.component, c.status]));
    expect(byComp.codebuddy).toBe("ok");
    expect(byComp.workbuddy).toBe("ok");
  });

  test("generates Windows (.exe) configs for Antigravity, Codex, Qoder, CodeBuddy and validates via doctor", () => {
    const root = makeTempDir();
    const homeDir = path.join(root, "home");
    const wikiDir = path.join(homeDir, ".wiki-mem");
    const distDir = path.join(root, "dist");
    const binPath = makeFakeBinary(root);
    const repoRoot = path.resolve(import.meta.dir, "..");
    new WikiEngine(wikiDir).init();

    // Antigravity on Windows: no /usr/bin/env, uses bin/wiki-mem.exe + direct command + .\bin\wiki-mem.exe hook
    const agy = installAntigravity({
      binaryPath: binPath,
      repoRoot,
      bundleDir: path.join(distDir, "antigravity-win"),
      homeDir,
      platform: "win32",
    });
    expect(fs.existsSync(path.join(agy.installedDir!, "bin", "wiki-mem.exe"))).toBe(true);
    const agyInstalledMcp = JSON.parse(
      fs.readFileSync(path.join(agy.installedDir!, "mcp_config.json"), "utf8"),
    );
    expect(agyInstalledMcp.mcpServers["wiki-mem"].command).toContain("wiki-mem.exe");
    expect(agyInstalledMcp.mcpServers["wiki-mem"].command).not.toBe("/usr/bin/env");
    expect(agyInstalledMcp.mcpServers["wiki-mem"].args).toEqual(["mcp", "--source", "antigravity"]);
    expect(fs.existsSync(path.join(distDir, "antigravity-win", "rules", "AGENTS.md"))).toBe(true);

    const agyPortableMcp = JSON.parse(
      fs.readFileSync(path.join(distDir, "antigravity-win", "mcp_config.json"), "utf8"),
    );
    expect(agyPortableMcp.mcpServers["wiki-mem"].command).toBe("cmd.exe");
    expect(agyPortableMcp.mcpServers["wiki-mem"].args[1]).toBe("${PLUGIN_ROOT}\\bin\\wiki-mem.exe");

    const agyHooks = JSON.parse(fs.readFileSync(path.join(agy.installedDir!, "hooks.json"), "utf8"));
    expect(agyHooks["wiki-mem-facts"].SessionStart[0].command).toBe(
      ".\\bin\\wiki-mem.exe hook --harness antigravity --event session-start",
    );

    // Codex on Windows: uses wiki-mem.exe and preserves backslashes in hooks without escaping them
    const codex = installCodex({
      binaryPath: binPath,
      repoRoot,
      homeDir,
      wikiDir,
      codexBin: "nonexistent-codex-bin",
      platform: "win32",
    });
    expect(fs.existsSync(path.join(wikiDir, "bin", "wiki-mem.exe"))).toBe(true);
    const codexHooksRaw = fs.readFileSync(codex.hooksPath!, "utf8");
    const codexHooksParsed = JSON.parse(codexHooksRaw);
    expect(codexHooksParsed.hooks.SessionStart[0].hooks[0].command).toMatch(
      /wiki-mem\.exe"? hook --harness codex --event session-start/,
    );
    // Re-merging on Windows is idempotent (regex matches wiki-mem.exe even when quoted)
    const codexReMerged = mergeCodexHooksJson(codexHooksRaw, codex.installedBinaryPath!, "win32");
    expect(codexReMerged.changed).toBe(false);

    // Qoder bundle on Windows
    const qoder = installQoder({
      binaryPath: binPath,
      repoRoot,
      bundleDir: path.join(distDir, "qoder-win"),
      bundleOnly: true,
      platform: "win32",
    });
    const qoderMcp = JSON.parse(fs.readFileSync(path.join(qoder.bundleDir, ".mcp.json"), "utf8"));
    expect(qoderMcp.mcpServers["wiki-mem"].command).toBe("${QODER_PLUGIN_ROOT}/bin/wiki-mem.exe");

    // CodeBuddy on Windows (including path with spaces to verify quoted command detection in doctor)
    const spacedHome = path.join(root, "John Doe");
    const spacedWiki = path.join(spacedHome, ".wiki-mem");
    new WikiEngine(spacedWiki).init();
    const cb = installCodebuddy({
      binaryPath: binPath,
      repoRoot,
      homeDir: spacedHome,
      wikiDir: spacedWiki,
      variant: "codebuddy",
      platform: "win32",
    });
    const cbSettings = JSON.parse(fs.readFileSync(cb.targets[0]!.settingsPath, "utf8"));
    expect(cbSettings.hooks.SessionStart[0].hooks[0].command).toContain(
      'wiki-mem.exe" hook --harness codebuddy --event session-start',
    );
    const spacedDoctor = runDoctor({
      rootDir: spacedWiki,
      homeDir: spacedHome,
      qoderBin: "nonexistent-qoder-bin",
      platform: "win32",
    });
    expect(spacedDoctor.checks.find((c) => c.component === "codebuddy")?.status).toBe("ok");

    // Also install CodeBuddy into main homeDir for unified doctor check below
    installCodebuddy({
      binaryPath: binPath,
      repoRoot,
      homeDir,
      wikiDir,
      variant: "codebuddy",
      platform: "win32",
    });

    // Doctor on Windows validates bin/wiki-mem.exe, Codex .exe hooks, and CodeBuddy
    const doctor = runDoctor({
      rootDir: wikiDir,
      homeDir,
      qoderBin: "nonexistent-qoder-bin",
      platform: "win32",
    });
    expect(doctor.ok).toBe(true);
    const byComp = Object.fromEntries(doctor.checks.map((c) => [c.component, c.status]));
    expect(byComp.antigravity).toBe("ok");
    expect(byComp.codex).toBe("ok");
    expect(byComp.codebuddy).toBe("ok");
  });

  test("embedded standalone SKILL.md and logo.svg stay in sync with shared/ assets outside repo root", () => {
    const emptyDir = makeTempDir("standalone-cwd-");
    const repoRoot = path.resolve(import.meta.dir, "..");
    const expectedSkill = fs.readFileSync(
      path.join(repoRoot, "shared", "skills", "wiki-mem", "SKILL.md"),
      "utf8",
    );
    const expectedLogo = fs.readFileSync(path.join(repoRoot, "shared", "assets", "logo.svg"), "utf8");

    const origCwd = process.cwd();
    try {
      process.chdir(emptyDir);
      expect(resolveSkillContent(emptyDir)).toBe(expectedSkill);
      expect(resolveLogoSvg(emptyDir)).toBe(expectedLogo);
    } finally {
      process.chdir(origCwd);
    }
  });
});
