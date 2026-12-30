import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildVaultTopicHint,
  detectErrorDocs,
  detectErrorFacts,
  detectWorkspaceDocs,
  detectWorkspaceFacts,
} from "../src/core/detector.js";
import { WikiEngine } from "../src/core/engine.js";
import { handleHook } from "../src/hooks/index.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix = "locus-hook-"): string {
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
      summary: "Local Maven",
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
      summary: "Local NuGet feed",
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

  test("supports depth-2 monorepo files, wiki triggers.deps across ecosystems, and avoids false positives", () => {
    const root = makeTempDir();
    const monoWs = makeTempDir("ws-mono-");
    const engine = new WikiEngine(root);
    engine.init();

    // Monorepo layout: services/order/pom.xml + apps/web/package.json + ignored node_modules
    fs.mkdirSync(path.join(monoWs, "services", "order"), { recursive: true });
    fs.mkdirSync(path.join(monoWs, "apps", "web"), { recursive: true });
    fs.mkdirSync(path.join(monoWs, "node_modules", "fake-pkg"), { recursive: true });
    fs.writeFileSync(path.join(monoWs, "services", "order", "pom.xml"), "<project/>", "utf8");
    fs.writeFileSync(
      path.join(monoWs, "apps", "web", "package.json"),
      JSON.stringify({ dependencies: { "@grpc/grpc-js": "^1.10.0", mongodb: "^6.0.0" } }),
      "utf8",
    );
    fs.writeFileSync(
      path.join(monoWs, "node_modules", "fake-pkg", "Cargo.toml"),
      "[dependencies]\ntokio = \"1\"\n",
      "utf8",
    );

    engine.upsert({
      path: "facts/maven.md",
      title: "Internal Maven",
      summary: "Local Maven",
      content: "mvn settings",
      meta: { triggers: { files: ["pom.xml"] } },
    });
    engine.upsert({
      path: "wiki/grpc-arm64.md",
      title: "macOS arm64 gRPC Pitfall",
      summary: "Set TARGET_ARCH for native builds",
      content: "gRPC pitfall details",
      meta: {
        invalidate_when: "gRPC >= 2.0",
        triggers: { deps: ["grpc"], errorPatterns: ["grpc.*arm64"] },
      },
    });
    engine.upsert({
      path: "wiki/go-false-positive.md",
      title: "Go Toolchain Note",
      summary: "Should NOT match mongodb",
      content: "go details",
      meta: {
        invalidate_when: "never",
        triggers: { deps: ["go"] },
      },
    });
    engine.upsert({
      path: "wiki/rust-ignored.md",
      title: "Tokio Note",
      summary: "Should NOT match ignored node_modules",
      content: "rust details",
      meta: {
        invalidate_when: "never",
        triggers: { deps: ["tokio"] },
      },
    });

    const t0 = performance.now();
    const hits = detectWorkspaceDocs(root, [monoWs]);
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(20);

    const hitPaths = hits.map((h) => h.path);
    expect(hitPaths).toContain("facts/maven.md");
    expect(hitPaths).toContain("wiki/grpc-arm64.md");
    expect(hitPaths).not.toContain("wiki/go-false-positive.md");
    expect(hitPaths).not.toContain("wiki/rust-ignored.md");

    const mavenHit = hits.find((h) => h.path === "facts/maven.md");
    expect(mavenHit?.matchedValue).toBe("services/order/pom.xml");
    const grpcHit = hits.find((h) => h.path === "wiki/grpc-arm64.md");
    expect(grpcHit?.matchedBy).toBe("dep");
    expect(grpcHit?.matchedValue).toBe("@grpc/grpc-js");

    // Wiki errorPatterns also trigger on detectErrorDocs
    const errHits = detectErrorDocs(root, "build failed for grpc on arm64");
    expect(errHits.map((h) => h.path)).toContain("wiki/grpc-arm64.md");
  });

  test("buildVaultTopicHint stays compact, excludes matched docs, and returns null when empty", () => {
    const root = makeTempDir();
    const engine = new WikiEngine(root);
    engine.init();

    // Empty vault -> 0 tokens (null)
    expect(buildVaultTopicHint(root)).toBeNull();

    engine.upsert({
      path: "facts/maven.md",
      title: "Maven",
      summary: "Maven",
      content: "mvn",
      meta: { triggers: { files: ["pom.xml"] } },
    });
    engine.upsert({
      path: "wiki/safari-oauth.md",
      title: "Safari OAuth",
      summary: "Cookie quirk",
      content: "cookie",
      meta: { invalidate_when: "Safari 20" },
    });

    const hintAll = buildVaultTopicHint(root);
    expect(hintAll).toContain("safari-oauth");
    expect(hintAll).toContain("maven");

    // Excluding already-matched fact leaves only remaining wiki topic
    const hintRemaining = buildVaultTopicHint(root, { excludeIds: new Set(["fact-maven"]) });
    expect(hintRemaining).toContain("safari-oauth");
    expect(hintRemaining).not.toContain("maven");

    // Excluding all docs -> null
    expect(
      buildVaultTopicHint(root, { excludeIds: new Set(["fact-maven", "safari-oauth"]) }),
    ).toBeNull();
  });
});

describe("harness hook protocol adapters", () => {
  for (const harness of ["codex", "qoder"] as const) {
    test(`${harness} balanced startup suggests discovery once, even without pages, while strict stays quiet`, () => {
      const root = makeTempDir();
      const cwd = makeTempDir();
      const engine = new WikiEngine(root);
      engine.init();
      const start = () => JSON.parse(handleHook(harness, "session-start", JSON.stringify({ cwd }), root));
      const hint = start().hookSpecificOutput.additionalContext as string;
      expect(hint.split("\n")).toHaveLength(1);
      expect(hint).toContain("Locus");
      expect(hint).toContain("request or approval");
      expect(engine.list()).toHaveLength(0);
      expect(JSON.parse(handleHook(harness, "post-tool-use", '{"error":"retry"}', root))).toEqual({});

      engine.upsert({
        path: "facts/maven.md",
        title: "Maven",
        summary: "Maven settings",
        content: "private body",
        meta: { triggers: { files: ["pom.xml"] } },
      });
      fs.writeFileSync(path.join(cwd, "pom.xml"), "<project/>");
      const hit = start().hookSpecificOutput.additionalContext as string;
      expect(hit.split(hint)).toHaveLength(2);
      expect(hit).toContain("facts/maven.md");
      expect(hit).not.toContain("private body");

      fs.writeFileSync(path.join(root, "config.json"), '{"recallMode":"strict"}');
      expect(start().hookSpecificOutput.additionalContext).toContain("facts/maven.md");
      expect(start().hookSpecificOutput.additionalContext).not.toContain(hint);
      fs.unlinkSync(path.join(cwd, "pom.xml"));
      expect(start()).toEqual({});
    });
  }

  test("Antigravity SessionStart supports balanced topic hint, strict 0-token miss, and silent PostToolUse", () => {
    const root = makeTempDir();
    const wsJava = makeTempDir("ws-agy-java-");
    const wsEmpty = makeTempDir("ws-agy-empty-");
    const engine = new WikiEngine(root);
    engine.init();

    // Empty vault -> always 0 tokens even in balanced mode
    const emptyVaultOut = JSON.parse(
      handleHook(
        "antigravity",
        "session-start",
        JSON.stringify({ conversationId: "conv-0", cwd: wsEmpty, workspacePaths: [wsEmpty] }),
        root,
      ),
    );
    expect(emptyVaultOut).toEqual({});

    engine.upsert({
      path: "facts/maven.md",
      title: "Internal Maven",
      summary: "Maven mirror",
      content: "mvn",
      meta: {
        triggers: {
          files: ["pom.xml"],
          errorPatterns: ["Could not transfer artifact"],
        },
      },
    });
    engine.upsert({
      path: "wiki/safari-oauth.md",
      title: "Safari OAuth",
      summary: "ITP cookie quirk",
      content: "oauth",
      meta: { invalidate_when: "Safari 20" },
    });
    fs.writeFileSync(path.join(wsJava, "pom.xml"), "<project/>", "utf8");

    // Balanced mode hit -> deterministic match + compact 1-line remaining topic map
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
    const hitMsg = hitOut.injectSteps?.[0]?.systemMessage?.systemMessage as string;
    expect(hitMsg).toContain("facts/maven.md");
    expect(hitMsg).toContain("Vault topics");
    expect(hitMsg).toContain("safari-oauth");

    // Balanced mode miss on unrelated repo -> 1-line topic awareness only (no bodies)
    const balancedMissOut = JSON.parse(
      handleHook(
        "antigravity",
        "session-start",
        JSON.stringify({ conversationId: "conv-2", cwd: wsEmpty, workspacePaths: [wsEmpty] }),
        root,
      ),
    );
    const missMsg = balancedMissOut.injectSteps?.[0]?.systemMessage?.systemMessage as string;
    expect(missMsg).toContain("Vault topics");
    expect(missMsg).toContain("safari-oauth");

    // Strict mode miss -> strictly {} (0 tokens)
    fs.writeFileSync(
      path.join(root, "config.json"),
      JSON.stringify({ recallMode: "strict" }),
      "utf8",
    );
    const strictMissOut = JSON.parse(
      handleHook(
        "antigravity",
        "session-start",
        JSON.stringify({ conversationId: "conv-3", cwd: wsEmpty, workspacePaths: [wsEmpty] }),
        root,
      ),
    );
    expect(strictMissOut).toEqual({});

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
      summary: "Maven mirror",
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

  test("Qoder PostToolUseFailure, workspace_dirs, and Codex workspace_roots/workspace_cwd work", () => {
    const root = makeTempDir();
    const primaryWs = makeTempDir("ws-primary-");
    const secondaryWs = makeTempDir("ws-secondary-");
    const engine = new WikiEngine(root);
    engine.init();

    engine.upsert({
      path: "wiki/waf-check.md",
      title: "WAF SQL Prefix",
      summary: "Empty reply block",
      content: "use selCard-",
      meta: {
        invalidate_when: "WAF updated",
        triggers: { errorPatterns: ["Empty reply from server"] },
      },
    });
    engine.upsert({
      path: "wiki/ext-apps.md",
      title: "MCP Apps Entry",
      summary: "Sidebar entry",
      content: "use png icon",
      meta: {
        invalidate_when: "spec updated",
        triggers: { deps: ["@modelcontextprotocol/ext-apps"] },
      },
    });
    fs.writeFileSync(
      path.join(secondaryWs, "package.json"),
      JSON.stringify({ devDependencies: { "@modelcontextprotocol/ext-apps": "^2.2.0" } }),
      "utf8",
    );

    // Qoder workspace_dirs detects secondary workspace root
    const qoderStart = JSON.parse(
      handleHook(
        "qoder",
        "session-start",
        JSON.stringify({
          session_id: "q-ws-1",
          cwd: primaryWs,
          workspace_dirs: [primaryWs, secondaryWs],
        }),
        root,
      ),
    );
    expect(qoderStart.hookSpecificOutput?.additionalContext).toContain("wiki/ext-apps.md");

    // Qoder PostToolUseFailure uses payload.error and returns hookEventName="PostToolUseFailure"
    const qoderFail = JSON.parse(
      handleHook(
        "qoder",
        "post-tool-use-failure",
        JSON.stringify({
          session_id: "q-fail-1",
          cwd: primaryWs,
          tool_name: "Bash",
          error: "Exit code 52\ncurl: (52) Empty reply from server",
        }),
        root,
      ),
    );
    expect(qoderFail.hookSpecificOutput?.hookEventName).toBe("PostToolUseFailure");
    expect(qoderFail.hookSpecificOutput?.additionalContext).toContain("wiki/waf-check.md");

    // Same session deduplicates across post-tool-use-failure and post-tool-use
    const qoderDup = JSON.parse(
      handleHook(
        "qoder",
        "post-tool-use",
        JSON.stringify({
          session_id: "q-fail-1",
          cwd: primaryWs,
          is_error: true,
          tool_response: "curl: (52) Empty reply from server",
        }),
        root,
      ),
    );
    expect(qoderDup).toEqual({});

    // String tool_response without error flag stays silent
    const qoderOk = JSON.parse(
      handleHook(
        "qoder",
        "post-tool-use",
        JSON.stringify({
          session_id: "q-ok-1",
          cwd: primaryWs,
          tool_response: "docs mention Empty reply from server",
        }),
        root,
      ),
    );
    expect(qoderOk).toEqual({});

    // Codex workspace_roots + workspace_cwd detects secondary workspace root
    const codexStart = JSON.parse(
      handleHook(
        "codex",
        "session-start",
        JSON.stringify({
          session_id: "c-ws-1",
          workspace_cwd: primaryWs,
          workspace_roots: [primaryWs, secondaryWs],
        }),
        root,
      ),
    );
    expect(codexStart.hookSpecificOutput?.additionalContext).toContain("wiki/ext-apps.md");

    // Codex string tool_response triggers only when flagged as error
    const codexOk = JSON.parse(
      handleHook(
        "codex",
        "post-tool-use",
        JSON.stringify({
          session_id: "c-ok-1",
          cwd: primaryWs,
          tool_response: "Empty reply from server",
        }),
        root,
      ),
    );
    expect(codexOk).toEqual({});

    const codexErr = JSON.parse(
      handleHook(
        "codex",
        "post-tool-use",
        JSON.stringify({
          session_id: "c-err-1",
          cwd: primaryWs,
          is_error: true,
          tool_response: "curl: (52) Empty reply from server",
        }),
        root,
      ),
    );
    expect(codexErr.hookSpecificOutput?.hookEventName).toBe("PostToolUse");
    expect(codexErr.hookSpecificOutput?.additionalContext).toContain("wiki/waf-check.md");

    // Codex 0.180.0 real wire shape: Bash PostToolUse sends bare string tool_response with no exit_code
    const codexBareBashErr = JSON.parse(
      handleHook(
        "codex",
        "post-tool-use",
        JSON.stringify({
          session_id: "c-bash-real-1",
          cwd: primaryWs,
          hook_event_name: "PostToolUse",
          tool_name: "Bash",
          tool_input: { command: "curl https://example.com" },
          tool_response: "curl: (52) Empty reply from server\n",
        }),
        root,
      ),
    );
    expect(codexBareBashErr.hookSpecificOutput?.hookEventName).toBe("PostToolUse");
    expect(codexBareBashErr.hookSpecificOutput?.additionalContext).toContain("wiki/waf-check.md");

    // Non-shell tool with bare string tool_response stays silent unless flagged as error
    const codexBareReadOk = JSON.parse(
      handleHook(
        "codex",
        "post-tool-use",
        JSON.stringify({
          session_id: "c-read-1",
          cwd: primaryWs,
          hook_event_name: "PostToolUse",
          tool_name: "Read",
          tool_response: "docs mention Empty reply from server",
        }),
        root,
      ),
    );
    expect(codexBareReadOk).toEqual({});

    // String tool_response with explicit exit_code 0 stays silent even on Bash
    const codexBashExplicitOk = JSON.parse(
      handleHook(
        "codex",
        "post-tool-use",
        JSON.stringify({
          session_id: "c-bash-ok-1",
          cwd: primaryWs,
          tool_name: "Bash",
          exit_code: 0,
          tool_response: "Empty reply from server",
        }),
        root,
      ),
    );
    expect(codexBashExplicitOk).toEqual({});

    // Codex code_mode exec tool_response (wrapped JSON line / input_text blocks)
    const codexExecArrErr = JSON.parse(
      handleHook(
        "codex",
        "post-tool-use",
        JSON.stringify({
          session_id: "c-exec-1",
          cwd: primaryWs,
          tool_response: [
            { type: "input_text", text: "Script completed\nWall time 0.1 seconds\nOutput:\n" },
            {
              type: "input_text",
              text: JSON.stringify({
                chunk_id: "6bb18f",
                wall_time_seconds: 0.001,
                exit_code: 52,
                output: "curl: (52) Empty reply from server\n",
              }),
            },
          ],
        }),
        root,
      ),
    );
    expect(codexExecArrErr.hookSpecificOutput?.additionalContext).toContain("wiki/waf-check.md");

    // Same wrapped shape with exit_code 0 stays silent
    const codexExecArrOk = JSON.parse(
      handleHook(
        "codex",
        "post-tool-use",
        JSON.stringify({
          session_id: "c-exec-2",
          cwd: primaryWs,
          tool_response: [
            { type: "input_text", text: "Script completed\nWall time 0.1 seconds\nOutput:\n" },
            {
              type: "input_text",
              text: JSON.stringify({
                chunk_id: "6bb18f",
                wall_time_seconds: 0.001,
                exit_code: 0,
                output: "curl: (52) Empty reply from server\n",
              }),
            },
          ],
        }),
        root,
      ),
    );
    expect(codexExecArrOk).toEqual({});

    // Stringified code_mode exec output containing exit_code 52 triggers
    const codexExecStrErr = JSON.parse(
      handleHook(
        "codex",
        "post-tool-use",
        JSON.stringify({
          session_id: "c-exec-3",
          cwd: primaryWs,
          tool_response:
            'Script completed\nWall time 0.1 seconds\nOutput:\n{"chunk_id":"abc","exit_code":52,"output":"curl: (52) Empty reply from server\\n"}',
        }),
        root,
      ),
    );
    expect(codexExecStrErr.hookSpecificOutput?.additionalContext).toContain("wiki/waf-check.md");
  });

  test("CodeBuddy & WorkBuddy SessionStart and PostToolUse return hookSpecificOutput and deduplicate", () => {
    const root = makeTempDir();
    const ws = makeTempDir("ws-cb-");
    const engine = new WikiEngine(root);
    engine.init();

    engine.upsert({
      path: "facts/maven.md",
      title: "Internal Maven",
      summary: "Local Maven",
      content: "mvn settings",
      meta: {
        triggers: {
          files: ["pom.xml"],
          errorPatterns: ["Could not transfer artifact"],
        },
      },
    });
    fs.writeFileSync(path.join(ws, "pom.xml"), "<project/>", "utf8");

    const cbStart = JSON.parse(
      handleHook(
        "codebuddy",
        "session-start",
        JSON.stringify({ session_id: "cb-sess-1", cwd: ws }),
        root,
      ),
    );
    expect(cbStart.hookSpecificOutput?.hookEventName).toBe("SessionStart");
    expect(cbStart.hookSpecificOutput?.additionalContext).toContain("facts/maven.md");

    const wbPost1 = JSON.parse(
      handleHook(
        "workbuddy",
        "post-tool-use",
        JSON.stringify({
          session_id: "wb-sess-1",
          cwd: ws,
          tool_response: { is_error: true, stderr: "Could not transfer artifact" },
        }),
        root,
      ),
    );
    expect(wbPost1.hookSpecificOutput?.hookEventName).toBe("PostToolUse");
    expect(wbPost1.hookSpecificOutput?.additionalContext).toContain("facts/maven.md");

    // Duplicate error in same WorkBuddy session -> deduplicated {}
    const wbPost2 = JSON.parse(
      handleHook(
        "workbuddy",
        "post-tool-use",
        JSON.stringify({
          session_id: "wb-sess-1",
          cwd: ws,
          error: "Could not transfer artifact",
        }),
        root,
      ),
    );
    expect(wbPost2).toEqual({});

    // Malformed stdin -> fail-open {}
    expect(handleHook("codebuddy", "session-start", "{bad", root)).toBe("{}");
  });
});
