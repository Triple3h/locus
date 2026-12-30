import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WikiMcpServer } from "../src/mcp/server.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix = "wiki-mem-mcp-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("MCP server protocol & 5-tool contract", () => {
  test("handles initialize, notifications, tools/list, and full CRUD lifecycle with index/log consistency", () => {
    const root = makeTempDir();
    const server = new WikiMcpServer(root, "qoder");

    // 1. initialize (non-UI harness omits resources capability)
    const initResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", clientInfo: { name: "test", version: "1.0" } },
    });
    expect(initResp?.id).toBe(1);
    const initResult = initResp?.result as {
      protocolVersion: string;
      capabilities: Record<string, unknown>;
    };
    expect(initResult.protocolVersion).toBe("2025-03-26");
    expect(initResult.capabilities.resources).toBeUndefined();

    // 2. notification returns null (no response)
    expect(
      server.handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }),
    ).toBeNull();

    // 3. tools/list returns exact 5 mem_* tools for non-UI harness (qoder/codex)
    const listResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const tools = (listResp?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.map((t) => t.name)).toEqual([
      "mem_index",
      "mem_get",
      "mem_search",
      "mem_upsert",
      "mem_delete",
    ]);

    // 4. mem_upsert creates fact & updates index.md + log.md + FTS5
    const upsertResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "mem_upsert",
        arguments: {
          path: "facts/maven.md",
          title: "内网 Maven 配置",
          summary: "Nexus 镜像地址与 settings-corp.xml",
          content: "使用 `mvn -s ~/.m2/settings-corp.xml test`。",
          meta: {
            tags: ["maven", "java"],
            triggers: { files: ["pom.xml"], errorPatterns: ["Could not transfer artifact"] },
          },
        },
      },
    });
    const upsertPayload = JSON.parse(
      (upsertResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(upsertPayload.action).toBe("created");
    expect(upsertPayload.warnings).toEqual([]);

    // 5. mem_index sees the new entry
    const indexResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "mem_index", arguments: { kind: "fact" } },
    });
    const indexPayload = JSON.parse(
      (indexResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(indexPayload.count).toBe(1);
    expect(indexPayload.entries[0]?.path).toBe("facts/maven.md");

    // 6. mem_search finds Chinese + English query
    const searchResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "mem_search", arguments: { query: "内网 Maven" } },
    });
    const searchPayload = JSON.parse(
      (searchResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(searchPayload.count).toBe(1);
    expect(searchPayload.results[0]?.path).toBe("facts/maven.md");

    // 7. mem_get reads exact file and rejects traversal
    const getResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "mem_get", arguments: { path: "facts/maven.md" } },
    });
    const getPayload = JSON.parse(
      (getResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(getPayload.content).toContain("settings-corp.xml");

    const badGet = server.handleMessage({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "mem_get", arguments: { path: "../../etc/passwd" } },
    });
    expect((badGet?.result as { isError?: boolean }).isError).toBe(true);

    // 8. mem_delete soft-deletes and syncs index.md, log.md, and FTS5
    const delResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: {
        name: "mem_delete",
        arguments: { path: "facts/maven.md", reason: "migrated to gradle" },
      },
    });
    const delPayload = JSON.parse(
      (delResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(delPayload.trashPath).toMatch(/^\.trash\//);
    expect(fs.existsSync(path.join(root, delPayload.trashPath))).toBe(true);
    expect(fs.readFileSync(path.join(root, "index.md"), "utf8")).toContain("## Facts (0)");
    expect(fs.readFileSync(path.join(root, "log.md"), "utf8")).toContain(
      "delete | facts/maven.md | source=qoder",
    );

    const searchAfterDelete = server.handleMessage({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "mem_search", arguments: { query: "Maven" } },
    });
    const afterPayload = JSON.parse(
      (searchAfterDelete?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(afterPayload.count).toBe(0);
  });

  test("stdio transport works end-to-end via CLI subprocess", () => {
    const root = makeTempDir();
    const messages = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "mem_upsert",
          arguments: {
            path: "wiki/stdio-check.md",
            title: "Stdio Transport Check",
            summary: "Verifies CLI MCP stdio",
            content: "Hello MCP",
            meta: { invalidate_when: "test only" },
          },
        },
      },
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "mem_search", arguments: { query: "Stdio" } },
      },
    ];

    const proc = spawnSync(
      process.execPath,
      ["run", "src/cli.ts", "mcp", "--source", "qoder", "--dir", root],
      {
        cwd: path.resolve(import.meta.dir, ".."),
        input: `${messages.map((m) => JSON.stringify(m)).join("\n")}\n`,
        encoding: "utf8",
      },
    );

    expect(proc.status).toBe(0);
    const lines = proc.stdout
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { id: number; result?: unknown });
    expect(lines.map((l) => l.id)).toEqual([1, 2, 3, 4]);
    const searchText = (lines[3]?.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(JSON.parse(searchText).count).toBe(1);
  });

  test("Antigravity MCP App exposes UI resource, global/aux_pane entrypoints, and app-only CRUD tools", () => {
    const root = makeTempDir();
    const server = new WikiMcpServer(root, "antigravity");

    // 1. initialize advertises resources capability
    const initResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    });
    const caps = (initResp?.result as { capabilities: Record<string, unknown> }).capabilities;
    expect(caps.resources).toBeDefined();

    // 2. resources/list & resources/read return text/html;profile=mcp-app
    const resList = server.handleMessage({ jsonrpc: "2.0", id: 2, method: "resources/list" });
    const resources = (resList?.result as { resources: Array<{ uri: string; mimeType: string }> })
      .resources;
    expect(resources).toHaveLength(1);
    expect(resources[0]?.uri).toBe("ui://wiki-mem/vault.html");
    expect(resources[0]?.mimeType).toBe("text/html;profile=mcp-app");

    const resRead = server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: "ui://wiki-mem/vault.html" },
    });
    const htmlContent = (
      resRead?.result as { contents: Array<{ uri: string; mimeType: string; text: string }> }
    ).contents[0];
    expect(htmlContent?.mimeType).toBe("text/html;profile=mcp-app");
    expect(htmlContent?.text).toContain("<!doctype html>");
    expect(htmlContent?.text.length).toBeGreaterThan(1000);

    // 3. tools/list includes mem_vault with Antigravity entrypoints and app-only ui_* tools
    const listResp = server.handleMessage({ jsonrpc: "2.0", id: 4, method: "tools/list" });
    const tools = (
      listResp?.result as { tools: Array<{ name: string; _meta?: Record<string, unknown> }> }
    ).tools;
    const vaultTool = tools.find((t) => t.name === "mem_vault");
    expect(vaultTool).toBeDefined();
    expect(vaultTool?._meta?.ui).toEqual({ resourceUri: "ui://wiki-mem/vault.html" });
    const agyMeta = vaultTool?._meta?.["com.google.antigravity/ui"] as {
      entrypoints: Array<{ type: string; title?: string }>;
    };
    expect(agyMeta.entrypoints.map((e) => e.type)).toEqual(["global", "aux_pane"]);

    const appOnlyTools = tools.filter((t) => t.name.startsWith("ui_"));
    expect(appOnlyTools.length).toBe(11);
    for (const t of appOnlyTools) {
      expect(t._meta?.ui).toEqual({ visibility: ["app"] });
    }

    // 4. Entrypoint call with empty {} works cleanly on an empty Vault
    const openResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "mem_vault", arguments: {} },
    });
    const openStructured = (openResp?.result as { structuredContent: Record<string, unknown> })
      .structuredContent;
    expect(openStructured.counts).toEqual({ facts: 0, wiki: 0, raw: 0 });

    // 5. Save, get, search, lint, config update, and soft-delete via app-only tools
    const saveResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "ui_doc_save",
        arguments: {
          path: "facts/docker.md",
          title: "Internal Docker Registry",
          summary: "Corp mirror and buildx settings",
          content: "Use `registry.corp.local`.",
          meta: { tags: ["docker"], triggers: { files: ["Dockerfile"] } },
        },
      },
    });
    const saveStructured = (saveResp?.result as { structuredContent: Record<string, unknown> })
      .structuredContent;
    expect(saveStructured.action).toBe("created");

    const getResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "ui_doc_get", arguments: { path: "facts/docker.md" } },
    });
    const getStructured = (getResp?.result as { structuredContent: Record<string, unknown> })
      .structuredContent;
    expect(getStructured.title).toBe("Internal Docker Registry");
    expect(String(getStructured.fileUri)).toStartWith("file://");

    const cfgResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "ui_config_update", arguments: { recallMode: "strict" } },
    });
    const cfgStructured = (cfgResp?.result as {
      structuredContent: { config: { recallMode: string }; snapshot: { recentLog: Array<{ action?: string; source?: string }> } };
    }).structuredContent;
    expect(cfgStructured.config.recallMode).toBe("strict");
    expect(cfgStructured.snapshot.recentLog[0]?.action).toBe("config");
    expect(cfgStructured.snapshot.recentLog[0]?.source).toBe("antigravity-ui");

    const delResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: {
        name: "ui_doc_delete",
        arguments: { path: "facts/docker.md", reason: "cleanup test" },
      },
    });
    const delStructured = (delResp?.result as {
      structuredContent: {
        deleted: { trashPath: string };
        snapshot: {
          counts: { facts: number };
          trashItems: Array<{ trashPath: string; originalPath: string; reason?: string }>;
        };
      };
    }).structuredContent;
    expect(delStructured.snapshot.counts.facts).toBe(0);
    expect(delStructured.snapshot.trashItems).toHaveLength(1);
    expect(delStructured.snapshot.trashItems[0]?.originalPath).toBe("facts/docker.md");
    expect(delStructured.snapshot.trashItems[0]?.reason).toBe("cleanup test");

    // 6. Inspect and restore from Trash via app-only tools, syncing index/FTS5/log
    const trashPath = delStructured.deleted.trashPath;
    const trashGetResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "ui_trash_get", arguments: { trashPath } },
    });
    const trashGetStructured = (trashGetResp?.result as {
      structuredContent: { title: string; body: string; reason?: string };
    }).structuredContent;
    expect(trashGetStructured.title).toBe("Internal Docker Registry");
    expect(trashGetStructured.body).toContain("registry.corp.local");
    expect(trashGetStructured.reason).toBe("cleanup test");

    const restoreResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "ui_trash_restore", arguments: { trashPath } },
    });
    const restoreStructured = (restoreResp?.result as {
      structuredContent: {
        restored: { restoredPath: string };
        snapshot: {
          counts: { facts: number };
          trashItems: unknown[];
          recentLog: Array<{ action?: string }>;
        };
      };
    }).structuredContent;
    expect(restoreStructured.restored.restoredPath).toBe("facts/docker.md");
    expect(restoreStructured.snapshot.counts.facts).toBe(1);
    expect(restoreStructured.snapshot.trashItems).toHaveLength(0);
    expect(restoreStructured.snapshot.recentLog[0]?.action).toBe("restore");

    // Search works again after restore
    const searchAfterRestore = server.handleMessage({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: { name: "ui_vault_search", arguments: { query: "Docker" } },
    });
    const searchStructured = (searchAfterRestore?.result as {
      structuredContent: { results: Array<{ path: string }> };
    }).structuredContent;
    expect(searchStructured.results[0]?.path).toBe("facts/docker.md");

    // Delete again and empty trash permanently
    server.handleMessage({
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: {
        name: "ui_doc_delete",
        arguments: { path: "facts/docker.md", reason: "retire permanently" },
      },
    });
    const emptyResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 14,
      method: "tools/call",
      params: { name: "ui_trash_empty", arguments: { expiredOnly: false } },
    });
    const emptyStructured = (emptyResp?.result as {
      structuredContent: {
        removed: number;
        snapshot: { trashItems: unknown[]; recentLog: Array<{ action?: string }> };
      };
    }).structuredContent;
    expect(emptyStructured.removed).toBe(1);
    expect(emptyStructured.snapshot.trashItems).toHaveLength(0);
    expect(emptyStructured.snapshot.recentLog[0]?.action).toBe("purge");
  });

  test("Qoder Desktop dynamically negotiates MCP Apps via initialize capability while Qoder CLI stays 5-tool lean", () => {
    const root = makeTempDir();
    const server = new WikiMcpServer(root, "qoder");

    // Simulate Qoder Desktop initialize advertising io.modelcontextprotocol/ui
    const initResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {
          extensions: {
            "io.modelcontextprotocol/ui": {
              mimeTypes: ["text/html;profile=mcp-app"],
            },
          },
        },
      },
    });
    const initResult = initResp?.result as {
      protocolVersion: string;
      capabilities: Record<string, unknown>;
    };
    expect(initResult.protocolVersion).toBe("2025-11-25");
    expect(initResult.capabilities.resources).toBeDefined();

    // tools/list returns mem_vault with qoder/ui global entrypoint, app-only visibility, and light/dark icons
    const listResp = server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = (
      listResp?.result as {
        tools: Array<{
          name: string;
          icons?: Array<{ theme: string; src: string; mimeType: string; sizes?: string[] }>;
          _meta?: Record<string, unknown>;
        }>;
      }
    ).tools;
    const vaultTool = tools.find((t) => t.name === "mem_vault");
    expect(vaultTool).toBeDefined();
    expect(vaultTool?.icons?.map((i) => i.theme)).toEqual(["light", "dark"]);
    for (const icon of vaultTool?.icons ?? []) {
      expect(icon.mimeType).toBe("image/png");
      expect(icon.sizes).toEqual(["40x40"]);
      expect(icon.src.startsWith("data:image/png;base64,")).toBe(true);
    }
    expect(vaultTool?._meta?.ui).toEqual({
      resourceUri: "ui://wiki-mem/vault.html",
      visibility: ["app"],
    });
    expect(vaultTool?._meta?.["qoder/ui"]).toEqual({
      entrypoints: [{ type: "global" }],
    });

    // resources/read returns qoder/ui fullscreen display mode metadata
    const readResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: "ui://wiki-mem/vault.html" },
    });
    const content = (
      readResp?.result as {
        contents: Array<{ mimeType: string; _meta?: Record<string, unknown> }>;
      }
    ).contents[0];
    expect(content?.mimeType).toBe("text/html;profile=mcp-app");
    expect(content?._meta?.["qoder/ui"]).toEqual({
      availableDisplayModes: ["fullscreen"],
      preferredDisplayMode: "fullscreen",
    });
  });

  test("mem_get returns revision and mem_upsert enforces expected_revision, preserves verified_at, and warns on large content shrinkage", () => {
    const root = makeTempDir();
    const server = new WikiMcpServer(root, "codex");

    const initResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    const instructions = (initResp?.result as { instructions?: string }).instructions ?? "";
    expect(instructions).toContain("Proactive discovery");
    expect(instructions).toContain("simple check");
    expect(instructions).toContain("Do not query just to suggest");
    expect(instructions).toContain("requested or approved");
    expect(instructions).toContain("expected_revision");

    const longBody = Array.from({ length: 12 }, (_, i) => `- Detail line ${i + 1}`).join("\n");
    const createResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "mem_upsert",
        arguments: {
          path: "wiki/gradle-cache.md",
          title: "Gradle Cache Pitfall",
          summary: "Clear stale build cache after plugin upgrade",
          content: longBody,
          expected_revision: "absent",
          meta: {
            invalidate_when: "Gradle >= 9.2",
            verified_at: "2026-07-10",
          },
        },
      },
    });
    const created = JSON.parse(
      (createResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(created.action).toBe("created");
    expect(created.revision).toMatch(/^[0-9a-f]{12}$/);

    // mem_get returns matching revision
    const getResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "mem_get", arguments: { path: "wiki/gradle-cache.md" } },
    });
    const got = JSON.parse(
      (getResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(got.revision).toBe(created.revision);

    // Wrong expected_revision is rejected with isError=true
    const conflictResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "mem_upsert",
        arguments: {
          path: "wiki/gradle-cache.md",
          title: "Gradle Cache Pitfall",
          summary: "Overwrite",
          content: "Oops",
          expected_revision: "000000000000",
        },
      },
    });
    expect((conflictResp?.result as { isError?: boolean }).isError).toBe(true);
    expect(
      (conflictResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    ).toContain("Revision conflict");

    // Shrinking 12 lines down to 3 lines emits SIGNIFICANT_CONTENT_REMOVAL and preserves verified_at
    const shrinkResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "mem_upsert",
        arguments: {
          path: "wiki/gradle-cache.md",
          title: "Gradle Cache Pitfall",
          summary: "Shortened summary",
          content: "Line 1\nLine 2\nLine 3",
          expected_revision: got.revision,
        },
      },
    });
    const shrunk = JSON.parse(
      (shrinkResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(shrunk.action).toBe("updated");
    expect(shrunk.warnings.map((w: { code: string }) => w.code)).toContain(
      "SIGNIFICANT_CONTENT_REMOVAL",
    );

    const afterGet = server.handleMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "mem_get", arguments: { path: "wiki/gradle-cache.md" } },
    });
    const afterText = JSON.parse(
      (afterGet?.result as { content: Array<{ text: string }> }).content[0]!.text,
    ).content as string;
    expect(afterText).toContain("verified_at: 2026-07-10");
  });

  test("Codex enables MCP App Vault UI by default with SEP-1865 and OpenAI metadata, and supports --no-ui opt-out", () => {
    const root = makeTempDir();
    const server = new WikiMcpServer(root, "codex");

    const initResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    });
    const caps = (initResp?.result as { capabilities: Record<string, unknown> }).capabilities;
    expect(caps.resources).toBeDefined();

    const listResp = server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = (
      listResp?.result as {
        tools: Array<{
          name: string;
          icons?: Array<{ theme: string }>;
          _meta?: Record<string, unknown>;
        }>;
      }
    ).tools;
    const vaultTool = tools.find((t) => t.name === "mem_vault");
    expect(vaultTool).toBeDefined();
    expect(vaultTool?.icons?.map((i) => i.theme)).toEqual(["light", "dark"]);
    expect(vaultTool?._meta?.ui).toEqual({ resourceUri: "ui://wiki-mem/vault.html" });
    expect(vaultTool?._meta?.["ui/resourceUri"]).toBe("ui://wiki-mem/vault.html");
    expect(vaultTool?._meta?.["openai/outputTemplate"]).toBe("ui://wiki-mem/vault.html");
    expect(vaultTool?._meta?.["openai/ui"]).toEqual({
      entrypoints: [{ type: "global" }],
    });
    expect(vaultTool?._meta?.["com.google.antigravity/ui"]).toBeUndefined();

    const appOnlyTools = tools.filter((t) => t.name.startsWith("ui_"));
    expect(appOnlyTools.length).toBe(11);
    for (const t of appOnlyTools) {
      expect(t._meta?.["openai/visibility"]).toBe("private");
    }

    const readResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: "ui://wiki-mem/vault.html" },
    });
    const html = (
      readResp?.result as {
        contents: Array<{ mimeType: string; text: string; _meta?: Record<string, unknown> }>;
      }
    ).contents[0];
    expect(html?.mimeType).toBe("text/html;profile=mcp-app");
    expect(html?.text).toContain("<!doctype html>");
    expect(html?._meta?.["openai/ui"]).toEqual({
      availableDisplayModes: ["inline", "fullscreen"],
      preferredDisplayMode: "fullscreen",
    });

    // Explicit opt-out (--no-ui) keeps 5-tool lean mode
    const leanServer = new WikiMcpServer(root, "codex", { enableUi: false });
    const leanTools = (
      leanServer.handleMessage({ jsonrpc: "2.0", id: 4, method: "tools/list" })?.result as {
        tools: Array<{ name: string }>;
      }
    ).tools;
    expect(leanTools.map((t) => t.name)).toEqual([
      "mem_index",
      "mem_get",
      "mem_search",
      "mem_upsert",
      "mem_delete",
    ]);
  });

  test("mem_index and mem_search expose invalidate_when, verified_at, and stale flag for applicability triage", () => {
    const root = makeTempDir();
    const server = new WikiMcpServer(root, "qoder");

    server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "mem_upsert",
        arguments: {
          path: "wiki/legacy-grpc.md",
          title: "Legacy gRPC ARM64 Workaround",
          summary: "Set TARGET_ARCH=arm64 on Apple Silicon",
          content: "Required for gRPC 1.4.x native compilation.",
          meta: {
            tags: ["grpc", "arm64"],
            invalidate_when: "gRPC upgraded to >= 1.5.0",
            verified_at: "2020-01-01",
          },
        },
      },
    });
    server.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "mem_upsert",
        arguments: {
          path: "wiki/current-grpc.md",
          title: "Current gRPC Timeout Note",
          summary: "Configure keepalive_time_ms for corp proxy",
          content: "Set keepalive_time_ms=30000 behind internal L4 proxy.",
          meta: {
            tags: ["grpc"],
            invalidate_when: "Proxy migrates to HTTP/3",
          },
        },
      },
    });

    const indexResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "mem_index", arguments: { kind: "wiki" } },
    });
    const indexPayload = JSON.parse(
      (indexResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    ) as { entries: Array<Record<string, unknown>> };
    const staleIdx = indexPayload.entries.find((e) => e.path === "wiki/legacy-grpc.md");
    const freshIdx = indexPayload.entries.find((e) => e.path === "wiki/current-grpc.md");
    expect(staleIdx?.invalidate_when).toBe("gRPC upgraded to >= 1.5.0");
    expect(staleIdx?.verified_at).toBe("2020-01-01");
    expect(staleIdx?.stale).toBe(true);
    expect(freshIdx?.invalidate_when).toBe("Proxy migrates to HTTP/3");
    expect(freshIdx?.stale).toBeUndefined();

    const searchResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "mem_search", arguments: { query: "gRPC", kind: "wiki" } },
    });
    const searchPayload = JSON.parse(
      (searchResp?.result as { content: Array<{ text: string }> }).content[0]!.text,
    ) as { results: Array<Record<string, unknown>> };
    const staleSearch = searchPayload.results.find((r) => r.path === "wiki/legacy-grpc.md");
    const freshSearch = searchPayload.results.find((r) => r.path === "wiki/current-grpc.md");
    expect(staleSearch?.invalidate_when).toBe("gRPC upgraded to >= 1.5.0");
    expect(staleSearch?.verified_at).toBe("2020-01-01");
    expect(staleSearch?.stale).toBe(true);
    expect(freshSearch?.invalidate_when).toBe("Proxy migrates to HTTP/3");
    expect(freshSearch?.stale).toBeUndefined();
  });
});
