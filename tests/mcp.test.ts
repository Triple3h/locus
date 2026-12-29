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
    const server = new WikiMcpServer(root, "antigravity");

    // 1. initialize
    const initResp = server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", clientInfo: { name: "test", version: "1.0" } },
    });
    expect(initResp?.id).toBe(1);
    expect((initResp?.result as { protocolVersion: string }).protocolVersion).toBe("2025-03-26");

    // 2. notification returns null (no response)
    expect(
      server.handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }),
    ).toBeNull();

    // 3. tools/list returns exact 5 mem_* tools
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
      "delete | facts/maven.md | source=antigravity",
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
});
