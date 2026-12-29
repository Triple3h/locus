import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WikiEngine } from "../src/core/engine.js";
import { regenerateIndexMd } from "../src/core/indexer.js";
import { openSqlite } from "../src/core/sqlite.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix = "wiki-mem-index-"): string {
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

describe("indexer, index.md, log.md & FTS5 search", () => {
  test("regenerates index.md idempotently and records append-only audit logs", () => {
    const root = makeTempDir();
    const engine = new WikiEngine(root);
    engine.init();

    engine.upsert({
      path: "facts/maven.md",
      title: "内网 Maven 源配置",
      summary: "Nexus 私有镜像地址与 settings-corp.xml",
      content: "使用 `mvn -s ~/.m2/settings-corp.xml test` 进行离线构建。",
      meta: {
        tags: ["maven", "java"],
        triggers: { files: ["pom.xml"] },
        source: "antigravity",
      },
    });

    engine.upsert({
      path: "wiki/grpc-arm64.md",
      title: "macOS arm64 gRPC 构建暗坑",
      summary: "必须指定 TARGET_ARCH 并避开 1.4.x",
      content: "在 Apple Silicon 上构建 gRPC 原生扩展时需要设置 TARGET_ARCH=arm64。",
      meta: {
        tags: ["macos", "arm64", "grpc"],
        invalidate_when: "gRPC SDK >= 1.5.0",
        source: "qoder",
      },
    });

    const indexPath = path.join(root, "index.md");
    const firstIndex = fs.readFileSync(indexPath, "utf8");
    expect(firstIndex).toContain("## Facts (1)");
    expect(firstIndex).toContain("## Wiki (1)");
    expect(firstIndex).toContain("`facts/maven.md`");
    expect(firstIndex).toContain("`wiki/grpc-arm64.md`");

    // Repeated regeneration must be strictly byte-identical / idempotent
    const secondRun = regenerateIndexMd(root);
    expect(secondRun.changed).toBe(false);
    expect(fs.readFileSync(indexPath, "utf8")).toBe(firstIndex);

    // log.md contains both upserts with sources
    const logContent = fs.readFileSync(path.join(root, "log.md"), "utf8");
    expect(logContent).toContain("upsert | facts/maven.md | source=antigravity");
    expect(logContent).toContain("upsert | wiki/grpc-arm64.md | source=qoder");
  });

  test("supports English, Chinese (CJK), mixed queries, kind filtering, and special characters", () => {
    const root = makeTempDir();
    const engine = new WikiEngine(root);
    engine.init();

    engine.upsert({
      path: "facts/maven.md",
      title: "内网 Maven 源配置",
      summary: "使用内网 Nexus 私有镜像源加速构建",
      content: "配置 ~/.m2/settings-corp.xml 指向 nexus.internal.example",
      meta: { tags: ["maven", "java", "nexus"] },
    });
    engine.upsert({
      path: "wiki/docker-proxy.md",
      title: "Docker 镜像拉取超时排查",
      summary: "公司代理环境下需要配置 HTTP_PROXY",
      content: "当 docker pull 出现 i/o timeout 时检查 daemon.json 代理配置。",
      meta: { tags: ["docker", "proxy"], invalidate_when: "迁移到直连网络后删除" },
    });

    // 2-char Chinese query
    const cjk2 = engine.search("内网");
    expect(cjk2.length).toBe(1);
    expect(cjk2[0]?.path).toBe("facts/maven.md");

    // 3-char Chinese query
    const cjk3 = engine.search("镜像源");
    expect(cjk3.length).toBe(1);
    expect(cjk3[0]?.path).toBe("facts/maven.md");

    // Mixed Chinese + English
    const mixed = engine.search("内网 Maven");
    expect(mixed.length).toBe(1);
    expect(mixed[0]?.path).toBe("facts/maven.md");

    // English prefix & kind filtering
    const dock = engine.search("dock", "wiki");
    expect(dock.length).toBe(1);
    expect(dock[0]?.path).toBe("wiki/docker-proxy.md");
    expect(engine.search("dock", "fact")).toEqual([]);

    // Malformed FTS syntax characters must never throw
    expect(() => engine.search('"unclosed (quote: * AND OR')).not.toThrow();
  });

  test("auto-rebuilds SQLite FTS5 cache after deletion or corruption and syncs manual disk edits", () => {
    const root = makeTempDir();
    const engine = new WikiEngine(root);
    engine.init();

    engine.upsert({
      path: "facts/npm.md",
      title: "Internal npm Registry",
      summary: "Verdaccio internal registry",
      content: "Set registry=https://npm.internal.example/",
    });

    // Delete .cache/index.sqlite completely
    const dbPath = engine.fts.getDbPath();
    fs.unlinkSync(dbPath);
    expect(fs.existsSync(dbPath)).toBe(false);

    const afterDelete = engine.search("Verdaccio");
    expect(afterDelete.length).toBe(1);
    expect(fs.existsSync(dbPath)).toBe(true);

    // Corrupt .cache/index.sqlite with invalid bytes
    fs.writeFileSync(dbPath, "NOT A VALID SQLITE FILE", "utf8");
    const afterCorrupt = engine.search("Verdaccio");
    expect(afterCorrupt.length).toBe(1);

    // Manual edit on disk is picked up automatically by mtime sync
    const npmPath = path.join(root, "facts", "npm.md");
    const edited = fs.readFileSync(npmPath, "utf8") + "\nExtra token: QUX_MANUAL_EDIT_99\n";
    fs.writeFileSync(npmPath, edited, "utf8");
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(npmPath, future, future);

    const afterManualEdit = engine.search("QUX_MANUAL_EDIT_99");
    expect(afterManualEdit.length).toBe(1);
    expect(afterManualEdit[0]?.path).toBe("facts/npm.md");
  });

  test("returns invalidate_when, verified_at, updated_at, and stale flag in search and upgrades legacy v1 cache", () => {
    const root = makeTempDir();
    const engine = new WikiEngine(root);
    engine.init();

    engine.upsert({
      path: "wiki/stale-sdk.md",
      title: "Old SDK Build Pitfall",
      summary: "Workaround for SDK 1.4.x",
      content: "Pass TARGET_ARCH=arm64 when building legacy SDK 1.4.x.",
      meta: {
        invalidate_when: "SDK upgraded to >= 1.5.0",
        verified_at: "2025-01-01",
      },
    });
    engine.upsert({
      path: "wiki/fresh-sdk.md",
      title: "Fresh SDK Build Pitfall",
      summary: "Current workaround for SDK 2.x",
      content: "Use --release when building SDK 2.x.",
      meta: {
        invalidate_when: "SDK upgraded to >= 3.0.0",
        verified_at: "2026-12-20",
      },
    });
    engine.upsert({
      path: "facts/sdk-env.md",
      title: "Local SDK Env",
      summary: "SDK mirror and cache dir",
      content: "SDK_CACHE_DIR=/opt/sdk-cache",
      meta: { updated_at: "2024-01-01" },
    });

    const fixedNow = new Date("2026-12-29T00:00:00Z");
    const results = engine.search("SDK", "all", 10, fixedNow);
    expect(results.length).toBe(3);

    const staleWiki = results.find((r) => r.path === "wiki/stale-sdk.md");
    expect(staleWiki?.invalidate_when).toBe("SDK upgraded to >= 1.5.0");
    expect(staleWiki?.verified_at).toBe("2025-01-01");
    expect(staleWiki?.stale).toBe(true);

    const freshWiki = results.find((r) => r.path === "wiki/fresh-sdk.md");
    expect(freshWiki?.invalidate_when).toBe("SDK upgraded to >= 3.0.0");
    expect(freshWiki?.verified_at).toBe("2026-12-20");
    expect(freshWiki?.stale).toBeUndefined();

    const fact = results.find((r) => r.path === "facts/sdk-env.md");
    expect(fact?.updated_at).toBe("2024-01-01");
    expect(fact?.invalidate_when).toBeUndefined();
    expect(fact?.stale).toBeUndefined();

    // Simulate a legacy schema_version = "1" SQLite cache without metadata columns
    const dbPath = engine.fts.getDbPath();
    fs.unlinkSync(dbPath);
    const legacyDb = openSqlite(dbPath);
    try {
      legacyDb.exec(`
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        INSERT INTO meta (key, value) VALUES ('schema_version', '1');
        CREATE TABLE docs (
          path TEXT PRIMARY KEY,
          id TEXT NOT NULL,
          kind TEXT NOT NULL,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          tags TEXT NOT NULL,
          body TEXT NOT NULL,
          mtime_ms REAL NOT NULL
        );
        CREATE VIRTUAL TABLE docs_fts USING fts5(path UNINDEXED, kind UNINDEXED, title, summary, tags, body);
      `);
    } finally {
      legacyDb.close();
    }

    const upgraded = engine.search("SDK", "wiki", 10, fixedNow);
    expect(upgraded.length).toBe(2);
    expect(upgraded.find((r) => r.path === "wiki/stale-sdk.md")?.invalidate_when).toBe(
      "SDK upgraded to >= 1.5.0",
    );
    expect(upgraded.find((r) => r.path === "wiki/stale-sdk.md")?.stale).toBe(true);
  });
});
