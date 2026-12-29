import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WikiEngine } from "../src/core/engine.js";
import { installAntigravity } from "../src/installer/antigravity.js";
import {
  CODEX_MARKETPLACE_NAME,
  CODEX_PLUGIN_SELECTOR,
  installCodex,
  mergeCodexHooksJson,
  mergeCodexMcpToml,
  removeCodexHooksJson,
  removeCodexMcpToml,
} from "../src/installer/codex.js";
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

    // 1. Antigravity
    const agy = installAntigravity({
      binaryPath: binPath,
      repoRoot,
      bundleDir: path.join(distDir, "antigravity"),
      homeDir,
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
    const doc = runDoctor({ rootDir: wikiDir, homeDir, qoderBin: "nonexistent-qoder-bin" });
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
    const fakeCodex = path.join(root, "fake-codex");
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
  mkdir -p "$CODEX_HOME/plugins/cache/${CODEX_MARKETPLACE_NAME}/wiki-mem/0.2.0"
  printf '\\n[plugins."${CODEX_PLUGIN_SELECTOR}"]\\nenabled = true\\n' >> "$CODEX_HOME/config.toml"
  exit 0
fi
exit 1
`,
      "utf8",
    );
    fs.chmodSync(fakeCodex, 0o755);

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
});
