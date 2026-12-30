import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { updateConfig } from "../src/core/config.js";
import { WikiEngine } from "../src/core/engine.js";
import { writeDocFile } from "../src/core/store.js";
import type { DocTriggers, RecallMode } from "../src/core/types.js";
import { handleHook, type HookEventName } from "../src/hooks/index.js";

// Synthetic project fixtures. The expected IDs describe relevance before the Hook's output cap.
const cards: [string, string, DocTriggers][] = [
  ["maven", "Use the internal Maven mirror for builds", { files: ["pom.xml"] }],
  ["docker", "Check the proxy before pulling base images", { files: ["Dockerfile*"] }],
  ["grpc", "Check the gRPC native build target", { deps: ["grpc"] }],
  ["react", "Run component tests after React upgrades", { deps: ["react"] }],
  ["pytest", "Run pytest with the project fixtures", { deps: ["pytest"] }],
  ["tokio", "Enable the Tokio test runtime", { deps: ["tokio"] }],
  ["gin", "Check Gin middleware registration order", { deps: ["gin"] }],
  ["npm", "Use the mirror for npm registry failures", { errorPatterns: ["npm ERR!.*E404"] }],
  ["port", "Check for an occupied development port", { errorPatterns: ["EADDRINUSE"] }],
  ["tls", "Check the trusted certificate chain", { errorPatterns: ["certificate verify failed"] }],
];

const projects: [string, Record<string, string>, string[]][] = [
  ["empty", {}, []],
  ["root file", { "pom.xml": "" }, ["maven"]],
  ["nested file", { "services/api/pom.xml": "" }, ["maven"]],
  ["glob", { "Dockerfile.dev": "" }, ["docker"]],
  ["ignored", { "node_modules/lib/pom.xml": "", "dist/Dockerfile": "" }, []],
  ["near filename", { "old-pom.xml": "" }, []],
  ["npm", { "package.json": '{"dependencies":{"react":"18"}}' }, ["react"]],
  ["scoped", { "apps/web/package.json": '{"devDependencies":{"@grpc/grpc-js":"1"}}' }, ["grpc"]],
  ["similar name", { "package.json": '{"dependencies":{"preact":"10"}}' }, []],
  ["malformed", { "package.json": "broken" }, []],
  ["python", { "requirements.txt": "pytest>=8" }, ["pytest"]],
  ["comment", { "requirements.txt": "# pytest" }, []],
  ["python metadata", { "pyproject.toml": '[project]\nname = "pytest"' }, []],
  ["rust", { "Cargo.toml": '[dependencies]\ntokio = "1"' }, ["tokio"]],
  ["go", { "go.mod": "require github.com/gin-gonic/gin v1.9.1" }, ["gin"]],
  ["gradle", { "build.gradle": 'implementation "io.grpc:grpc-netty:1.4"' }, ["grpc"]],
  ["two matches", { "pom.xml": "<groupId>io.grpc</groupId>" }, ["maven", "grpc"]],
  ["four matches", {
    "pom.xml": "", Dockerfile: "", "package.json": '{"dependencies":{"react":"18","grpc":"1"}}',
  }, ["maven", "docker", "react", "grpc"]],
];

const tools: [string, string, number, string[], string][] = [
  ["success", "EADDRINUSE", 0, [], "success"],
  ["unrelated", "test failed", 1, [], "unrelated"],
  ["registry", "npm ERR! code E404", 1, ["npm"], "install"],
  ["repeated", "npm ERR! code E404", 1, [], "install"],
  ["new session", "npm ERR! code E404", 1, ["npm"], "next"],
  ["case insensitive", "Certificate Verify Failed", 1, ["tls"], "ssl"],
  ["two errors", "EADDRINUSE certificate verify failed", 1, ["port", "tls"], "both"],
  ["three errors", "npm ERR! E404 EADDRINUSE certificate verify failed", 1, ["port", "tls", "npm"], "three"],
];

export function metrics(rows: { expected: string[]; actual: string[] }[]) {
  let tp = 0, fp = 0, fn = 0, negatives = 0, falseAlarms = 0, exact = 0;
  for (const { expected, actual } of rows) {
    const hits = expected.filter((id) => actual.includes(id)).length;
    tp += hits;
    fp += actual.length - hits;
    fn += expected.length - hits;
    if (!expected.length) {
      negatives++;
      if (actual.length) falseAlarms++;
    }
    if (hits === expected.length && hits === actual.length) exact++;
  }
  return {
    count: rows.length, tp, fp, fn, negatives, falseAlarms, exact,
    precision: tp + fp ? tp / (tp + fp) : null,
    recall: tp + fn ? tp / (tp + fn) : null,
    falsePositiveRate: negatives ? falseAlarms / negatives : null,
  };
}

function tokenBudget(all: string, hints: string[]) {
  const script = `import json, sys
from dashscope import get_tokenizer
encoder = get_tokenizer("qwen-turbo")
print(json.dumps([len(encoder.encode(text)) for text in json.load(sys.stdin)]))`;
  const counts: number[] = JSON.parse(execFileSync(process.env.PYTHON ?? "python3", ["-c", script], {
    input: JSON.stringify([all, ...hints]), encoding: "utf8",
  }));
  const full = counts[0]! * hints.length;
  const injected = counts.slice(1).reduce((a, b) => a + b, 0);
  return { tokenizer: "dashscope/qwen-turbo", sessions: hints.length, full, injected, saved: 1 - injected / full };
}

function runMode(dir: string, mode: RecallMode, repeats: number, tokens: boolean) {
  const root = path.join(dir, mode);
  const engine = new WikiEngine(root);
  engine.init();
  updateConfig(root, { recallMode: mode, staleDays: 90 });
  for (const [id, title, triggers] of cards) {
    writeDocFile(root, {
      path: "facts/" + id + ".md", title, summary: title, content: title,
      meta: { triggers, updated_at: "2025-01-01" },
    });
  }
  const dates = ["2024-12-31", "2025-01-01", "2025-01-02", "2025-04-01"];
  for (const date of dates) {
    writeDocFile(root, {
      path: "wiki/review-" + date + ".md", title: "Review checklist " + date,
      summary: "Check build targets", content: "Verify supported release branches.",
      meta: { verified_at: date, updated_at: "2025-04-01", invalidate_when: "Release policy changes" },
    });
  }
  const now = new Date("2025-04-01T00:00:00Z");
  const stale = engine.search("review", "wiki", 10, now).filter((hit) => hit.stale).map((hit) => hit.path);
  const lint = engine.lint({ now }).issues.filter((issue) => issue.code === "STALE_WIKI").map((issue) => issue.path);
  const events: { name: string; event: HookEventName; raw: string; expected: string[] }[] = [];
  for (const [name, files, expected] of projects) {
    const cwd = path.join(dir, "projects", name);
    fs.mkdirSync(cwd, { recursive: true });
    for (const [file, content] of Object.entries(files)) {
      const target = path.join(cwd, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
    events.push({ name, expected, event: "session-start", raw: JSON.stringify({ cwd, session_id: name }) });
  }
  for (const [name, output, exit, expected, session] of tools) {
    events.push({
      name, expected, event: "post-tool-use",
      raw: JSON.stringify({ session_id: session, tool_name: "Bash", exit_code: exit, tool_response: output }),
    });
  }

  const times: number[] = [];
  const hints: string[] = [];
  const cases = [];
  for (let round = 0; round <= repeats; round++) {
    fs.rmSync(path.join(root, ".cache", "hook-state"), { force: true, recursive: true });
    for (const { name, event, raw, expected } of events) {
      const start = performance.now();
      const response = handleHook("codex", event, raw, root);
      const elapsed = performance.now() - start;
      if (round > 0) {
        times.push(elapsed);
        continue;
      }
      const text: string = JSON.parse(response).hookSpecificOutput?.additionalContext ?? "";
      if (event === "session-start") hints.push(text);
      const actual = Array.from(text.matchAll(/(?:-> |Error matched )facts\/([\w-]+)\.md/g), (m) => m[1]!);
      cases.push({ name, event, expected, actual, silent: !text });
    }
  }
  times.sort((a, b) => a - b);
  const percentile = (p: number) => times[Math.ceil(p * times.length) - 1]!;
  return {
    mode, matches: metrics(cases), silentStarts: hints.filter((s) => !s).length,
    latencyMs: { count: times.length, p50: percentile(0.5), p95: percentile(0.95) },
    stale: { expected: ["wiki/review-2024-12-31.md"], search: stale, lint },
    tokens: tokens ? tokenBudget(engine.list().map((d) => d.raw).join("\n"), hints) : undefined,
    cases,
  };
}

export function coding(repeats = 20, tokens = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "locus-coding-"));
  try {
    return (["strict", "balanced"] as const).map((mode) => runMode(dir, mode, repeats, tokens));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ args: process.argv.slice(2), options: {
    tokens: { type: "boolean" }, json: { type: "boolean" },
  } });
  const results = coding(20, values.tokens);
  console.log(JSON.stringify(values.json ? results : results.map(({ cases, ...summary }) => summary), null, 2));
}
