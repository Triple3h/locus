import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectErrorFacts, detectWorkspaceFacts } from "../src/core/detector.js";
import { WikiEngine } from "../src/core/engine.js";
import { handleHook } from "../src/hooks/index.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix = "wiki-mem-hook-"): string {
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

describe("detector & <20ms latency", () => {
  test("matches exact files, root globs, subpaths, and error patterns safely", () => {
    const root = makeTempDir();
    const wsJava = makeTempDir("ws-java-");
    const wsDotnet = makeTempDir("ws-dotnet-");
    const wsPlain = makeTempDir("ws-plain-");

    const engine = new WikiEngine(root);
    engine.init();

    engine.upsert({
      path: "facts/maven.md",
      title: "Internal Maven",
      summary: "Corp Nexus",
      content: "mvn settings",
      meta: {
        triggers: {
          files: ["pom.xml", "gradle/wrapper/gradle-wrapper.properties"],
          errorPatterns: ["Could not transfer artifact", "[broken-regex"],
        },
      },
    });
    engine.upsert({
      path: "facts/dotnet.md",
      title: "Internal NuGet",
      summary: "Corp NuGet feed",
      content: "nuget config",
      meta: {
        triggers: {
          files: ["*.csproj"],
        },
      },
    });

    fs.writeFileSync(path.join(wsJava, "pom.xml"), "<project/>", "utf8");
    fs.writeFileSync(path.join(wsDotnet, "App.csproj"), "<Project/>", "utf8");
    fs.writeFileSync(path.join(wsPlain, "README.md"), "# Hello", "utf8");

    const javaHits = detectWorkspaceFacts(root, [wsJava]);
    expect(javaHits.length).toBe(1);
    expect(javaHits[0]?.path).toBe("facts/maven.md");
    expect(javaHits[0]?.matchedValue).toBe("pom.xml");

    const dotnetHits = detectWorkspaceFacts(root, [wsDotnet]);
    expect(dotnetHits.length).toBe(1);
    expect(dotnetHits[0]?.path).toBe("facts/dotnet.md");
    expect(dotnetHits[0]?.matchedValue).toBe("App.csproj");

    // Unrelated repo -> 0 matches
    expect(detectWorkspaceFacts(root, [wsPlain])).toEqual([]);

    // Error detection works and ignores invalid regex
    const errHits = detectErrorFacts(
      root,
      "[ERROR] Could not transfer artifact com.foo:bar:1.0 from/to central",
    );
    expect(errHits.length).toBe(1);
    expect(errHits[0]?.path).toBe("facts/maven.md");
    expect(detectErrorFacts(root, "Build succeeded")).toEqual([]);
  });

  test("scans 20 fact files in strictly under 20ms (cold and warm)", () => {
    const root = makeTempDir();
    const ws = makeTempDir("ws-perf-");
    const engine = new WikiEngine(root);
    engine.init();

    for (let i = 0; i < 20; i += 1) {
      engine.upsert({
        path: `facts/env-${String(i).padStart(2, "0")}.md`,
        title: `Env Fact ${i}`,
        summary: `Summary ${i}`,
        content: `Body for env ${i}`,
        meta: {
          triggers: {
            files: [`marker-${i}.toml`, `*.ext${i}`],
            errorPatterns: [`ERR_CODE_${i}`],
          },
        },
      });
    }
    fs.writeFileSync(path.join(ws, "marker-19.toml"), "ok", "utf8");

    // Cold detection (no triggers.json yet)
    const coldStart = performance.now();
    const coldHits = detectWorkspaceFacts(root, [ws]);
    const coldMs = performance.now() - coldStart;
    expect(coldHits.length).toBe(1);
    expect(coldHits[0]?.path).toBe("facts/env-19.md");
    expect(coldMs).toBeLessThan(20);

    // Warm detection (cached triggers.json)
    const warmStart = performance.now();
    const warmHits = detectWorkspaceFacts(root, [ws]);
    const warmMs = performance.now() - warmStart;
    expect(warmHits.length).toBe(1);
    expect(warmMs).toBeLessThan(10);
  });
});

describe("harness hook protocol adapters", () => {
  test("Antigravity SessionStart injects protojson on hit, {} on miss, and {} on PostToolUse", () => {
    const root = makeTempDir();
    const wsJava = makeTempDir("ws-agy-java-");
    const wsEmpty = makeTempDir("ws-agy-empty-");
    const engine = new WikiEngine(root);
    engine.init();
    engine.upsert({
      path: "facts/maven.md",
      title: "Internal Maven",
      summary: "Nexus mirror",
      content: "mvn",
      meta: {
        triggers: {
          files: ["pom.xml"],
          errorPatterns: ["Could not transfer artifact"],
        },
      },
    });
    fs.writeFileSync(path.join(wsJava, "pom.xml"), "<project/>", "utf8");

    // Hit -> injectSteps protojson
    const hitOut = JSON.parse(
      handleHook(
        "antigravity",
        "session-start",
        JSON.stringify({
          conversationId: "conv-1",
          cwd: wsJava,
          workspacePaths: [wsJava],
        }),
        root,
      ),
    );
    expect(hitOut.injectSteps?.[0]?.systemMessage?.systemMessage).toContain("facts/maven.md");

    // Miss -> {} (0 token)
    const missOut = JSON.parse(
      handleHook(
        "antigravity",
        "session-start",
        JSON.stringify({ conversationId: "conv-2", cwd: wsEmpty, workspacePaths: [wsEmpty] }),
        root,
      ),
    );
    expect(missOut).toEqual({});

    // PostToolUse -> silent {} per HARNESS_ADAPTERS.md
    const postOut = JSON.parse(
      handleHook(
        "antigravity",
        "post-tool-use",
        JSON.stringify({
          conversationId: "conv-1",
          cwd: wsJava,
          error: "Could not transfer artifact",
        }),
        root,
      ),
    );
    expect(postOut).toEqual({});
  });

  test("Qoder & Codex PostToolUse deduplicates per session and fails open on malformed stdin", () => {
    const root = makeTempDir();
    const engine = new WikiEngine(root);
    engine.init();
    engine.upsert({
      path: "facts/maven.md",
      title: "Internal Maven",
      summary: "Nexus mirror",
      content: "mvn",
      meta: {
        triggers: {
          errorPatterns: ["PKIX path building failed"],
        },
      },
    });

    // Qoder first error -> injects additionalContext
    const first = JSON.parse(
      handleHook(
        "qoder",
        "post-tool-use",
        JSON.stringify({
          session_id: "sess-abc",
          cwd: "/tmp",
          tool_response: {
            exit_code: 1,
            stderr: "javax.net.ssl.SSLHandshakeException: PKIX path building failed",
          },
        }),
        root,
      ),
    );
    expect(first.hookSpecificOutput?.hookEventName).toBe("PostToolUse");
    expect(first.hookSpecificOutput?.additionalContext).toContain("facts/maven.md");

    // Same session second identical error -> deduplicated {}
    const second = JSON.parse(
      handleHook(
        "qoder",
        "post-tool-use",
        JSON.stringify({
          session_id: "sess-abc",
          cwd: "/tmp",
          error: "PKIX path building failed",
        }),
        root,
      ),
    );
    expect(second).toEqual({});

    // Codex new session -> triggers again
    const codexNewSession = JSON.parse(
      handleHook(
        "codex",
        "post-tool-use",
        JSON.stringify({
          thread_id: "thread-xyz",
          cwd: "/tmp",
          error: "PKIX path building failed",
        }),
        root,
      ),
    );
    expect(codexNewSession.hookSpecificOutput?.additionalContext).toContain("facts/maven.md");

    // Successful tool call (exit_code 0, no error) -> {}
    const successCall = JSON.parse(
      handleHook(
        "codex",
        "post-tool-use",
        JSON.stringify({
          thread_id: "thread-other",
          cwd: "/tmp",
          tool_response: { exit_code: 0, stdout: "PKIX path building failed in docs comment" },
        }),
        root,
      ),
    );
    expect(successCall).toEqual({});

    // Malformed stdin JSON -> fail-open {}
    expect(handleHook("qoder", "session-start", "{broken json", root)).toBe("{}");
  });
});
