import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WikiEngine } from "../src/core/engine.js";
import { installAntigravity } from "../src/installer/antigravity.js";
import {
  installCodex,
  mergeCodexHooksJson,
  mergeCodexMcpToml,
  removeCodexHooksJson,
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

    // 3. Codex full isolated install
    const codex = installCodex({
      binaryPath: binPath,
      repoRoot,
      bundleDir: path.join(distDir, "codex"),
      homeDir,
      wikiDir,
    });
    expect(codex.hooksChanged).toBe(true);
    expect(codex.hooksBackupPath).toBeTruthy();
    expect(fs.existsSync(codex.hooksBackupPath!)).toBe(true);
    expect(codex.configTomlChanged).toBe(true);
    expect(codex.configTomlBackupPath).toBeTruthy();
    expect(fs.existsSync(codex.skillPath!)).toBe(true);

    // 4. Doctor checks isolated homeDir
    const doc = runDoctor({ rootDir: wikiDir, homeDir, qoderBin: "nonexistent-qoder-bin" });
    expect(doc.ok).toBe(true);
    const byComp = Object.fromEntries(doc.checks.map((c) => [c.component, c.status]));
    expect(byComp.store).toBe("ok");
    expect(byComp.antigravity).toBe("ok");
    expect(byComp.codex).toBe("ok");
    expect(byComp.qoder).toBe("warn");
  });
});
